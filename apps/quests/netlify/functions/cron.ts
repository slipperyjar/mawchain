/**
 * Netlify scheduled function (every minute): mints badge claims that a claim request could not
 * finish (the minter was busy or the network slow) and prunes old rate-limit windows.
 */
import type { Config } from '@netlify/functions';
import { drainBadges } from '../lib/badges.ts';
import { missingBadges, missingCore } from '../lib/env.ts';
import { depsFromEnv, type RouterDeps } from '../lib/router.ts';

let deps: RouterDeps | null = null;

export default async (): Promise<Response> => {
  deps ??= depsFromEnv();
  const d = deps;
  if (missingCore(d.env).length) return new Response(null, { status: 204 });
  const pruned = await d.sql<Array<{ n: number }>>`select prune_rate_limits() as n`;
  const drained = missingBadges(d.env).length
    ? { ran: false, minted: 0 }
    : await drainBadges(d, d.minter, { budgetMs: 20_000 });
  d.log(`quests cron: pruned ${pruned[0]?.n ?? 0} rate windows, minted ${drained.minted} badges`);
  return new Response(null, { status: 204 });
};

export const config: Config = {
  schedule: '* * * * *',
};
