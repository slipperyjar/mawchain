import { ENDPOINTS } from '@degen/config';
import { expect, test } from '@playwright/test';
import { checkPostgres, checkRedis } from '../lib/health.ts';
import {
  INDEXER_DB,
  REPO_ROOT,
  detectProfiles,
  loadEnvFiles,
  localSettings,
  postgresUrl,
} from '../lib/stack-config.ts';

loadEnvFiles();
const settings = localSettings(process.env);
const profiles = detectProfiles(REPO_ROOT, process.env.DEV_STACK_PROFILES);
const local = ENDPOINTS.local;

test.describe('localnet base services', () => {
  test('postgres serves the indexer database', async () => {
    expect(await checkPostgres(postgresUrl(settings), INDEXER_DB)).toMatchObject({ ok: true });
  });

  test('redis answers PING', async () => {
    expect(await checkRedis('127.0.0.1', settings.redisPort)).toMatchObject({ ok: true });
  });
});

test.describe('degend (profile chain)', () => {
  test.skip(!profiles.includes('chain'), 'profile "chain" is not available yet (P01)');

  test('RPC serves the configured chain ID and produces blocks', async ({ request }) => {
    const first = await (await request.get(`${local.rpc}/status`)).json();
    expect(first.result.node_info.network).toBe(local.chainId);
    await expect
      .poll(
        async () =>
          Number(
            (await (await request.get(`${local.rpc}/status`)).json()).result.sync_info
              .latest_block_height,
          ),
        {
          timeout: 15_000,
        },
      )
      .toBeGreaterThan(Number(first.result.sync_info.latest_block_height));
  });

  test('REST answers node_info', async ({ request }) => {
    const res = await request.get(`${local.rest}/cosmos/base/tendermint/v1beta1/node_info`);
    expect(res.ok()).toBe(true);
    expect((await res.json()).default_node_info.network).toBe(local.chainId);
  });
});

test.describe('indexer API (profile data)', () => {
  test.skip(!profiles.includes('data'), 'profile "data" is not available yet (P06)');

  test('GET /v1/status returns NetworkStatus for the local chain', async ({ request }) => {
    const res = await request.get(`${local.api}/v1/status`);
    expect(res.ok()).toBe(true);
    const status = await res.json();
    expect(status.chainId).toBe(local.chainId);
    expect(typeof status.height).toBe('number');
  });
});
