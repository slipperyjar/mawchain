import { CHAIN, KEPLR_CHAIN_INFO } from '@degen/config';
import { suggestChainInfo } from '@degen/sdk/suggest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { AddNetwork } from '../src/sections/AddNetwork.tsx';
import { GetStarted } from '../src/sections/GetStarted.tsx';
import { Harness, fakeWallet, type FakeChain } from './harness.tsx';

const EMPTY: FakeChain = { native: '0', trades: 0, created: 0, names: [] };

function stepStates() {
  const section = document.getElementById('get-started')!;
  return within(section)
    .getAllByRole('listitem')
    .map((li) => li.className.match(/hub-step--(\w+)/)?.[1]);
}

describe('Get started', () => {
  it('reacts to the wallet: install → connect → faucet → coin → name', async () => {
    const { wallet } = fakeWallet();
    const chain: FakeChain = { ...EMPTY };
    const view = render(
      <Harness chain={chain} wallet={wallet}>
        <GetStarted />
      </Harness>,
    );
    expect(stepStates()).toEqual(['current', 'todo', 'todo', 'todo']);
    expect(screen.getByRole('link', { name: 'Get Degen Wallet' })).toBeInTheDocument();

    // a wallet appears in the browser: step 1 is done, the user is offered to connect
    (window as { keplr?: unknown }).keplr = {};
    await act(async () => {
      window.dispatchEvent(new Event('focus'));
    });
    expect(stepStates()[0]).toBe('done');

    // connected with an empty balance: the faucet is next
    await act(async () => {
      await wallet.connect('keplr');
    });
    await waitFor(() => expect(stepStates()).toEqual(['done', 'current', 'todo', 'todo']));
    expect(screen.getByRole('link', { name: 'Open faucet' })).toHaveAttribute(
      'href',
      expect.stringContaining(wallet.get().address!),
    );

    // funded and traded, no name yet
    chain.native = '5000000';
    chain.trades = 1;
    view.rerender(
      <Harness chain={chain} wallet={wallet}>
        <GetStarted />
      </Harness>,
    );
    await act(async () => {
      await wallet.disconnect();
      await wallet.connect('keplr');
    });
    await waitFor(() => expect(stepStates()).toEqual(['done', 'done', 'done', 'current']));
    expect(screen.getByText(/Balance: 5/)).toBeInTheDocument();
    delete (window as { keplr?: unknown }).keplr;
  });

  it('a connected user with everything done sees four checks', async () => {
    const { wallet } = fakeWallet();
    await wallet.connect('leap');
    render(
      <Harness
        chain={{
          native: '1',
          trades: 0,
          created: 1,
          names: [
            {
              name: 'trencher',
              owner: wallet.get().address!,
              expiresAt: Date.now() + 86_400_000,
              inGrace: false,
              primaryFor: null,
              records: {},
            },
          ],
        }}
        wallet={wallet}
      >
        <GetStarted />
      </Harness>,
    );
    await waitFor(() => expect(stepStates()).toEqual(['done', 'done', 'done', 'done']));
  });
});

describe('Add network', () => {
  it('suggests the chain from @degen/config to Keplr and reports success', async () => {
    const calls: unknown[] = [];
    const keplr = {
      experimentalSuggestChain: vi.fn(async (info: unknown) => {
        calls.push(info);
      }),
    };
    (window as { keplr?: unknown }).keplr = keplr;
    const { wallet } = fakeWallet();
    const { suggestChain } = await import('@degen/sdk/suggest');
    const suggest = vi.fn((kind: 'keplr' | 'leap') => suggestChain(kind, 'local'));
    render(
      <Harness chain={EMPTY} wallet={wallet}>
        <AddNetwork suggest={suggest} />
      </Harness>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Add network' }));
    const add = await screen.findByRole('button', { name: /to Keplr/ });
    fireEvent.click(add);
    await waitFor(() => expect(keplr.experimentalSuggestChain).toHaveBeenCalledTimes(1));
    expect(suggest).toHaveBeenCalledWith('keplr');
    const info = calls[0] as typeof KEPLR_CHAIN_INFO.local;
    expect(info).toEqual(suggestChainInfo('local'));
    expect(info.chainId).toBe(CHAIN.chainIds.local);
    expect(info.bech32Config.bech32PrefixAccAddr).toBe(
      KEPLR_CHAIN_INFO.local.bech32Config.bech32PrefixAccAddr,
    );
    expect(await screen.findByText('Network added')).toBeInTheDocument();
    delete (window as { keplr?: unknown }).keplr;
  });

  it('offers install links when no wallet is detected', async () => {
    const { wallet } = fakeWallet();
    render(
      <Harness chain={EMPTY} wallet={wallet}>
        <AddNetwork />
      </Harness>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Add network' }));
    expect(await screen.findByRole('link', { name: 'Install Keplr' })).toHaveAttribute(
      'href',
      expect.stringMatching(/^https:/),
    );
    expect(screen.getByRole('link', { name: 'Install Leap' })).toBeInTheDocument();
  });
});
