/**
 * Page tests: the whole app (router + Degen provider) over an in-memory chain REST and indexer API
 * served through the SDK clients' `fetch`, with a connected test signer. External networks are not
 * reached: the release check is stubbed.
 */
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient } from '@tanstack/react-query';
import { RouterProvider, createMemoryHistory, createRouter } from '@tanstack/react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DegenProvider } from '@degen/react';
import { BRAND } from '@degen/config';
import {
  DegenApi,
  DegenClient,
  DegenSocket,
  getNetwork,
  toBech32,
  toEmojiAddress,
  type EncodeObject,
  type FetchLike,
  type Signer,
} from '@degen/sdk';
import type * as EvmModule from '../src/lib/evm.ts';
import { findAsset } from '../src/lib/networks.ts';
import { HONESTY_TEXT } from '../src/components/Notices.tsx';
import { routeTree } from '../src/router.tsx';
import { STORAGE_KEY } from '../src/lib/pending.ts';

vi.mock('../src/lib/evm.ts', async (orig) => ({
  ...(await orig<typeof EvmModule>()),
  evmReleased: vi.fn(async () => true),
  evmPaused: vi.fn(async () => false),
  evmLocked: vi.fn(async () => 10_000_000n),
}));

const ME = toBech32(new Uint8Array(20).fill(7));
const DEST = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';
const HASH = 'AB'.repeat(32);
const usdc = findAsset('evm-local', 'USDC')!;

class SilentSocket {
  readyState = 0;
  onopen = null;
  onclose = null;
  onmessage = null;
  onerror = null;
  send() {}
  close() {}
  addEventListener() {}
  removeEventListener() {}
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

interface Fake {
  paused: boolean;
  remaining: string;
  sent: EncodeObject[][];
  fetch: FetchLike;
}

function fake(): Fake {
  const f: Fake = {
    paused: false,
    remaining: '90000000000',
    sent: [],
    fetch: async () => json(404, {}),
  };
  const asset = {
    origin_chain: 'evm-local',
    origin_address: usdc.address,
    ta: usdc.ta,
    symbol: 'USDC',
    name: usdc.name,
    decimals: 6,
    min_amount: '1000000',
    max_per_tx: '10000000000',
    daily_limit: '100000000000',
    enabled: true,
  };
  f.fetch = async (input) => {
    const url = new URL(input);
    const p = url.pathname;
    if (p.endsWith('/degen/bridge/v1/params'))
      return json(200, {
        params: {
          attesters: [{ operator: ME }, { operator: ME }, { operator: ME }],
          threshold: 2,
          guardian: ME,
          paused: f.paused,
          chains: [{ id: 'evm-local', kind: 'CHAIN_KIND_EVM', confirmations: 2, enabled: true }],
          assets: [asset],
        },
      });
    if (p.endsWith('/degen/bridge/v1/status'))
      return json(200, {
        paused: f.paused,
        requested_outbound: '1',
        queued_inbound: '0',
        next_outbound_id: '8',
      });
    if (p.includes('/degen/bridge/v1/limits/'))
      return json(200, {
        asset,
        used: '0',
        remaining: f.remaining,
        supply: '5000000',
        totals: { minted: '5000000', burned: '0' },
      });
    if (p.includes('/degen/bridge/v1/outbound/7'))
      return json(200, {
        outbound: {
          id: '7',
          sender: ME,
          ta: usdc.ta,
          denom: usdc.denom,
          amount: '2500000',
          dest_chain: 'evm-local',
          dest_address: DEST,
          origin_asset: usdc.address,
          created_height: '120',
          status: 'OUTBOUND_STATUS_SIGNED',
          signatures: [],
        },
        signatures: 2,
        threshold: 2,
      });
    if (p.includes('/cosmos/tx/v1beta1/txs/'))
      return json(200, {
        tx_response: {
          txhash: HASH,
          height: '120',
          code: 0,
          events: [
            {
              type: 'degen.bridge.v1.EventOutboundRequested',
              attributes: [{ key: 'outbound_id', value: '"7"' }],
            },
          ],
        },
      });
    if (p.includes('/by_denom'))
      return json(200, {
        balance: {
          denom: url.searchParams.get('denom'),
          amount: url.searchParams.get('denom') === 'udegen' ? '5000000' : '10000000',
        },
      });
    if (p.endsWith('/v1/status'))
      return json(200, {
        chainId: 'degen-local-1',
        height: 120,
        blockTimeMs: 2000,
        tps1m: 0,
        validators: 1,
        bondedPct: '0',
        indexerLagBlocks: 0,
        paused: { bridge: f.paused },
      });
    if (p.includes('/activity')) return json(200, { items: [], next: null });
    return json(404, { error: { code: 'NOT_FOUND', message: `no fake for ${p}` } });
  };
  return f;
}

function signer(f: Fake): Signer {
  return {
    kind: 'local',
    getAccount: async () => ({ address: ME, pubKey: 'A'.repeat(44), name: null }),
    signArbitrary: async () => ({ signatureBase64: 'c2ln', pubKey: 'A'.repeat(44) }),
    signAndBroadcast: async (
      msgs: readonly EncodeObject[],
      opts?: { onStatus?: (s: 'signing' | 'broadcasting' | 'pending', h?: string) => void },
    ) => {
      f.sent.push([...msgs]);
      opts?.onStatus?.('signing');
      opts?.onStatus?.('broadcasting', HASH);
      return {
        txHash: HASH,
        height: 120,
        code: 0,
        rawLog: '',
        gasWanted: 1,
        gasUsed: 1,
        sequence: '1',
      };
    },
    disconnect: async () => undefined,
    on: () => () => undefined,
  } as unknown as Signer;
}

function renderApp(f: Fake, path: string, withSigner = true) {
  const network = getNetwork('local');
  const router = createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: [path] }),
  });
  render(
    <DegenProvider
      network={network}
      appId="bridge"
      api={new DegenApi({ network, fetch: f.fetch, retries: 0 })}
      client={new DegenClient({ network, fetch: f.fetch })}
      ws={new DegenSocket({ network, WebSocket: SilentSocket as never })}
      queryClient={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      {...(withSigner ? { signer: signer(f) } : {})}
    >
      <RouterProvider router={router} />
    </DegenProvider>,
  );
  return router;
}

beforeEach(() => localStorage.clear());
afterEach(() => vi.clearAllMocks());

describe('bridge page', () => {
  it('opens a deep link as a deposit form with limits, ETA and the honesty note', async () => {
    renderApp(fake(), '/?from=evm-local&to=degen&asset=USDC', false);
    expect(await screen.findByText(HONESTY_TEXT)).toBeInTheDocument();
    expect((screen.getByTestId('from') as HTMLSelectElement).value).toBe('evm-local');
    expect((screen.getByTestId('to') as HTMLSelectElement).value).toBe('degen');
    expect((screen.getByTestId('asset') as HTMLSelectElement).value).toBe(usdc.key);
    const preview = screen.getByLabelText('Transfer preview');
    await waitFor(() => expect(preview).toHaveTextContent('90,000'));
    expect(preview).toHaveTextContent('2 of 3 attesters');
    expect(preview).toHaveTextContent(/about \d+ s/);
    expect(screen.getByRole('button', { name: 'Connect Local EVM wallet' })).toBeEnabled();
  });

  it('shows where a deposit lands in both spellings when an emoji address is typed', async () => {
    renderApp(fake(), '/?from=evm-local&to=degen&asset=USDC');
    const user = userEvent.setup();
    const recipient = await screen.findByTestId('recipient');
    // the connected wallet is the default recipient: its emoji spelling is shown next to it
    const dest = await screen.findByTestId('destination');
    expect(within(dest).getByTestId('destination-address')).toHaveTextContent(ME);
    expect(within(dest).getByRole('img', { name: 'Emoji address' })).toBeInTheDocument();
    const other = toBech32(new Uint8Array(20).fill(9));
    await user.clear(recipient);
    await user.click(recipient);
    await user.paste(toEmojiAddress(other));
    await waitFor(() => expect(screen.getByTestId('destination-address')).toHaveTextContent(other));
    expect(screen.getByTestId('destination')).toHaveTextContent('Emoji address resolves to');
  });

  it('cuts a linked amount to the decimals of the asset', async () => {
    renderApp(fake(), '/?from=evm-local&to=degen&asset=USDC&amount=1.12345678', false);
    const amount = (await screen.findByTestId('amount')) as HTMLInputElement;
    await waitFor(() => expect(amount.value).toBe('1.123456'));
  });

  it('shows the pause banner and blocks the CTA while paused', async () => {
    const f = fake();
    f.paused = true;
    renderApp(f, '/?from=degen&to=evm-local&asset=USDC');
    expect(await screen.findByTestId('paused')).toHaveTextContent('paused');
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Bridge paused' })).toBeDisabled(),
    );
  });

  it('withdraws: checks the address network, sends MsgBridgeOut, tracks to Released', async () => {
    const f = fake();
    const router = renderApp(f, '/?from=degen&to=evm-local&asset=USDC');
    const user = userEvent.setup();
    const amount = await screen.findByTestId('amount');
    await user.type(amount, '2.5');
    const recipient = screen.getByTestId('recipient');
    await user.type(recipient, ME);
    // the field error and the disabled CTA both say it
    expect(
      await screen.findAllByText(`This is a ${BRAND.short} address; the destination is Local EVM`),
    ).toHaveLength(2);
    expect(recipient).toHaveAttribute('aria-invalid', 'true');
    await user.clear(recipient);
    await user.type(recipient, DEST.toLowerCase());
    expect(await screen.findByText('Converted to the checksummed form')).toBeInTheDocument();
    const go = await screen.findByTestId('bridge-submit');
    await user.click(go);
    await waitFor(() => expect(f.sent).toHaveLength(1));
    expect(f.sent[0]![0]).toMatchObject({
      typeUrl: '/degen.bridge.v1.MsgBridgeOut',
      value: {
        sender: ME,
        ta: usdc.ta,
        amount: '2500000',
        destChain: 'evm-local',
        destAddress: DEST,
      },
    });
    // burn.{hash} resolves to out.7, then the steps reach Released
    await waitFor(() => expect(router.state.location.pathname).toBe('/tx/out.7'), {
      timeout: 8000,
    });
    const steps = await screen.findByRole('list', { name: 'Transfer steps' });
    await waitFor(() =>
      expect(within(steps).getByTestId('step-released')).toHaveAttribute('data-state', 'done'),
    );
    expect(within(steps).getByTestId('step-signed')).toHaveTextContent('Signed (2/2)');
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]') as Array<{
      id: string;
      done: boolean;
    }>;
    expect(saved).toEqual([expect.objectContaining({ id: 'out.7', done: true })]);
  });

  it('refuses a withdrawal over the remaining daily window', async () => {
    const f = fake();
    f.remaining = '1000000';
    renderApp(f, '/?from=degen&to=evm-local&asset=USDC');
    const user = userEvent.setup();
    await user.type(await screen.findByTestId('amount'), '5');
    await user.type(screen.getByTestId('recipient'), DEST);
    expect(
      await screen.findByRole('button', { name: "Over today's limit: 1 USDC left" }),
    ).toBeDisabled();
  });

  it('status page shows breakers, backlog and reserves', async () => {
    renderApp(fake(), '/status', false);
    expect(await screen.findByRole('heading', { name: 'Bridge status' })).toBeInTheDocument();
    await waitFor(() => expect(screen.getAllByText('Backed').length).toBeGreaterThan(0));
    expect(screen.getByText('Withdrawals waiting for signatures').nextSibling).toHaveTextContent(
      '1',
    );
  });
});
