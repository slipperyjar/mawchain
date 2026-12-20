import { ENVS } from './generated.ts';
import type { DegenEnv } from './generated.ts';

const VALID = new Set<string>(ENVS);

/** Returns the value if it names a known environment, otherwise null. */
export function parseEnv(value: string | null | undefined): DegenEnv | null {
  return value !== null && value !== undefined && VALID.has(value) ? (value as DegenEnv) : null;
}

/**
 * Environment of a Vite build mode, the same rule `getEnv()` applies in the browser: an env name
 * picks itself, `production` is the testnet, anything else (development, test) is local.
 */
export function envForMode(mode: string): DegenEnv {
  return parseEnv(mode) ?? (mode === 'production' ? 'testnet' : 'local');
}

function viteMode(): string | undefined {
  // Must stay the literal `import.meta.env` so Vite and Vitest can replace it; undefined in plain Node.
  // vite/client types exist only inside apps, so the property is unknown to TS here.
  // eslint-disable-next-line @typescript-eslint/ban-ts-comment -- ts-expect-error would fail inside apps
  // @ts-ignore
  const mode: unknown = import.meta.env?.MODE;
  return typeof mode === 'string' ? mode : undefined;
}

function processEnv(name: string): string | undefined {
  return (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.[
    name
  ];
}

/**
 * Current network environment.
 *
 * - Frontends: Vite `import.meta.env.MODE` (`vite --mode devnet`, `vite build --mode testnet`).
 *   A plain `vite build` (mode `production`) targets `testnet`.
 * - Node (services, scripts, tests): `DEGEN_ENV=local|devnet|testnet`.
 * - Nothing set (or Vite `development` / Vitest `test`): `local`.
 *
 * Unknown explicit values throw instead of silently pointing at the wrong network.
 */
export function getEnv(): DegenEnv {
  const mode = viteMode();
  const fromMode = parseEnv(mode);
  if (fromMode) return fromMode;
  if (mode === 'production') return 'testnet';

  const raw = processEnv('DEGEN_ENV');
  if (raw !== undefined && raw !== '') {
    const fromEnv = parseEnv(raw);
    if (!fromEnv) throw new Error(`DEGEN_ENV="${raw}" is not one of ${ENVS.join(', ')}`);
    return fromEnv;
  }
  if (mode !== undefined && mode !== 'development' && mode !== 'test') {
    throw new Error(
      `Vite mode "${mode}" is not one of ${ENVS.join(', ')}, development, test, production`,
    );
  }
  return 'local';
}
