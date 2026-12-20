import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { REPO_ROOT, loadConfig } from '../scripts/lib/config.ts';
import { runCodegen } from '../scripts/lib/codegen.ts';
import { checkGoParams, hasGo } from '../scripts/lib/go-check.ts';
import {
  GENERATED_FILES,
  allGeneratedPaths,
  appUrl,
  generateAll,
  keplrChainInfo,
  nodeHosts,
  resolveEndpoints,
} from '../scripts/lib/generate.ts';
import { makeTempRoot } from './helpers.ts';

const cfg = loadConfig();

describe('codegen', () => {
  it('is deterministic', () => {
    expect([...generateAll(cfg)]).toEqual([...generateAll(cfg)]);
  });

  it('committed generated files are up to date (idempotent)', () => {
    const result = runCodegen(REPO_ROOT, { check: true });
    expect(result.written).toEqual([]);
    expect(result.unchanged.sort()).toEqual(allGeneratedPaths().sort());
  });

  it('second run on a fresh root changes nothing', () => {
    const root = makeTempRoot();
    expect(runCodegen(root).written.length).toBe(allGeneratedPaths().length);
    expect(runCodegen(root).written).toEqual([]);
  });

  it('builds endpoints with {domain} substituted and ws URLs derived', () => {
    expect(resolveEndpoints(cfg, 'local')).toEqual({
      chainId: cfg.chains.local.chainId,
      rpc: 'http://127.0.0.1:26657',
      rpcWs: 'ws://127.0.0.1:26657/websocket',
      rest: 'http://127.0.0.1:1317',
      api: 'http://127.0.0.1:8080',
      apiWs: 'ws://127.0.0.1:8080/v1/ws',
    });
    const testnet = resolveEndpoints(cfg, 'testnet');
    expect(testnet.rpc).toBe(`https://rpc.${cfg.brand.domain}`);
    expect(testnet.rpcWs).toBe(`wss://rpc.${cfg.brand.domain}/websocket`);
    expect(testnet.apiWs).toBe(`wss://api.${cfg.brand.domain}/v1/ws`);
    expect(JSON.stringify(resolveEndpoints(cfg, 'devnet'))).not.toContain('{domain}');
  });

  it('builds app URLs: hub on apex, apps on subdomains, localhost ports locally', () => {
    const d = cfg.brand.domain;
    expect(appUrl(cfg, 'testnet', 'hub')).toBe(`https://${d}`);
    expect(appUrl(cfg, 'testnet', 'trade')).toBe(`https://trade.${d}`);
    expect(appUrl(cfg, 'devnet', 'hub')).toBe(`https://devnet.${d}`);
    expect(appUrl(cfg, 'devnet', 'swap')).toBe(`https://swap.devnet.${d}`);
    expect(appUrl(cfg, 'local', 'wallet')).toBe(`http://localhost:${cfg.apps.wallet}`);
  });

  it('derives node proxy hosts for devnet and testnet (grpc next to the hub base)', () => {
    const d = cfg.brand.domain;
    expect(nodeHosts(cfg, 'testnet')).toMatchObject({
      chainId: cfg.chains.testnet.chainId,
      baseDomain: d,
      rpcHost: `rpc.${d}`,
      restHost: `rest.${d}`,
      grpcHost: `grpc.${d}`,
      apiHost: `api.${d}`,
      hubUrl: `https://${d}`,
    });
    expect(nodeHosts(cfg, 'devnet')).toMatchObject({
      baseDomain: `devnet.${d}`,
      rpcUrl: `https://rpc.devnet.${d}`,
      grpcHost: `grpc.devnet.${d}`,
    });
  });

  it('emits Ansible vars and install.sh defaults from chain.json (P04)', () => {
    const files = generateAll(cfg);
    const yml = files.get(GENERATED_FILES.ansibleChain) ?? '';
    expect(yml).toMatch(/^# Code generated .* DO NOT EDIT\.$/m);
    const vars = Object.fromEntries(
      yml
        .split('\n')
        .filter((l) => /^[a-z_]+: /.test(l))
        .map((l) => {
          const i = l.indexOf(': ');
          return [l.slice(0, i), JSON.parse(l.slice(i + 2)) as unknown];
        }),
    ) as Record<string, unknown>;
    expect(vars.degen_denom).toBe(cfg.nativeDenom.base);
    expect(vars.degen_networks).toMatchObject({
      devnet: { chain_id: cfg.chains.devnet.chainId, grpc_host: `grpc.devnet.${cfg.brand.domain}` },
      testnet: { rpc_url: `https://rpc.${cfg.brand.domain}` },
    });
    expect(vars.degen_app_origins).toContain(`https://swap.${cfg.brand.domain}`);

    const env = files.get(GENERATED_FILES.publicNetworkEnv) ?? '';
    expect(env).toContain(`DEGEN_DEVNET_CHAIN_ID='${cfg.chains.devnet.chainId}'\n`);
    expect(env).toContain(`DEGEN_TESTNET_RPC='https://rpc.${cfg.brand.domain}'\n`);
    expect(env).not.toContain('{domain}');
  });

  it('emits Keplr chain info from chain.json (01 §16)', () => {
    const info = keplrChainInfo(cfg, 'testnet');
    expect(info.chainId).toBe(cfg.chains.testnet.chainId);
    expect(info.bip44.coinType).toBe(cfg.coinType);
    expect(info.bech32Config.bech32PrefixValAddr).toBe(`${cfg.bech32Prefix}valoper`);
    expect(info.currencies[0]).toEqual({
      coinDenom: cfg.nativeDenom.display,
      coinMinimalDenom: cfg.nativeDenom.base,
      coinDecimals: cfg.nativeDenom.exponent,
    });
    expect(info.feeCurrencies[0]?.gasPriceStep).toEqual({ low: 0.01, average: 0.025, high: 0.04 });
    const onDisk = JSON.parse(
      readFileSync(join(REPO_ROOT, GENERATED_FILES.chainInfo), 'utf8'),
    ) as unknown;
    expect(onDisk).toEqual(info);
  });

  it('emits Go params with the constants P00 promises', () => {
    const go = generateAll(cfg).get(GENERATED_FILES.go) ?? '';
    expect(go).toMatch(/^\/\/ Code generated .* DO NOT EDIT\.$/m);
    expect(go).toContain('package params');
    expect(go).not.toMatch(/^import\b/m);
    for (const name of [
      'Bech32Prefix',
      'CoinType',
      'BaseDenom',
      'DisplayDenom',
      'DenomExponent',
      'ChainIDs',
    ]) {
      expect(go).toMatch(new RegExp(`^(const|var) ${name}\\b`, 'm'));
    }
    expect(go).toContain(`const Bech32Prefix = "${cfg.bech32Prefix}"`);
  });

  // A cold Go build cache (fresh CI runner) needs well over the default 5 s for vet + build.
  it.skipIf(!hasGo())(
    'Go params package is gofmt-clean and compiles without dependencies',
    { timeout: 120_000 },
    () => {
      const { ok, output } = checkGoParams(REPO_ROOT);
      expect(ok, output).toBe(true);
    },
  );
});
