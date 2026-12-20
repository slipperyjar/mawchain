// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { ApiError, toBech32 } from '@degen/sdk';
import type { OgInput } from '@degen/ui/og';
import type { AddressMeta, TxDetail } from '@degen/sdk';
import type { Portfolio, TokenWithStats } from '@degen/types';
import {
  createOgHandler,
  defaultDeps,
  findFontsDir,
  networkEnv,
  ogInputFor,
  type OgApi,
} from '../netlify/lib/og-image';

const HASH = 'CD'.repeat(32);
const ADDR = toBech32(new Uint8Array(20).fill(3));
const TA = toBech32(new Uint8Array(32).fill(4));

const tx: TxDetail = {
  hash: HASH,
  height: 1234567,
  time: 0,
  code: 0,
  codespace: null,
  signer: ADDR,
  fee: '2500',
  gasUsed: 1,
  gasWanted: 2,
  memo: 'degen:app=pump;v=1',
  app: 'pump',
  msgs: [
    { typeUrl: '/degen.launchpad.v1.MsgBuy', summary: 'Buy PEPE for 25 DEGEN‮ on curve' },
    { typeUrl: '/cosmos.bank.v1beta1.MsgSend', summary: 'Send' },
  ],
  events: [],
  rawLog: '',
};

const portfolio: Portfolio = {
  address: ADDR,
  name: 'anon',
  native: '1234567890',
  positions: [],
  totals: { valueQuote: '0', realizedPnlQuote: '0', unrealizedPnlQuote: '0' },
};
const meta: AddressMeta = { firstSeen: Date.UTC(2026, 10, 5), firstFunder: null, txCount: 4321 };

const token = {
  ta: TA,
  denom: `t/${TA}`,
  symbol: 'PEPE',
  name: 'Pepe <b>Trench</b>',
  decimals: 6,
  status: 'curve',
  stats: {
    priceQuote: '0.0000042',
    mcapQuote: '4200000',
    liquidityQuote: '1000',
    holders: 1200,
    curve: { progressBps: 6425 },
  },
} as unknown as TokenWithStats;

function fakeApi(over: Partial<OgApi> = {}): OgApi {
  return {
    tx: vi.fn(async () => tx),
    portfolio: vi.fn(async () => portfolio),
    walletMeta: vi.fn(async () => meta),
    token: vi.fn(async () => token),
    ...over,
  } as OgApi;
}

describe('ogInputFor', () => {
  it('describes a tx by its first message, status and fee', async () => {
    const input = await ogInputFor({ kind: 'tx', id: HASH }, fakeApi(), 'Degen Scan');
    expect(input).toMatchObject({
      title: 'Buy PEPE for 25 DEGEN on curve +1 more',
      subtitle: 'Tx CDCDCDCD…CDCDCD · Degen Scan',
      tag: 'SUCCESS',
      insignia: 'scan',
    });
    expect(input.stats).toEqual([
      { label: 'Block', value: '1,234,567' },
      { label: 'Fee', value: '0.0025 DEGEN' },
      { label: 'Messages', value: '2' },
      { label: 'App', value: 'PUMP' },
    ]);
  });

  it('marks failed txs', async () => {
    const api = fakeApi({ tx: vi.fn(async () => ({ ...tx, code: 5 })) });
    expect((await ogInputFor({ kind: 'tx', id: HASH }, api, 'S')).tag).toBe('FAILED');
  });

  it('describes an address by its name, balance and history', async () => {
    const input = await ogInputFor({ kind: 'address', id: ADDR }, fakeApi(), 'Degen Scan');
    expect(input.title).toBe('anon.degen');
    expect(input.stats).toEqual([
      { label: 'Balance', value: '1,234.56 DEGEN' },
      { label: 'Tokens', value: '0' },
      { label: 'Txs', value: '4,321' },
      { label: 'First seen', value: '2026-11-05' },
    ]);
  });

  it('describes a token in DEGEN only, with curve progress', async () => {
    const input = await ogInputFor({ kind: 'token', id: TA }, fakeApi(), 'Degen Scan');
    expect(input.title).toBe('Pepe <b>Trench</b>');
    expect(input.tag).toBe('ON CURVE');
    expect(input.stats?.map((s) => s.label)).toEqual(['Price', 'Market cap', 'Holders', 'Curve']);
    expect(input.stats?.[1]?.value).toBe('4.2M DEGEN');
    expect(input.stats?.[3]?.value).toBe('64.2%');
    expect(JSON.stringify(input)).not.toMatch(/USD|\$/);
  });
});

describe('createOgHandler', () => {
  const render = vi.fn(async (_: OgInput) => new Uint8Array([137, 80, 78, 71]));

  it('renders a PNG with a long cache', async () => {
    const handler = createOgHandler({ api: fakeApi(), render, siteName: 'Degen Scan' });
    const res = await handler(new Request(`https://scan.example/og/tx/${HASH}.png`));
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/png');
    expect(res.headers.get('cache-control')).toBe('public, max-age=600');
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(new Uint8Array([137, 80, 78, 71]));
  });

  it('serves the generic card briefly cached when the entity is missing', async () => {
    const api = fakeApi({
      tx: vi.fn(async () => null),
      token: vi.fn(async () => {
        throw new ApiError(404, 'NOT_FOUND', 'no token');
      }),
    });
    const handler = createOgHandler({ api, render, siteName: 'Degen Scan' });
    for (const path of [`/og/tx/${HASH}.png`, `/og/token/${TA}.png`]) {
      render.mockClear();
      const res = await handler(new Request(`https://scan.example${path}`));
      expect(res.status).toBe(200);
      expect(res.headers.get('cache-control')).toBe('public, max-age=60');
      expect(render).toHaveBeenCalledWith(
        expect.objectContaining({ title: 'Degen Scan', tag: 'TESTNET' }),
      );
    }
  });

  it('logs API failures and still answers with the generic card', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const api = fakeApi({
      portfolio: vi.fn(async () => {
        throw new ApiError(502, 'UPSTREAM', 'down');
      }),
    });
    const res = await createOgHandler({ api, render, siteName: 'S' })(
      new Request(`https://scan.example/og/address/${ADDR}.png`),
    );
    expect(res.status).toBe(200);
    expect(err).toHaveBeenCalled();
    err.mockRestore();
  });

  it('rejects unknown paths and reports render failures', async () => {
    const handler = createOgHandler({ api: fakeApi(), render, siteName: 'S' });
    expect((await handler(new Request('https://scan.example/og/block/1.png'))).status).toBe(404);
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const broken = createOgHandler({
      api: fakeApi(),
      render: async () => {
        throw new Error('no fonts');
      },
      siteName: 'S',
    });
    const res = await broken(new Request(`https://scan.example/og/tx/${HASH}.png`));
    expect(res.status).toBe(500);
    expect(res.headers.get('cache-control')).toBe('no-store');
    err.mockRestore();
  });
});

describe('deployment helpers', () => {
  it('finds the fonts in the workspace and honors OG_FONTS_DIR', () => {
    expect(findFontsDir({}, process.cwd()).pathname).toMatch(/\/fonts\/$/);
    expect(() => findFontsDir({ OG_FONTS_DIR: '/nope' }, '/nope')).not.toThrow();
  });

  it('validates DEGEN_ENV with testnet as the default', () => {
    expect(networkEnv(undefined)).toBe('testnet');
    expect(networkEnv('devnet')).toBe('devnet');
    expect(() => networkEnv('mainnet')).toThrow(/DEGEN_ENV/);
  });

  it('renders a real card with the brand fonts', async () => {
    const deps = defaultDeps({ DEGEN_ENV: 'local' });
    const png = await deps.render({
      title: 'Buy PEPE for 25 DEGEN on curve',
      subtitle: 'Tx CDCDCDCD…CDCDCD',
      insignia: 'scan',
      tag: 'SUCCESS',
      stats: [{ label: 'Block', value: '1,234,567' }],
    });
    expect([...png.slice(0, 4)]).toEqual([137, 80, 78, 71]);
    expect(png.length).toBeGreaterThan(10_000);
  }, 30_000);
});
