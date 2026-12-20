/**
 * Applies `supabase/migrations/*.sql` in name order. Every file is idempotent and runs in its own
 * transaction, so running the tool again is safe. Same files as the Supabase SQL editor or
 * `supabase db push` would apply (apps/quests/SETUP.md §2).
 *
 *   pnpm --filter @degen/quests db:migrate
 */
import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { openDb } from './env.ts';

export const MIGRATIONS = fileURLToPath(new URL('../supabase/migrations/', import.meta.url));

export async function migrate(
  sql: ReturnType<typeof openDb>,
  log = console.log,
): Promise<string[]> {
  const files = (await readdir(MIGRATIONS)).filter((f) => /^\d{4}_.+\.sql$/.test(f)).sort();
  for (const f of files) {
    const text = await readFile(`${MIGRATIONS}${f}`, 'utf8');
    await sql.begin((tx) => tx.unsafe(text));
    log(`applied ${f}`);
  }
  return files;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const sql = openDb();
  try {
    await migrate(sql);
  } finally {
    await sql.end();
  }
}
