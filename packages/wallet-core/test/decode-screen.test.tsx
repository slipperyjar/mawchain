// @vitest-environment jsdom
/**
 * P08 §7 "decode screen for every message type": every type URL the SDK decodes renders as a named,
 * human-readable message in the review screen (never "Unknown message"), with its risk mapped.
 */
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { DECODED_TYPE_URLS, decodeMsg } from '@degen/sdk/decode';
import { createRegistry, msgs } from '@degen/sdk';
import fixture from './fixtures/degend-keys.json' with { type: 'json' };
import { TxReview } from '@degen/ui';
import { toReviewMessages } from '../src/ui/components.tsx';

afterEach(cleanup);

const registry = createRegistry();
const SENDER = fixture.cases.find((c) => c.name === 'alice')!.address;
const route = [{ poolId: '1', denomOut: 'udegen' }];
const SAMPLES: Record<string, Uint8Array> = {
  '/degen.amm.v1.MsgSwapExactIn': registry.encode(
    msgs.amm.swapExactIn({
      sender: SENDER,
      routes: route,
      tokenIn: { denom: 'udegen', amount: '1000000' },
      minAmountOut: '1',
    }),
  ),
  '/degen.amm.v1.MsgSwapExactOut': registry.encode(
    msgs.amm.swapExactOut({
      sender: SENDER,
      routes: route,
      tokenOut: { denom: 'udegen', amount: '1000000' },
      maxAmountIn: '2000000',
    }),
  ),
};

describe('decode screen', () => {
  it('covers every message of 01 (at least the chain modules and the standard ones)', () => {
    expect(DECODED_TYPE_URLS.length).toBeGreaterThan(40);
    for (const prefix of [
      '/degen.token.',
      '/degen.launchpad.',
      '/degen.amm.',
      '/degen.names.',
      '/degen.nftlaunch.',
      '/degen.nftmarket.',
      '/cosmos.bank.',
      '/cosmos.staking.',
    ]) {
      expect(
        DECODED_TYPE_URLS.some((t) => t.startsWith(prefix)),
        prefix,
      ).toBe(true);
    }
  });

  it.each(DECODED_TYPE_URLS.map((t) => [t]))('%s renders with a human title', (typeUrl) => {
    // Most messages decode from an empty body; swaps need their coin, so they get a minimal real one.
    const value = SAMPLES[typeUrl] ?? new Uint8Array();
    const decoded = decodeMsg({ typeUrl, value });
    expect(decoded.known).toBe(true);
    const [msg] = toReviewMessages([decoded]);
    expect(msg?.title).toBe(decoded.title);
    expect(msg?.risk).toBe({ normal: 'low', warn: 'medium', danger: 'high' }[decoded.risk]);
    render(
      <TxReview
        messages={toReviewMessages([decoded])}
        fee={{ amount: '1950', gas: '195000' }}
        memo="degen:app=wallet;v=1"
      />,
    );
    expect(screen.getAllByText(decoded.title).length).toBeGreaterThan(0);
    expect(screen.queryByText('Unknown message')).toBeNull();
    expect(screen.getByText(typeUrl)).toBeTruthy();
  });

  it('a malformed message (a swap without its coin) renders as the red warning, not a crash', () => {
    const decoded = decodeMsg({ typeUrl: '/degen.amm.v1.MsgSwapExactIn', value: new Uint8Array() });
    expect(decoded).toMatchObject({ known: false, risk: 'danger' });
    render(<TxReview messages={toReviewMessages([decoded])} />);
    expect(screen.getByText('Unknown message')).toBeTruthy();
  });

  it('an unknown type URL renders the red "Unknown message" warning', () => {
    const decoded = decodeMsg({ typeUrl: '/evil.v1.MsgDrain', value: new Uint8Array([1, 2, 3]) });
    expect(decoded.known).toBe(false);
    const [msg] = toReviewMessages([decoded]);
    expect(msg?.risk).toBe('unknown');
    render(<TxReview messages={toReviewMessages([decoded])} />);
    expect(screen.getByText('Unknown message')).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toMatch(/not recognised/);
  });
});
