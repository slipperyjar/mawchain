/**
 * Scan pages end to end over an in-memory indexer API and chain REST (`fake-net.ts`): the real
 * router, SDK clients and React Query, with fixture blocks and raw txs from the P06 localnet run.
 */
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryHistory } from '@tanstack/react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { formatHeight, formatPct } from '@degen/ui';
import { toBech32, toEmojiAddress } from '@degen/sdk';
import { BRAND } from '@degen/config';
import { ScanApp } from '../src/App';
import { COLLECTION, FUNDER, WALLET, createFakeNet, fakeClients, type FakeNet } from './fake-net';
import { media } from './setup';

function renderAt(path: string, net: FakeNet = createFakeNet()) {
  const history = createMemoryHistory({ initialEntries: [path] });
  const utils = render(<ScanApp history={history} clients={fakeClients(net)} />);
  return { ...utils, history, net };
}

const HOME_TITLE = `${BRAND.short} Scan`;
const short = (a: string) => `${a.slice(0, a.indexOf('1') + 5)}…${a.slice(-4)}`;

beforeEach(() => {
  media.mobile = false;
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('home', () => {
  it('shows network stats, latest blocks and latest txs', async () => {
    const { net } = renderAt('/');
    expect(await screen.findByRole('heading', { name: HOME_TITLE })).toBeInTheDocument();
    const stats = await screen.findByRole('region', { name: 'Network status' });
    // the height rolls; its screen-reader copy carries the plain value
    expect(await within(stats).findByText(formatHeight(net.latestHeight))).toBeInTheDocument();
    expect(stats).toHaveTextContent(formatPct('61.25'));
    const blocks = await screen.findByRole('grid', { name: 'Latest blocks' });
    await waitFor(() => expect(within(blocks).getAllByRole('row').length).toBeGreaterThan(5));
    const txs = await screen.findByRole('grid', { name: 'Latest transactions' });
    await waitFor(() => expect(within(txs).getAllByRole('row').length).toBeGreaterThan(5));
  });

  it('carries the testnet honesty strip and footer', async () => {
    renderAt('/');
    await screen.findByRole('heading', { name: HOME_TITLE });
    expect(document.body).toHaveTextContent(/Tokens have no value/i);
    expect(document.body).toHaveTextContent(/Testnet\. Not financial advice\./);
  });

  it('switches tables to cards on mobile', async () => {
    media.mobile = true;
    renderAt('/');
    await screen.findByRole('heading', { name: HOME_TITLE });
    await waitFor(() => expect(screen.getAllByTestId('cards').length).toBeGreaterThanOrEqual(2));
    expect(screen.queryByRole('grid', { name: 'Latest blocks' })).not.toBeInTheDocument();
  });
});

describe('search', () => {
  it('opens a tx page from a pasted hash, with every message decoded from raw bytes', async () => {
    const net = createFakeNet();
    const tx = net.txs.find((t) => t.view.memo === 'degen:app=pump;v=1');
    if (!tx) throw new Error('fixture has no pump tx');
    const { history } = renderAt('/', net);
    const user = userEvent.setup();
    const box = await screen.findByRole('textbox', { name: /Search by tx hash/ });
    await user.type(box, `0x${tx.view.hash.toLowerCase()}`);
    const form = box.closest('form');
    if (!form) throw new Error('search box outside a form');
    await user.click(within(form).getByRole('button', { name: 'Search' }));
    await waitFor(() => expect(history.location.pathname).toBe(`/tx/${tx.view.hash}`));
    const cards = await screen.findAllByTestId('decoded-msg');
    expect(cards).toHaveLength(tx.view.messages.length);
    expect(cards[0]).toHaveAttribute('data-type-url', tx.view.messages[0]?.typeUrl);
    expect(screen.getByText('APP PUMP')).toBeInTheDocument();
    expect(net.calls).toContain(`/cosmos/base/tendermint/v1beta1/blocks/${tx.height}`);
  });

  it('shows what a pasted emoji address resolves to and opens that address', async () => {
    const { history } = renderAt('/');
    const user = userEvent.setup();
    const box = await screen.findByRole('textbox', { name: /Search by tx hash/ });
    await user.click(box);
    await user.paste(toEmojiAddress(WALLET));
    expect(await screen.findByTestId('emoji-resolved')).toHaveTextContent(WALLET);
    await user.keyboard('{Enter}');
    await waitFor(() => expect(history.location.pathname).toBe(`/address/${WALLET}`));
  });

  it('flags an emoji address with a typo before searching', async () => {
    renderAt('/');
    const user = userEvent.setup();
    const box = await screen.findByRole('textbox', { name: /Search by tx hash/ });
    const emoji = [...toEmojiAddress(WALLET)];
    const swapped = emoji.findIndex((e, i) => i > 0 && e !== emoji[0]);
    const typo = [...emoji];
    [typo[0], typo[swapped]] = [emoji[swapped] ?? '', emoji[0] ?? ''];
    await user.click(box);
    await user.paste(typo.join(''));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      /typo or belongs to another network/,
    );
  });

  it('opens a block page from a height', async () => {
    const { history, net } = renderAt('/search');
    const user = userEvent.setup();
    const height = net.txs[0]?.height ?? 1;
    const box = await screen.findByRole('textbox', { name: /Search by tx hash/ });
    await user.type(box, `#${height}{Enter}`);
    await waitFor(() => expect(history.location.pathname).toBe(`/block/${height}`));
    expect(await screen.findByRole('grid', { name: 'Block transactions' })).toBeInTheDocument();
  });

  it('sends free text to the results page', async () => {
    const { history } = renderAt('/');
    const user = userEvent.setup();
    const box = await screen.findByRole('textbox', { name: /Search by tx hash/ });
    await user.type(box, 'TRNCH{Enter}');
    await waitFor(() => expect(history.location.pathname).toBe('/search'));
    const results = await screen.findByRole('list', { name: 'Search results' });
    expect(within(results).getByText('TRNCH')).toBeInTheDocument();
  });
});

describe('tx page', () => {
  it('explains a failed tx in plain words', async () => {
    const base = createFakeNet();
    const hash = base.txs[1]?.view.hash ?? '';
    const net = createFakeNet({ failed: { [hash]: { codespace: 'sdk', code: 5 } } });
    renderAt(`/tx/${hash}`, net);
    expect((await screen.findAllByText('Not enough DEGEN')).length).toBeGreaterThan(0);
    expect(screen.getByText('sdk · code 5')).toBeInTheDocument();
  });

  it('rejects a malformed hash without a request', async () => {
    const { net } = renderAt('/tx/nothex');
    expect(await screen.findByText(/64 hex characters/)).toBeInTheDocument();
    expect(net.calls.some((c) => c.startsWith('/v1/txs/'))).toBe(false);
  });
});

describe('address page', () => {
  it('shows who funded the wallet and exports activity as CSV', async () => {
    const created: Blob[] = [];
    vi.spyOn(URL, 'createObjectURL').mockImplementation((b) => {
      created.push(b as Blob);
      return 'blob:scan-test';
    });
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => undefined);

    renderAt(`/address/${WALLET}`, createFakeNet({ activityRows: 5 }));
    const funded = await screen.findByTestId('funded-by');
    expect(funded).toHaveTextContent(short(FUNDER));

    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Export CSV' }));
    expect(await screen.findByText('Exported 5 rows.')).toBeInTheDocument();
    expect(click).toHaveBeenCalledTimes(1);
    const csv = await created[0]?.text();
    const lines = csv?.split('\r\n') ?? [];
    expect(lines[0]).toBe(
      'time_utc,height,tx_hash,kind,summary,amounts_in,amounts_out,counterparty,app,success',
    );
    expect(lines).toHaveLength(7);
    expect(csv).toContain(`"'=HYPERLINK(""x"") buy"`);
    expect(csv).toContain('"1000000 udegen"');
  });

  it('shows the emoji address with its own copy button', async () => {
    renderAt(`/address/${WALLET}`);
    const box = await screen.findByTestId('emoji-address');
    expect(within(box).getByRole('img', { name: 'Emoji address' })).toHaveTextContent(
      toEmojiAddress(WALLET),
    );
    expect(within(box).getByRole('button', { name: 'Copy emoji address' })).toBeInTheDocument();
  });

  it('keeps the activity filter in the URL', async () => {
    const { history } = renderAt(`/address/${WALLET}?kind=receive`);
    await screen.findByTestId('funded-by');
    await waitFor(() => expect(history.location.search).toContain('kind=receive'));
    const table = await screen.findByRole('grid', { name: 'Activity' });
    await waitFor(() => expect(within(table).getAllByText('Activity 1').length).toBeGreaterThan(0));
    expect(within(table).queryByText(/HYPERLINK/)).not.toBeInTheDocument();
  });
});

describe('token page', () => {
  it('redirects a collection address to the collection page', async () => {
    const { history } = renderAt(`/token/${COLLECTION}`);
    await waitFor(() => expect(history.location.pathname).toBe(`/collection/${COLLECTION}`));
    expect(await screen.findByText('Trench Rats')).toBeInTheDocument();
  });

  it('says so when nothing lives at a 32-byte address', async () => {
    renderAt(`/token/${toBech32(new Uint8Array(32).fill(6))}`);
    expect(
      await screen.findByText('No token or collection with this address here.'),
    ).toBeInTheDocument();
  });

  it('rejects a value that is not a token address without a request', async () => {
    const broken = COLLECTION.replace(/.$/, (c) => (c === 'q' ? 'p' : 'q'));
    const { net } = renderAt(`/token/${broken}`);
    expect(await screen.findByText('No token address here.')).toBeInTheDocument();
    expect(net.calls.filter((c) => c !== '/v1/status')).toEqual([]);
  });
});

describe('navigation', () => {
  it('turns in-app links into router navigation', async () => {
    const { history } = renderAt('/');
    await screen.findByRole('heading', { name: HOME_TITLE });
    const link = await screen.findByRole('link', { name: 'All blocks' });
    await act(async () => {
      link.click();
    });
    await waitFor(() => expect(history.location.pathname).toBe('/blocks'));
    expect(await screen.findByRole('grid', { name: 'Blocks' })).toBeInTheDocument();
  });
});
