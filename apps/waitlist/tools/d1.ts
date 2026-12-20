/**
 * Applies `migrations/*.sql` to a D1 binding, tracked in wrangler's own `d1_migrations` table, so
 * the dev server, `wrangler d1 migrations apply --local` and `wrangler dev` share one local state.
 * Used by the dev server (tools/api-dev.ts) and the Worker tests.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { D1Database } from '../worker/env.ts';

export const MIGRATIONS_DIR = fileURLToPath(new URL('../migrations', import.meta.url));

/** Splits a migration into statements; trigger bodies (BEGIN … END;) stay whole. */
export function splitSql(sql: string): string[] {
  const out: string[] = [];
  let cur: string[] = [];
  let inTrigger = false;
  for (const raw of sql.split('\n')) {
    const line = raw.replace(/--.*$/, '').trimEnd();
    if (!line.trim()) continue;
    cur.push(line);
    if (/^\s*CREATE TRIGGER/i.test(line)) inTrigger = true;
    if (inTrigger ? /^\s*END;$/i.test(line) : line.endsWith(';')) {
      out.push(cur.join('\n'));
      cur = [];
      inTrigger = false;
    }
  }
  if (cur.length) out.push(cur.join('\n'));
  return out;
}

/** Applies the migrations that are not in `d1_migrations` yet; returns their file names. */
export async function migrate(db: D1Database, dir = MIGRATIONS_DIR): Promise<string[]> {
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS d1_migrations (
         id INTEGER PRIMARY KEY AUTOINCREMENT,
         name TEXT UNIQUE,
         applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL)`,
    )
    .run();
  const done = await db.prepare('SELECT name FROM d1_migrations').all<{ name: string }>();
  const applied = new Set(done.results.map((r) => r.name));
  const out: string[] = [];
  for (const f of readdirSync(dir)
    .filter((n) => n.endsWith('.sql'))
    .sort()) {
    if (applied.has(f)) continue;
    const stmts = splitSql(readFileSync(join(dir, f), 'utf8'));
    await db.batch([
      ...stmts.map((s) => db.prepare(s)),
      db.prepare('INSERT INTO d1_migrations (name) VALUES (?)').bind(f),
    ]);
    out.push(f);
  }
  return out;
}
