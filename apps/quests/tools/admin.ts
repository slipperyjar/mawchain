/**
 * Anti-sybil review (P17 §4) from a terminal with the database URL:
 *
 *   pnpm --filter @degen/quests admin flagged                 # addresses held for review
 *   pnpm --filter @degen/quests admin review <addr> ok|banned [--as <name>]
 *   pnpm --filter @degen/quests admin recalc [--season s1] [--as <name>]
 *
 * `review ok` lets the address's on-chain quests and its referral count again; `banned` keeps it
 * off the board. `recalc` rebuilds the season's balances from the ledger and takes every held
 * address off the leaderboard. The same SQL functions work from the Supabase SQL editor.
 */
import { flag, openDb } from './env.ts';

const [cmd, a1, a2] = process.argv
  .slice(2)
  .filter((a, i, all) => !a.startsWith('--') && !all[i - 1]?.startsWith('--'));
const who = flag('as') ?? process.env['USER'] ?? 'operator';
const sql = openDb();
try {
  if (cmd === 'flagged') {
    const rows = await sql`
      select address, x_handle, flags, created_at from profiles
       where flags ? 'sybil' or flags ? 'review' order by created_at desc limit 500`;
    for (const r of rows)
      console.log(`${r['address']}  @${r['x_handle'] ?? '-'}  ${JSON.stringify(r['flags'])}`);
    console.log(`${rows.length} flagged`);
  } else if (cmd === 'review' && a1 && (a2 === 'ok' || a2 === 'banned')) {
    const [r] = await sql`select admin_review(${who}, ${a1}, ${a2}) as ok`;
    console.log(r?.['ok'] ? `${a1}: ${a2}` : `${a1}: no such profile`);
  } else if (cmd === 'recalc') {
    const season = flag('season') ?? 's1';
    const [r] = await sql`select o_rows, o_off_board from admin_recalc(${who}, ${season})`;
    console.log(
      `${season}: ${r?.['o_rows']} balances rebuilt, ${r?.['o_off_board']} off the board`,
    );
  } else {
    console.error(
      'usage: admin flagged | admin review <address> ok|banned | admin recalc [--season s1]',
    );
    process.exitCode = 2;
  }
} finally {
  await sql.end();
}
