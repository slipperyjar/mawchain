/**
 * Trade panel states (P11 §6): connect, loading, live quote from the curve, the on-chain
 * re-check before signing (graduated meanwhile / price moved), and the switch to the graduated
 * panel. The chain REST and the wallet are local fakes; quotes come from the real math.curve.
 */
import { DegenProvider } from '@degen/react';
import {
  DegenApi,
  DegenClient,
  DegenSocket,
  links,
  math,
  minWithSlippage,
  toBech32,
  type CurveParams,
  type Signer,
  type TxResult,
  type WebSocketCtor,
} from '@degen/sdk';
import { Toaster, formatAmount } from '@degen/ui';
import { QueryClient } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GraduatedPanel, TradeBox } from '../src/components/token/TradeBox';
import type { ChainCurve } from '../src/hooks/useChainCurve';
import { isGraduated } from '../src/pages/TokenPage';
import { useSettings } from '../src/state/settings';
import { useUi } from '../src/state/ui';
import { CREATOR, TA, curveState, stats, token } from './fixtures';

const PARAMS = {
  totalSupply: '1000000000000000',
  initialVirtualToken: '1073000000000000',
  initialRealToken: '793100000000000',
  initialVirtualQuote: '3000000000',
  tradeFeeBps: 100,
  protocolShareBps: 7000,
  creatorShareBps: 3000,
  graduationFee: '300000000',
  maxDevBuyBps: 1000,
} satisfies CurveParams;

const START = {
  vQuote: PARAMS.initialVirtualQuote,
  vToken: PARAMS.initialVirtualToken,
  rQuote: '0',
  rToken: PARAMS.initialRealToken,
};

const CHAIN: ChainCurve = {
  creator: CREATOR,
  ...START,
  complete: false,
  initialRealToken: PARAMS.initialRealToken,
  creatorFeesAccrued: '0',
  graduatedPoolId: null,
};

const ME = toBech32(Uint8Array.from({ length: 20 }, (_, i) => 200 - i));
const QUOTE_BALANCE = '20000000000'; // 20,000 DEGEN: enough to finish the curve

/** What `getCurve` returns right before signing; tests move it to simulate other traders. */
let chainCurve: Record<string, unknown>;

const chainFetch: typeof fetch = async (input) => {
  const url = new URL(String(input));
  if (url.pathname === '/degen/launchpad/v1/params') {
    return Response.json({
      params: {
        ...PARAMS,
        graduationFee: { denom: 'udegen', amount: PARAMS.graduationFee },
        createFee: { denom: 'udegen', amount: '10000000' },
        requiredTaSuffix: 'dgn',
      },
    });
  }
  if (url.pathname === `/degen/launchpad/v1/curves/${TA}`) {
    return Response.json({ curve: chainCurve, progressBps: 0 });
  }
  if (url.pathname.endsWith('/by_denom')) {
    const denom = url.searchParams.get('denom');
    return Response.json({
      balance: { denom, amount: denom === 'udegen' ? QUOTE_BALANCE : '0' },
    });
  }
  return Response.json({ code: 5, message: 'not found' }, { status: 404 });
};

/** A socket that never opens: the panel must work from REST alone. */
class SilentSocket {
  readonly readyState = 0;
  onopen = null;
  onclose = null;
  onerror = null;
  onmessage = null;
  send() {}
  close() {}
}

function fakeSigner() {
  const signAndBroadcast = vi.fn(async (): Promise<TxResult> => ({
    txHash: 'C0FFEE'.padEnd(64, '0'),
    height: 1234,
    code: 0,
    rawLog: '',
    gasWanted: 200_000,
    gasUsed: 150_000,
    sequence: '1',
  }));
  const signer: Signer = {
    kind: 'local',
    getAccount: async () => ({ address: ME, pubKey: 'A'.repeat(44), name: null }),
    signAndBroadcast,
    signArbitrary: async () => ({ signatureBase64: '', pubKey: '' }),
    disconnect: async () => undefined,
    on: () => () => undefined,
  };
  return { signer, signAndBroadcast };
}

function Wrapper({ children, signer }: { children: ReactNode; signer?: Signer }) {
  const client = new DegenClient({ network: 'local', fetch: chainFetch });
  const ws = new DegenSocket({
    network: 'local',
    WebSocket: SilentSocket as unknown as WebSocketCtor,
  });
  const api = new DegenApi({ network: 'local', fetch: chainFetch });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return (
    <DegenProvider
      network="local"
      appId="pump"
      client={client}
      ws={ws}
      api={api}
      queryClient={queryClient}
      signer={signer}
    >
      {children}
      <Toaster />
    </DegenProvider>
  );
}

function renderPanel(opts: { signer?: Signer; chain?: ChainCurve | null } = {}) {
  const t = token({ stats: stats({ curve: curveState(START) }) });
  return render(
    <Wrapper signer={opts.signer}>
      <TradeBox token={t} chain={opts.chain === undefined ? CHAIN : opts.chain} />
    </Wrapper>,
  );
}

/** Connected panel with params loaded, `amount` typed and the quote ready. */
async function readyToBuy(
  user: ReturnType<typeof userEvent.setup>,
  signer: Signer,
  amount: string,
) {
  renderPanel({ signer });
  expect(await screen.findByRole('button', { name: 'Enter amount' })).toBeDisabled();
  await user.type(screen.getByLabelText('You pay'), amount);
}

beforeEach(() => {
  chainCurve = {
    ta: TA,
    creator: CREATOR,
    ...START,
    complete: false,
    initialRealToken: PARAMS.initialRealToken,
  };
  useSettings.setState({ slippageBps: 200 });
  useUi.setState({ connectOpen: false });
});
afterEach(() => vi.restoreAllMocks());

describe('TradeBox states', () => {
  it('asks to connect without a wallet', async () => {
    const user = userEvent.setup();
    renderPanel();
    await user.click(screen.getByRole('button', { name: 'Connect wallet' }));
    expect(useUi.getState().connectOpen).toBe(true);
  });

  it('waits for the chain curve before taking amounts', async () => {
    const { signer } = fakeSigner();
    renderPanel({ signer, chain: null });
    expect(await screen.findByRole('button', { name: 'Loading curve…' })).toBeDisabled();
  });

  it('quotes from the curve, re-checks the chain and buys with the slippage floor', async () => {
    const user = userEvent.setup();
    const { signer, signAndBroadcast } = fakeSigner();
    await readyToBuy(user, signer, '10');
    const q = math.curve.quoteBuy(START, '10000000', PARAMS);
    const minOut = minWithSlippage(q.tokensOut, 200);
    expect(
      await screen.findByText(`${formatAmount(q.tokensOut, 6)} TRENCH`, { exact: false }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(`${formatAmount(minOut, 6)} TRENCH`, { exact: false }),
    ).toBeInTheDocument();

    await user.click(await screen.findByRole('button', { name: 'Buy TRENCH' }));
    await waitFor(() => expect(signAndBroadcast).toHaveBeenCalledTimes(1));
    const [msgs, opts] = signAndBroadcast.mock.calls[0] as unknown as [
      Array<{ typeUrl: string; value: Record<string, unknown> }>,
      Record<string, unknown>,
    ];
    expect(msgs).toHaveLength(1);
    expect(msgs[0]!.typeUrl).toBe('/degen.launchpad.v1.MsgBuy');
    expect(msgs[0]!.value).toMatchObject({
      buyer: ME,
      ta: TA,
      quoteIn: '10000000',
      minTokensOut: minOut,
    });
    expect(opts.gasHint).toBeUndefined();
    expect(await screen.findByText('Confirmed in block 1,234')).toBeInTheDocument();
  });

  it('marks the buy that finishes the curve for graduation gas', async () => {
    const user = userEvent.setup();
    const { signer, signAndBroadcast } = fakeSigner();
    await readyToBuy(user, signer, '9000');
    const q = math.curve.quoteBuy(START, '9000000000', PARAMS);
    expect(q.completes).toBe(true);
    expect(await screen.findByRole('button', { name: 'Confirm price impact' })).toBeDisabled();
    await user.click(screen.getByRole('checkbox', { name: 'I accept the price impact' }));
    await user.click(screen.getByRole('button', { name: 'Buy TRENCH' }));
    await waitFor(() => expect(signAndBroadcast).toHaveBeenCalledTimes(1));
    const [msgs, opts] = signAndBroadcast.mock.calls[0] as unknown as [
      Array<{ value: Record<string, unknown> }>,
      Record<string, unknown>,
    ];
    expect(msgs[0]!.value.minTokensOut).toBe(minWithSlippage(q.tokensOut, 200));
    expect(opts.gasHint).toBe('graduation');
  });

  it('refuses to sign when the curve graduated after the quote', async () => {
    const user = userEvent.setup();
    const { signer, signAndBroadcast } = fakeSigner();
    await readyToBuy(user, signer, '10');
    const buy = await screen.findByRole('button', { name: 'Buy TRENCH' });
    chainCurve = { ...chainCurve, complete: true };
    await user.click(buy);
    expect(await screen.findByText('Failed: Coin graduated')).toBeInTheDocument();
    expect(signAndBroadcast).not.toHaveBeenCalled();
  });

  it('refuses to sign when other buys moved the price past the minimum', async () => {
    const user = userEvent.setup();
    const { signer, signAndBroadcast } = fakeSigner();
    await readyToBuy(user, signer, '10');
    const buy = await screen.findByRole('button', { name: 'Buy TRENCH' });
    const moved = math.curve.quoteBuy(START, '500000000', PARAMS).state;
    chainCurve = { ...chainCurve, ...moved };
    await user.click(buy);
    expect(await screen.findByText('Failed: Price moved')).toBeInTheDocument();
    expect(signAndBroadcast).not.toHaveBeenCalled();
  });

  it('switches to selling the coin', async () => {
    const user = userEvent.setup();
    const { signer } = fakeSigner();
    renderPanel({ signer });
    await user.click(await screen.findByRole('tab', { name: 'Sell' }));
    expect(screen.getByLabelText('You sell')).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Enter amount' })).toBeDisabled();
  });
});

describe('graduation switch', () => {
  it('flips on the live curve before the indexer updates the status', () => {
    expect(isGraduated(token())).toBe(false);
    expect(isGraduated(token({ stats: stats({ curve: curveState({ complete: true }) }) }))).toBe(
      true,
    );
    expect(isGraduated(token({ status: 'graduated' }))).toBe(true);
    expect(isGraduated(token({ status: 'amm', stats: stats({ curve: null }) }))).toBe(true);
  });

  it('turns the panel into Swap, Terminal and pool links', () => {
    render(<GraduatedPanel ta={TA} poolId={7} justGraduated />);
    expect(screen.getByRole('link', { name: 'Trade on Swap' })).toHaveAttribute(
      'href',
      links().token(TA).swap,
    );
    expect(screen.getByRole('link', { name: 'Open in Terminal' })).toHaveAttribute(
      'href',
      links().trade.token(TA),
    );
    expect(screen.getByRole('link', { name: 'Pool #7' })).toHaveAttribute(
      'href',
      links().swap.pool(7),
    );
    expect(document.body.textContent?.match(/Graduated/g)).toHaveLength(2);
  });

  it('shows no pool link before the pool id is known', () => {
    render(<GraduatedPanel ta={TA} poolId={null} justGraduated={false} />);
    expect(screen.queryByRole('link', { name: /Pool #/ })).toBeNull();
    expect(document.body.textContent?.match(/Graduated/g)).toHaveLength(1);
  });
});
