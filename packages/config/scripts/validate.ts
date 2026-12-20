import { resolve } from 'node:path';
import { parseArgs, stringFlag } from './lib/cli.ts';
import { ConfigError, REPO_ROOT, configWarnings, loadConfig } from './lib/config.ts';
import { BridgeConfigError, loadBridgeConfig } from './lib/bridge.ts';

// Usage: tsx packages/config/scripts/validate.ts [--root <dir>]
// Validates chain.json against chain.schema.json plus the semantic rules in lib/config.ts, and
// bridge.json against bridge.schema.json plus the rules in lib/bridge.ts (P14).
const { flags } = parseArgs(process.argv.slice(2));
const root = resolve(stringFlag(flags, 'root') ?? REPO_ROOT);

try {
  const cfg = loadConfig(root);
  for (const w of configWarnings(cfg)) console.warn(`warning: ${w}`);
  console.log(
    `chain.json is valid (${cfg.brand.name}, prefix "${cfg.bech32Prefix}", denom ${cfg.nativeDenom.base})`,
  );
  const bridge = loadBridgeConfig(root);
  const counts = Object.entries(bridge.networks)
    .map(([env, n]) => `${env}: ${n.chains.length} chains, ${n.assets.length} assets`)
    .join('; ');
  console.log(`bridge.json is valid (${counts})`);
} catch (err) {
  if (err instanceof ConfigError || err instanceof BridgeConfigError) {
    console.error(err.message);
    process.exit(1);
  }
  throw err;
}
