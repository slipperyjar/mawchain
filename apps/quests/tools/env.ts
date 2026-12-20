/**
 * Env of the operator tools: `apps/quests/.env` when present, then the process env (so CI and a
 * one-off `SUPABASE_DB_URL=… pnpm …` work too).
 */
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import postgres from 'postgres';

const envFile = fileURLToPath(new URL('../.env', import.meta.url));
if (existsSync(envFile)) process.loadEnvFile(envFile);

export function dbUrl(): string {
  const url = process.env['SUPABASE_DB_URL']?.trim();
  if (!url) {
    console.error('Set SUPABASE_DB_URL (apps/quests/.env or the environment).');
    process.exit(2);
  }
  return url;
}

export function openDb(url = dbUrl()) {
  return postgres(url, { max: 1, prepare: false, onnotice: () => undefined });
}

/** `--name value` / `--name=value` from argv. */
export function flag(name: string, argv = process.argv.slice(2)): string | undefined {
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i] ?? '';
    if (a === `--${name}`) return argv[i + 1];
    if (a.startsWith(`--${name}=`)) return a.slice(name.length + 3);
  }
  return undefined;
}
