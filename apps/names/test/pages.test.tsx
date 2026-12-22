/**
 * Names pages over an in-memory chain REST: the real router, shell, SDK client and React Query.
 * Covers the MAW layout pieces with behaviour: the search hero, the price tiers and the emoji
 * address of the account a name resolves to.
 */
import { fireEvent, render, screen, within } from '@testing-library/react';
import { RouterProvider, createMemoryHistory } from '@tanstack/react-router';
import { DegenProvider } from '@degen/react';
import { DegenApi, DegenClient, DegenSocket, toEmojiAddress } from '@degen/sdk';
import { TLD } from '@degen/sdk/core';
import { describe, expect, it } from 'vitest';
import { makeRouter } from '../src/router';

const OWNER = 'maw1cf05sarpwyn766wwtjljrn7sv2zuy2heq4qss9';
const DAY = 86_400_000;

function record(name: string, status: 'NAME_STATUS_ACTIVE' | 'NAME_STATUS_GRACE') {
  return {
    record: {
      name,
      owner: OWNER,
      expires_at: new Date(
        Date.now() + (status === 'NAME_STATUS_ACTIVE' ? 200 : -5) * DAY,
      ).toISOString(),
      records: { avatar: '', x: 'https://x.com/sarge', telegram: '', website: '', text: '' },
      primary_for: OWNER,
    },
    status,
    address: status === 'NAME_STATUS_ACTIVE' ? OWNER : '',
    avatar_verified: false,
  };
}

const NAMES: Record<string, ReturnType<typeof record>> = {
  sarge: record('sarge', 'NAME_STATUS_ACTIVE'),
  oldtimer: record('oldtimer', 'NAME_STATUS_GRACE'),
};

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

const fakeFetch = async (input: RequestInfo | URL): Promise<Response> => {
  const path = new URL(typeof input === 'string' ? input : input.toString()).pathname;
  let m: RegExpMatchArray | null;
  if (path === '/degen/names/v1/params')
    return json(200, {
      params: {
        price_len3: '500000000',
        price_len4: '100000000',
        price_len5_plus: '20000000',
        max_years: 10,
        grace_period: '2592000s',
      },
    });
  if ((m = path.match(/^\/degen\/names\/v1\/names\/([^/]+)$/))) {
    const r = NAMES[m[1] ?? ''];
    return r ? json(200, r) : json(404, { code: 5, message: 'not found' });
  }
  if ((m = path.match(/^\/degen\/names\/v1\/reverse\/([^/]+)$/)))
    return m[1] === OWNER ? json(200, { name: 'sarge' }) : json(404, { code: 5, message: 'nf' });
  if ((m = path.match(/^\/degen\/names\/v1\/price\/([^/]+)\/(\d+)$/))) {
    const per = 20_000_000 * Number(m[2]);
    return json(200, {
      price: { denom: 'udegen', amount: String(per) },
      price_per_year: { denom: 'udegen', amount: '20000000' },
      available: !NAMES[m[1] ?? ''],
    });
  }
  return json(404, { code: 5, message: `not found ${path}` });
};

/** A socket that never connects: the pages read the chain over REST only. */
class SilentSocket {
  readyState = 0;
  onopen = null;
  onclose = null;
  onerror = null;
  onmessage = null;
  send() {}
  close() {}
}

function renderAt(path: string) {
  const router = makeRouter(createMemoryHistory({ initialEntries: [path] }));
  return render(
    <DegenProvider
      appId="names"
      client={new DegenClient({ network: 'local', fetch: fakeFetch })}
      api={new DegenApi({ network: 'local', fetch: fakeFetch, retries: 0 })}
      ws={new DegenSocket({ network: 'local', WebSocket: SilentSocket })}
    >
      <RouterProvider router={router} />
    </DegenProvider>,
  );
}

describe('search page', () => {
  it('opens on the claim hero and shows the price tiers', async () => {
    renderAt('/');
    expect(
      await screen.findByRole('heading', { level: 1, name: `Claim your ${TLD}` }),
    ).toBeVisible();
    const tiers = await screen.findByRole('heading', { name: 'Price per year' });
    const section = tiers.closest('section');
    expect(section).not.toBeNull();
    expect(within(section as HTMLElement).getByText('3 characters')).toBeInTheDocument();
    expect(within(section as HTMLElement).getByText('5+ characters')).toBeInTheDocument();
  });

  it('says a free name is available and a held one is taken', async () => {
    renderAt('/');
    const field = await screen.findByRole('textbox', { name: 'Name' });
    fireEvent.change(field, { target: { value: 'anon' } });
    expect(await screen.findByText('Available')).toBeInTheDocument();
    fireEvent.change(field, { target: { value: 'sarge' } });
    expect(await screen.findByText('Taken', { exact: true })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: `View sarge${TLD}` })).toBeInTheDocument();
  });
});

describe('name page', () => {
  it('shows the emoji address of the account the name resolves to', async () => {
    renderAt('/sarge');
    expect(await screen.findByRole('heading', { level: 1, name: `sarge${TLD}` })).toBeVisible();
    expect(screen.getByText(OWNER)).toBeInTheDocument();
    const emoji = screen.getByTestId('resolves-emoji');
    expect(within(emoji).getByRole('img', { name: 'Emoji address' })).toHaveAttribute(
      'title',
      toEmojiAddress(OWNER),
    );
  });

  it('resolves to nothing while the name is in grace', async () => {
    renderAt('/oldtimer');
    expect(await screen.findByRole('heading', { level: 1, name: `oldtimer${TLD}` })).toBeVisible();
    expect(screen.getByText('Nothing while in grace')).toBeInTheDocument();
    expect(screen.queryByTestId('resolves-emoji')).not.toBeInTheDocument();
  });
});
