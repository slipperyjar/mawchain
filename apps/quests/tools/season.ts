/**
 * Starts (or stops) a season: sets its dates and makes it the only active one.
 *
 *   pnpm --filter @degen/quests season:start --id s1 [--name "Season 1"] [--starts 2027-01-10T16:00:00Z]
 *        [--days 56 | --ends 2027-03-07T16:00:00Z]
 *   pnpm --filter @degen/quests season:start --stop
 *
 * Without --starts the season starts now. On-chain quests count activity from the start only.
 */
import { flag, openDb } from './env.ts';

const stop = process.argv.includes('--stop');
const sql = openDb();
try {
  if (stop) {
    const r = await sql`update seasons set active = false where active returning id`;
    console.log(r.length ? `stopped ${r.map((x) => x['id']).join(', ')}` : 'no active season');
  } else {
    const id = flag('id') ?? 's1';
    const startsRaw = flag('starts');
    const starts = startsRaw ? new Date(startsRaw) : new Date();
    const days = Number(flag('days') ?? '56');
    const endsRaw = flag('ends');
    const ends = endsRaw ? new Date(endsRaw) : new Date(starts.getTime() + days * 86_400_000);
    if (Number.isNaN(starts.getTime()) || Number.isNaN(ends.getTime()) || ends <= starts)
      throw new Error('bad dates: --starts must be before --ends (ISO 8601), --days a number');
    const name = flag('name');
    await sql.begin(async (tx) => {
      const [s] = await tx`select id from seasons where id = ${id}`;
      if (!s) throw new Error(`season ${id} does not exist (apply the migrations first)`);
      await tx`update seasons set active = false where active and id <> ${id}`;
      await tx`
        update seasons set starts_at = ${starts}, ends_at = ${ends}, active = true,
               name = coalesce(${name ?? null}, name)
         where id = ${id}`;
    });
    console.log(`season ${id} active: ${starts.toISOString()} → ${ends.toISOString()}`);
  }
} finally {
  await sql.end();
}
