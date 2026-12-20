/**
 * Status page model (P16 §1 `/status`): turns probe results into rows with a state, height and lag,
 * and an overall verdict. Pure: tested without a network.
 */
import type { ApiHealthProbe, HttpProbe, RpcProbe } from '@degen/sdk/health';
import type { BridgeState } from '../data/bridge.ts';

export type RowState = 'operational' | 'degraded' | 'down' | 'not-launched' | 'checking';

export interface StatusRow {
  id: string;
  label: string;
  url: string;
  state: RowState;
  height: number | null;
  /** blocks behind the best height seen in this round */
  lag: number | null;
  latencyMs: number | null;
  detail: string;
}

/** A source this many blocks behind the best one is degraded (P04 alert threshold: 10). */
export const LAG_DEGRADED = 10;
/** Slower answers than this are degraded. */
export const SLOW_MS = 2_500;

export interface ProbeRound {
  rpcs: RpcProbe[];
  rest: (HttpProbe & { height: number | null }) | null;
  api: ApiHealthProbe | null;
  faucet: HttpProbe | null;
  bridge: BridgeState;
}

/** Height of a REST `blocks/latest` answer. */
export function restHeight(body: unknown): number | null {
  const h = (body as { block?: { header?: { height?: unknown } } } | null)?.block?.header?.height;
  return typeof h === 'string' && /^\d+$/.test(h) ? Number(h) : null;
}

function lagState(ok: boolean, lag: number | null, latencyMs: number | null): RowState {
  if (!ok) return 'down';
  if ((lag !== null && lag > LAG_DEGRADED) || (latencyMs !== null && latencyMs > SLOW_MS))
    return 'degraded';
  return 'operational';
}

const host = (u: string) => u.replace(/^[a-z]+:\/\//, '').replace(/\/.*$/, '');

export function buildRows(r: ProbeRound): StatusRow[] {
  const heights = [
    ...r.rpcs.map((p) => p.height),
    r.rest?.height ?? null,
    r.api?.indexerHeight ?? null,
  ].filter((h): h is number => h !== null && h > 0);
  const best = heights.length ? Math.max(...heights) : null;
  const lagOf = (h: number | null) => (h !== null && best !== null ? Math.max(0, best - h) : null);

  const rows: StatusRow[] = r.rpcs.map((p) => {
    const lag = lagOf(p.height);
    return {
      id: `rpc:${p.url}`,
      label: `RPC ${host(p.url)}`,
      url: p.url,
      state: lagState(p.ok, lag, p.latencyMs),
      height: p.height,
      lag,
      latencyMs: p.latencyMs,
      detail: p.error ?? (p.catchingUp ? 'catching up' : 'serving blocks'),
    };
  });

  if (r.rest) {
    const lag = lagOf(r.rest.height);
    rows.push({
      id: 'rest',
      label: 'REST gateway',
      url: r.rest.url,
      state: lagState(r.rest.ok && r.rest.height !== null, lag, r.rest.latencyMs),
      height: r.rest.height,
      lag,
      latencyMs: r.rest.latencyMs,
      detail:
        r.rest.error ?? (r.rest.height === null ? 'no block in the answer' : 'answering queries'),
    });
  }

  if (r.api) {
    const lag = r.api.indexerLagBlocks ?? lagOf(r.api.indexerHeight);
    const reachable = r.api.httpStatus !== null && r.api.db !== 'down' && r.api.redis !== 'down';
    let state = lagState(reachable, lag, r.api.latencyMs);
    if (state === 'operational' && !r.api.ok) state = 'degraded';
    rows.push({
      id: 'api',
      label: 'Indexer API',
      url: r.api.url,
      state,
      height: r.api.indexerHeight,
      lag,
      latencyMs: r.api.latencyMs,
      detail: r.api.error
        ? r.api.missingEnv.length && r.api.error === 'degraded'
          ? `degraded: ${r.api.missingEnv.length} optional feature(s) off`
          : r.api.error
        : 'indexing',
    });
  }

  if (r.faucet) {
    const off = (r.faucet.body as { off?: unknown } | null)?.off === true;
    rows.push({
      id: 'faucet',
      label: 'Faucet',
      url: r.faucet.url,
      state: !r.faucet.ok ? 'down' : off ? 'degraded' : lagState(true, null, r.faucet.latencyMs),
      height: null,
      lag: null,
      latencyMs: r.faucet.latencyMs,
      detail: r.faucet.error ?? (off ? 'claims paused' : 'dispensing'),
    });
  }

  rows.push({
    id: 'bridge',
    label: 'Bridge',
    url: '',
    state:
      r.bridge === 'not-launched'
        ? 'not-launched'
        : r.bridge === 'checking'
          ? 'checking'
          : r.bridge === 'operational'
            ? 'operational'
            : r.bridge === 'paused'
              ? 'degraded'
              : 'checking',
    height: null,
    lag: null,
    latencyMs: null,
    detail:
      r.bridge === 'not-launched'
        ? 'ships in testnet β (M3)'
        : r.bridge === 'paused'
          ? 'paused by the guardian'
          : r.bridge === 'unknown'
            ? 'status unavailable'
            : r.bridge === 'checking'
              ? 'checking'
              : 'attesters online',
  });
  return rows;
}

export type Overall = 'operational' | 'degraded' | 'outage' | 'checking';

/** Not-launched components never count against the verdict. */
export function overall(rows: readonly StatusRow[]): Overall {
  const live = rows.filter((r) => r.state !== 'not-launched');
  if (live.length === 0 || live.every((r) => r.state === 'checking')) return 'checking';
  const rpcs = live.filter((r) => r.id.startsWith('rpc:'));
  if (rpcs.length > 0 && rpcs.every((r) => r.state === 'down')) return 'outage';
  if (live.some((r) => r.state === 'down' || r.state === 'degraded')) return 'degraded';
  return 'operational';
}

export const OVERALL_TEXT: Record<Overall, string> = {
  operational: 'All systems operational',
  degraded: 'Some systems degraded',
  outage: 'Major outage: no public RPC answers',
  checking: 'Checking every service…',
};
