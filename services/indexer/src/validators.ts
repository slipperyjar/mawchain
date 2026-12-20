/**
 * Validators poller (every 30 s): validator set from chain REST into `validators` (consensus
 * address = first 20 bytes of sha256(ed25519 pubkey), upper hex, the form block signatures use),
 * plus staking pool, supply and the bridge pause flag for `NetworkStatus` (Redis `chain:info`).
 */
import { sha256 } from '@noble/hashes/sha2.js';
import { DENOM } from '@degen/config';
import { toScaled } from '@degen/sdk/amount';
import {
  KEYS,
  RestError,
  restGet,
  restGetAll,
  type Logger,
  type Redis,
  type Sql,
} from '@degen/service-shared';

interface RestValidator {
  operator_address: string;
  consensus_pubkey?: { '@type'?: string; key?: string };
  jailed: boolean;
  status: string;
  tokens: string;
  description?: { moniker?: string; website?: string };
  commission?: { commission_rates?: { rate?: string } };
}

const STATUS: Record<string, string> = {
  BOND_STATUS_BONDED: 'bonded',
  BOND_STATUS_UNBONDING: 'unbonding',
  BOND_STATUS_UNBONDED: 'unbonded',
};

export function consAddress(pubkeyB64: string): string {
  return Buffer.from(sha256(Buffer.from(pubkeyB64, 'base64')).slice(0, 20))
    .toString('hex')
    .toUpperCase();
}

/** "0.100000000000000000" → 1000 bps (truncated). */
export const rateToBps = (rate: string | undefined): number => Number(toScaled(rate ?? '0', 4));

export class ValidatorsPoller {
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly d: {
      sql: Sql;
      redis: Redis;
      restUrl: string;
      log: Logger;
      intervalMs?: number;
    },
  ) {}

  start(): void {
    const loop = async () => {
      try {
        await this.poll();
      } catch (e) {
        this.d.log.warn({ err: (e as Error).message }, 'validators poll failed');
      }
      this.timer = setTimeout(loop, this.d.intervalMs ?? 30_000);
    };
    void loop();
  }

  stop(): void {
    if (this.timer) clearTimeout(this.timer);
  }

  async poll(): Promise<void> {
    const { sql, redis, restUrl } = this.d;
    const vals = await restGetAll<RestValidator>(
      restUrl,
      '/cosmos/staking/v1beta1/validators',
      'validators',
    );
    if (vals.length) {
      await sql`
        insert into validators (operator, cons_address, moniker, website, voting_power, commission_bps, jailed, status, updated_at)
        select x.o, x.c, x.m, x.w, x.vp, x.cb, x.j, x.s, now()
        from unnest(${vals.map((v) => v.operator_address)}::text[],
          ${vals.map((v) => (v.consensus_pubkey?.key ? consAddress(v.consensus_pubkey.key) : null))}::text[],
          ${vals.map((v) => v.description?.moniker ?? '')}::text[], ${vals.map((v) => v.description?.website || null)}::text[],
          ${vals.map((v) => v.tokens)}::numeric[], ${vals.map((v) => rateToBps(v.commission?.commission_rates?.rate))}::int[],
          ${vals.map((v) => v.jailed)}::bool[], ${vals.map((v) => STATUS[v.status] ?? 'unbonded')}::text[])
          as x(o, c, m, w, vp, cb, j, s)
        on conflict (operator) do update set cons_address = excluded.cons_address, moniker = excluded.moniker,
          website = excluded.website, voting_power = excluded.voting_power, commission_bps = excluded.commission_bps,
          jailed = excluded.jailed, status = excluded.status, updated_at = excluded.updated_at`;
    }
    const [pool, supply, bridgePaused] = await Promise.all([
      restGet<{ pool: { bonded_tokens: string } }>(restUrl, '/cosmos/staking/v1beta1/pool'),
      restGet<{ amount: { amount: string } }>(
        restUrl,
        `/cosmos/bank/v1beta1/supply/by_denom?denom=${DENOM.base}`,
      ),
      this.bridgePaused(),
    ]);
    await redis.set(
      KEYS.chainInfo,
      JSON.stringify({
        bonded: pool.pool.bonded_tokens,
        supply: supply.amount.amount,
        bridgePaused,
      }),
      'PX',
      5 * 60_000,
    );
  }

  /** The x/bridge pause flag (P14). A node without the module answers 501/404: the bridge counts as not paused. */
  private async bridgePaused(): Promise<boolean> {
    try {
      const r = await restGet<{ params?: { paused?: boolean } }>(
        this.d.restUrl,
        '/degen/bridge/v1/params',
        { retries: 0 },
      );
      return r.params?.paused === true;
    } catch (e) {
      if (e instanceof RestError || /HTTP 50[01]/.test((e as Error).message)) return false;
      throw e;
    }
  }
}
