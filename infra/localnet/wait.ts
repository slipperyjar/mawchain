import { waitAll } from './lib/wait-all.ts';
import type { Probe } from './lib/wait-all.ts';
import { REPO_ROOT, detectProfiles, loadEnvFiles, localSettings } from './lib/stack-config.ts';
import { probesFor } from './lib/wait-all.ts';

// Usage: tsx infra/localnet/wait.ts [--probes postgres,redis,rpc,api] [--timeout <sec>]
// Without --probes it checks what the detected profiles provide (see stack-config.ts).
const KNOWN: Probe[] = ['postgres', 'redis', 'rpc', 'api'];

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? undefined : process.argv[i + 1];
}

loadEnvFiles();
const settings = localSettings(process.env);
const timeout = arg('timeout');
if (timeout !== undefined) settings.waitTimeoutSec = Number.parseInt(timeout, 10);

const requested = arg('probes');
const probes: Probe[] = requested
  ? requested.split(',').map((p) => {
      if (!(KNOWN as string[]).includes(p))
        throw new Error(`unknown probe "${p}" (known: ${KNOWN.join(', ')})`);
      return p as Probe;
    })
  : probesFor(detectProfiles(REPO_ROOT, process.env.DEV_STACK_PROFILES));

const results = await waitAll(probes, settings);
const failed = [...results].filter(([, r]) => !r.ok);
if (failed.length > 0) {
  console.error(
    `not healthy after ${settings.waitTimeoutSec}s: ${failed.map(([p]) => p).join(', ')}`,
  );
  process.exit(1);
}
console.log('all probes healthy');
