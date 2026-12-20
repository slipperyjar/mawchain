// @vitest-environment jsdom
/**
 * Emoji addresses in the wallet screens (02 §8.1): both spellings of the user's address, the emoji
 * next to every account address in a tx review, plain-words address errors, and the onboarding
 * phrase that stays hidden until the user reveals it.
 */
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { createRegistry, fromEmojiAddress, msgs, parseRecipient, toEmojiAddress } from '@degen/sdk';
import { decodeMsg } from '@degen/sdk/decode';
import { TxReview } from '@degen/ui';
import fixture from './fixtures/degend-keys.json' with { type: 'json' };
import type { WalletBackend, WalletView } from '../src/backend.ts';
import { AddressSpellings, emojiOf, leadingAddress } from '../src/ui/address.tsx';
import { simulateTitle, toReviewMessages } from '../src/ui/components.tsx';
import { WalletUiProvider, type WalletPlatform } from '../src/ui/context.tsx';
import { Onboarding } from '../src/ui/screens/onboarding.tsx';
import { recipientErrorText } from '../src/ui/screens/send.tsx';

afterEach(cleanup);

const ALICE = fixture.cases.find((c) => c.name === 'alice')!.address;
const BOB = fixture.cases.find((c) => c.name === 'bob')!.address;

async function addressError(input: string): Promise<unknown> {
  try {
    await parseRecipient(input);
  } catch (e) {
    return e;
  }
  throw new Error(`"${input}" parsed`);
}

describe('emojiOf', () => {
  it('spells an account address in 22 emoji that turn back into it', () => {
    const emoji = emojiOf(ALICE);
    expect(emoji).not.toBeNull();
    expect([...(emoji as string)]).toHaveLength(22);
    expect(fromEmojiAddress(emoji as string)).toBe(ALICE);
  });

  it('has no emoji form for anything but an account address', () => {
    expect(emojiOf(null)).toBeNull();
    expect(emojiOf('')).toBeNull();
    expect(emojiOf('not an address')).toBeNull();
    expect(emojiOf(ALICE.replace(/^maw/, 'mawvaloper'))).toBeNull();
  });

  it('reads the address out of a decoded field that carries a name', () => {
    expect(leadingAddress(`${ALICE} (anon.degen)`)).toBe(ALICE);
    expect(leadingAddress(`  ${ALICE}`)).toBe(ALICE);
  });
});

describe('recipientErrorText', () => {
  it('turns every address error into plain words', async () => {
    const emoji = toEmojiAddress(ALICE);
    const list = [...emoji];
    const swapped = [...list.slice(0, -1), list[0]].join('');
    expect(recipientErrorText(await addressError(swapped))).toMatch(/typo or belongs/);
    expect(recipientErrorText(await addressError(list.slice(0, 20).join('')))).toMatch(
      /has 22 emoji/,
    );
    expect(
      recipientErrorText(await addressError(`${list.slice(0, 21).join('')}\u{1F600}`)),
    ).toMatch(/not used in emoji addresses/);
    expect(recipientErrorText(await addressError(`${ALICE.slice(0, -1)}q`))).toMatch(
      /typo or is incomplete/,
    );
  });
});

describe('simulateTitle', () => {
  it('does not repeat the prefix', () => {
    expect(simulateTitle('Simulation failed')).toBe('Simulation failed');
    expect(simulateTitle('Out of gas')).toBe('Simulation failed: Out of gas');
  });
});

describe('tx review', () => {
  it('shows the emoji spelling under both addresses of a send', () => {
    const registry = createRegistry();
    const decoded = decodeMsg({
      typeUrl: '/cosmos.bank.v1beta1.MsgSend',
      value: registry.encode(
        msgs.bank.send({ from: ALICE, to: BOB, amount: [{ denom: 'udegen', amount: '1000000' }] }),
      ),
    });
    render(<TxReview messages={toReviewMessages([decoded])} fee={null} memo="" />);
    const emoji = screen.getAllByRole('img', { name: 'Emoji address' }).map((e) => e.title);
    expect(emoji).toEqual(expect.arrayContaining([toEmojiAddress(ALICE), toEmojiAddress(BOB)]));
  });
});

describe('<AddressSpellings/>', () => {
  it('shows maw1 and the 22-emoji grid, each with its own copy button', () => {
    render(<AddressSpellings address={ALICE} />);
    expect(screen.getByTestId('account-address').textContent).toBe(ALICE);
    const grid = within(screen.getByTestId('account-emoji')).getByRole('img', {
      name: 'Emoji address',
    });
    expect(grid.querySelectorAll('.dg-emoji-addr__tile')).toHaveLength(22);
    expect(grid.getAttribute('title')).toBe(toEmojiAddress(ALICE));
    expect(screen.getByTestId('copy-address').textContent).toBe('Copy');
    expect(screen.getByTestId('copy-emoji').textContent).toBe('Copy emoji');
  });
});

describe('onboarding', () => {
  const platform: WalletPlatform = {
    variant: 'popup',
    browserWallet: false,
    canScanQr: false,
    openUrl: () => undefined,
  };
  const value = {
    backend: {} as WalletBackend,
    view: { status: 'empty' } as WalletView,
    platform,
  };

  it('keeps the new phrase hidden and the next step closed until the user reveals it', () => {
    render(
      <WalletUiProvider value={value}>
        <Onboarding onCreated={() => undefined} />
      </WalletUiProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Create a new wallet' }));
    const next = screen.getByRole('button', { name: 'I wrote it down' }) as HTMLButtonElement;
    expect(next.disabled).toBe(true);
    const box = () => screen.getByTestId('new-phrase').parentElement as HTMLElement;
    expect(box().getAttribute('aria-hidden')).toBe('true');
    expect(screen.queryByRole('button', { name: 'Copy phrase' })).toBeNull();

    fireEvent.click(screen.getByTestId('reveal-phrase'));
    expect(next.disabled).toBe(false);
    expect(box().hasAttribute('aria-hidden')).toBe(false);
    expect(screen.getByTestId('new-phrase').querySelectorAll('li')).toHaveLength(12);
    expect(screen.getByRole('button', { name: 'Copy phrase' })).toBeTruthy();
  });
});
