import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

/** Builds the extension for the local network before the run. */
export default function globalSetup(): void {
  if (process.env.DEGEN_E2E !== '1') return;
  execFileSync('pnpm', ['exec', 'wxt', 'build', '--mode', 'development'], {
    cwd: fileURLToPath(new URL('..', import.meta.url)),
    stdio: 'inherit',
  });
}
