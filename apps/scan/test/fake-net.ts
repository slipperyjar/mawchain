/**
 * In-memory indexer API + chain REST for page tests, built from the e2e P06 fixture: real blocks
 * and raw txs; summaries, wallets and tokens are filled in where the fixture has no indexer view.
 * Served through the SDK clients' `fetch` option, so pages run their real data path.
 */
import { QueryClient } from '@tanstack/react-query';
import {
  DegenApi,
  DegenClient,
  DegenSocket,
  decodeMsg,
  getNetwork,
  parseMemo,
  toBech32,
  type FetchLike,
} from '@degen/sdk';
import type {
  Activity,
  BlockSummary,
  NetworkStatus,
  Portfolio,
  SearchResult,
  TxSummary,
  ValidatorInfo,
} from '@degen/types';
import { fixtureBlocks, type FixtureTx } from './fixtures';

export const WALLET = toBech32(new Uint8Array(20).fill(9));
export const FUNDER = toBech32(new Uint8Array(20).fill(4));
export const COLLECTION = toBech32(new Uint8Array(32).fill(5));

/** A WebSocket that never connects: pages fall back to REST. */
class SilentSocket {
  readyState = 0;
  onopen: (() => void) | null = null;
  onclose: (() => void) | null = null;
  onmessage: (() => void) | null = null;
  onerror: (() => void) | null = null;
  send() {}
  close() {}
  addEventListener() {}
  removeEventListener() {}
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const notFound = () => json(404, { error: { code: 'NOT_FOUND', message: 'not found' } });

export function txSummary(t: FixtureTx): TxSummary {
  const memo = parseMemo(t.view.memo);
  return {
    hash: t.view.hash,
    height: t.height,
    time: t.time,
    code: t.code,
    codespace: t.codespace || null,
    signer: WALLET,
    fee: t.view.fee.amount[0]?.amount ?? '0',
    gasUsed: t.gasUsed,
    gasWanted: t.gasWanted,
    memo: t.view.memo,
    app: memo.app,
    msgs: t.view.messages.map((m) => ({ typeUrl: m.typeUrl, summary: decodeMsg(m).summary })),
  };
}

export interface FakeNet {
  fetch: FetchLike;
  calls: string[];
  latestHeight: number;
  txs: FixtureTx[];
  activity: Activity[];
}

export function createFakeNet(
  opts: {
    activityRows?: number;
    failed?: Record<string, { codespace: string; code: number }>;
  } = {},
): FakeNet {
  const blocks = fixtureBlocks().slice(0, 40); // the e2e fixture: unique heights
  const txs = blocks.flatMap((b) => b.txs);
  const latest = blocks[blocks.length - 1]!;
  const summaries = blocks.map((b): BlockSummary => ({
    height: b.height,
    hash: b.hash,
    time: b.time,
    proposer: b.proposer,
    proposerMoniker: 'localnet',
    txCount: b.txs.length,
    gasUsed: b.txs.reduce((a, t) => a + t.gasUsed, 0),
  }));
  const activity: Activity[] = Array.from({ length: opts.activityRows ?? 3 }, (_, i) => ({
    id: `a${i}`,
    height: 100 + i,
    txHash: (txs[i % txs.length] as FixtureTx).view.hash,
    ts: latest.time - i * 1000,
    kind: i % 2 ? 'receive' : 'curve_buy',
    summary: i === 0 ? '=HYPERLINK("x") buy' : `Activity ${i}`,
    amounts: [{ denom: 'udegen', amount: String(1_000_000 * (i + 1)), dir: i % 2 ? 'in' : 'out' }],
    counterparty: null,
    app: 'pump',
    success: true,
  }));
  const calls: string[] = [];

  const status: NetworkStatus = {
    chainId: 'degen-local-1',
    height: latest.height,
    blockTimeMs: 1500,
    tps1m: 0.5,
    validators: 1,
    bondedPct: '61.25',
    indexerLagBlocks: 0,
    paused: { bridge: false },
  };
  const validator: ValidatorInfo = {
    operator: toBech32(new Uint8Array(20).fill(9), 'mawvaloper'),
    moniker: 'localnet',
    votingPower: '99999000000000',
    commissionBps: 500,
    uptimePct: '99.5',
    jailed: false,
    status: 'bonded',
    website: null,
  };
  const portfolio: Portfolio = {
    address: WALLET,
    name: null,
    native: '1234500000',
    positions: [],
    totals: { valueQuote: '0', realizedPnlQuote: '0', unrealizedPnlQuote: '0' },
  };

  const api = (path: string, q: URLSearchParams): Response => {
    if (path === '/status') return json(200, status);
    if (path === '/blocks')
      return json(200, {
        items: [...summaries].reverse().slice(0, Number(q.get('limit') ?? 50)),
        next: null,
      });
    let m = /^\/blocks\/(\d+)$/.exec(path);
    if (m) {
      const b = summaries.find((x) => x.height === Number(m![1]));
      if (!b) return notFound();
      const fb = blocks.find((x) => x.height === b.height)!;
      return json(200, { ...b, txs: fb.txs.map(txSummary) });
    }
    if (path === '/txs') {
      const all = [...txs].reverse().map(txSummary);
      return json(200, { items: all.slice(0, Number(q.get('limit') ?? 50)), next: null });
    }
    m = /^\/txs\/([0-9A-F]{64})$/.exec(path);
    if (m) {
      const t = txs.find((x) => x.view.hash === m![1]);
      const fail = opts.failed?.[m[1] ?? ''];
      return t
        ? json(200, { ...txSummary(t), ...fail, events: t.events, rawLog: fail ? 'failed' : '' })
        : notFound();
    }
    if (path === '/validators') return json(200, [validator]);
    if (path === '/search') {
      const out: SearchResult[] = [
        { kind: 'token', id: COLLECTION, label: 'TRNCH', sub: 'Trench Rat', image: null },
      ];
      return json(200, out);
    }
    m = /^\/wallets\/([a-z0-9]+)\/(portfolio|meta|activity|nfts)$/.exec(path);
    if (m) {
      if (m[2] === 'portfolio') return json(200, { ...portfolio, address: m[1] });
      if (m[2] === 'meta')
        return json(200, { firstSeen: latest.time - 86_400_000, firstFunder: FUNDER, txCount: 3 });
      if (m[2] === 'nfts') return json(200, { items: [], next: null });
      const kind = q.get('kind');
      const rows = kind ? activity.filter((a) => a.kind === kind) : activity;
      const start = Number(q.get('cursor') ?? 0);
      const limit = Number(q.get('limit') ?? 50);
      const end = start + limit;
      return json(200, {
        items: rows.slice(start, end),
        next: end < rows.length ? String(end) : null,
      });
    }
    if (/^\/names\/owner\//.test(path)) return json(200, []);
    if (/^\/tokens\//.test(path)) return notFound();
    m = /^\/nft\/collections\/([a-z0-9]+)$/.exec(path);
    if (m)
      return m[1] === COLLECTION
        ? json(200, {
            address: COLLECTION,
            name: 'Trench Rats',
            symbol: 'RATS',
            description: 'Test collection',
            image: null,
            creator: WALLET,
            creatorName: null,
            royaltyBps: 500,
            maxSupply: 100,
            minted: 7,
            transferable: true,
            revealed: true,
            phases: [],
            activePhase: null,
            stats: {
              floor: null,
              volume24h: '0',
              volumeAll: '0',
              owners: 3,
              listed: 0,
              sales24h: 0,
              change24hPct: null,
            },
            hidden: false,
            verified: false,
          })
        : notFound();
    return notFound();
  };

  const rest = (path: string): Response => {
    const m = /^\/cosmos\/base\/tendermint\/v1beta1\/blocks\/(\d+)$/.exec(path);
    if (m) {
      const b = blocks.find((x) => x.height === Number(m[1]));
      return b ? json(200, { block: { data: { txs: b.txs.map((t) => t.base64) } } }) : notFound();
    }
    return json(501, { code: 12, message: 'not implemented' });
  };

  const fetch: FetchLike = async (input) => {
    const url = new URL(String(input));
    calls.push(`${url.pathname}${url.search}`);
    if (url.pathname.startsWith('/v1/')) return api(url.pathname.slice(3), url.searchParams);
    return rest(url.pathname);
  };
  return { fetch, calls, latestHeight: latest.height, txs, activity };
}

/** SDK clients over the fake network, for `<ScanApp clients={…}>`. */
export function fakeClients(net: FakeNet) {
  const network = getNetwork('local');
  return {
    api: new DegenApi({ network, fetch: net.fetch, retries: 0 }),
    client: new DegenClient({ network, fetch: net.fetch }),
    ws: new DegenSocket({ network, WebSocket: SilentSocket as never }),
    queryClient: new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: 60_000 } },
    }),
  };
}
