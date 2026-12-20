/**
 * Tuning from `app_config` (rewards live in `quests.reward`; thresholds and limits here). Read once
 * per request: the table is a handful of rows. Defaults match 0003_season1.sql.
 */
import type { Sql } from './db.ts';

export interface Tuning {
  minTradeUdegen: string;
  refRequiredOnchain: number;
  refMinXAgeDays: number;
  refMinFollowers: number;
  refReward: number;
  sybilMaxFunded: number;
  sybilFunderAllowlist: string[];
  faucetAddresses: string[];
  rateAddressPerMin: number;
  rateIpPerMin: number;
  rateBadgePerHour: number;
}

export const DEFAULT_TUNING: Tuning = {
  minTradeUdegen: '10000000',
  refRequiredOnchain: 5,
  refMinXAgeDays: 30,
  refMinFollowers: 10,
  refReward: 300,
  sybilMaxFunded: 20,
  sybilFunderAllowlist: [],
  faucetAddresses: [],
  rateAddressPerMin: 30,
  rateIpPerMin: 120,
  rateBadgePerHour: 20,
};

const int = (v: unknown, d: number): number => {
  const n = typeof v === 'string' ? Number(v) : v;
  return typeof n === 'number' && Number.isInteger(n) && n >= 0 ? n : d;
};
const amount = (v: unknown, d: string): string => {
  const s = typeof v === 'number' && Number.isSafeInteger(v) ? String(v) : v;
  return typeof s === 'string' && /^(0|[1-9]\d{0,30})$/.test(s) ? s : d;
};
const list = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').map((x) => x.trim()) : [];

export function parseTuning(rows: Array<{ key: string; value: unknown }>): Tuning {
  const m = new Map(rows.map((r) => [r.key, r.value]));
  const d = DEFAULT_TUNING;
  return {
    minTradeUdegen: amount(m.get('min_trade_udegen'), d.minTradeUdegen),
    refRequiredOnchain: int(m.get('ref_required_onchain'), d.refRequiredOnchain),
    refMinXAgeDays: int(m.get('ref_min_x_age_days'), d.refMinXAgeDays),
    refMinFollowers: int(m.get('ref_min_followers'), d.refMinFollowers),
    refReward: int(m.get('ref_reward'), d.refReward),
    sybilMaxFunded: int(m.get('sybil_max_funded'), d.sybilMaxFunded),
    sybilFunderAllowlist: list(m.get('sybil_funder_allowlist')),
    faucetAddresses: list(m.get('faucet_addresses')),
    rateAddressPerMin: int(m.get('rate_address_per_min'), d.rateAddressPerMin),
    rateIpPerMin: int(m.get('rate_ip_per_min'), d.rateIpPerMin),
    rateBadgePerHour: int(m.get('rate_badge_per_hour'), d.rateBadgePerHour),
  };
}

export async function loadTuning(sql: Sql): Promise<Tuning> {
  const rows = await sql<Array<{ key: string; value: unknown }>>`select key, value from app_config`;
  return parseTuning(rows);
}
