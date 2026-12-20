import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { links, toEmojiAddress } from '@degen/sdk';
import { FaucetApp } from '../src/App';
import { ME, OTHER, TX_HASH, baseStatus, createFake, fakeClients, testSigner } from './fake';

function renderFaucet(
  fake: ReturnType<typeof createFake>,
  opts: { signer?: boolean; search?: string } = {},
) {
  const clients = fakeClients(fake.fetch, opts.signer ? testSigner() : undefined);
  return render(<FaucetApp clients={clients} search={opts.search ?? ''} />);
}

const step = (n: number) => screen.getByTestId(`step-${n}`);
const stateOf = (n: number) => step(n).getAttribute('data-state');

afterEach(() => {
  delete window.turnstile;
  vi.restoreAllMocks();
});

describe('faucet page', () => {
  it('starts at the wallet step, with the status strip and the honesty line', async () => {
    renderFaucet(createFake());
    expect(await screen.findByRole('heading', { name: 'Get test DEGEN' })).toBeInTheDocument();
    expect(screen.getAllByText(/Test DEGEN has no value/).length).toBeGreaterThan(0);
    const strip = await screen.findByLabelText('Faucet status');
    await waitFor(() => expect(strip).toHaveTextContent('900,000'));
    expect(stateOf(1)).toBe('now');
    expect(stateOf(2)).toBe('locked');
    expect(stateOf(4)).toBe('locked');
    expect(within(step(1)).getByRole('button', { name: 'Connect wallet' })).toBeInTheDocument();
  });

  it('signs in with the connected wallet, then asks to link X', async () => {
    const fake = createFake();
    renderFaucet(fake, { signer: true });
    const user = userEvent.setup();
    await waitFor(() => expect(stateOf(2)).toBe('now'));
    await user.click(within(step(2)).getByRole('button', { name: 'Sign in' }));
    await waitFor(() => expect(stateOf(2)).toBe('done'));
    expect(fake.state.calls).toContain('POST /v1/auth/verify');
    await waitFor(() => expect(stateOf(3)).toBe('now'));
    expect(within(step(3)).getByRole('button', { name: 'Link X' })).toBeEnabled();
    expect(within(step(3)).getByText(/at least 30 days old/)).toBeInTheDocument();
  });

  it('claims with the captcha token and follows the claim to confirmed', async () => {
    const turnstile = {
      render: vi.fn((_el: HTMLElement, opts: Record<string, unknown>) => {
        (opts['callback'] as (t: string) => void)('tok-1');
        return 'w1';
      }),
      reset: vi.fn(),
      remove: vi.fn(),
    };
    window.turnstile = turnstile;
    const fake = createFake({
      session: { address: ME, name: null, x: { handle: 'mock_x' }, expiresAt: Date.now() + 1e9 },
      status: baseStatus({ mockX: true, turnstileSiteKey: 'site-key' }),
      x: { handle: 'mock_aaaaaa', createdAt: 0, ageOk: true },
    });
    renderFaucet(fake, { signer: true });
    const user = userEvent.setup();
    await waitFor(() => expect(stateOf(4)).toBe('now'));
    expect(within(step(3)).getByText(/simulated on localnet/)).toBeInTheDocument();
    expect(within(step(4)).getByText('BONUS')).toBeInTheDocument();
    const button = within(step(4)).getByRole('button', { name: /^Claim/ });
    await waitFor(() => expect(button).toBeEnabled());
    await user.click(button);
    expect(await screen.findByTestId('claim-success', {}, { timeout: 8_000 })).toBeInTheDocument();
    expect(fake.state.claims).toEqual([{ address: ME, turnstileToken: 'tok-1' }]);
    // the widget leaves with the claim form once the claim is through
    expect(turnstile.remove).toHaveBeenCalledWith('w1');
    const progress = screen.getByRole('list', { name: 'Claim progress' });
    expect(within(progress).getAllByText(/queued|sent|confirmed/)).toHaveLength(3);
    expect(progress.querySelectorAll('[data-reached="true"]')).toHaveLength(3);
    expect(screen.getByRole('link', { name: /View the transaction on Scan/ })).toHaveAttribute(
      'href',
      links().tx(TX_HASH),
    );
    const l = links();
    expect(screen.getByRole('link', { name: 'Next: Deploy a coin' })).toHaveAttribute(
      'href',
      l.pump.create(),
    );
    expect(screen.getByRole('link', { name: 'Swap' })).toHaveAttribute('href', l.swap.home());
    expect(screen.getByRole('link', { name: 'Explore' })).toHaveAttribute(
      'href',
      l.screener.home(),
    );
    expect(stateOf(4)).toBe('done');
  }, 15_000);

  it('shows the cooldown with a live timer and keeps the claim off', async () => {
    const fake = createFake({
      session: { address: ME, name: null, x: null, expiresAt: Date.now() + 1e9 },
      status: baseStatus({ requireX: false }),
      reasons: ['COOLDOWN'],
      nextClaimAt: Date.now() + 2 * 3_600_000,
    });
    renderFaucet(fake, { signer: true });
    const timer = await screen.findByTestId('countdown');
    expect(timer.textContent).toMatch(/^[12]h \d\dm$/);
    expect(within(step(3)).getByText('Not required on this network.')).toBeInTheDocument();
    expect(within(step(4)).getByRole('button', { name: /^Claim/ })).toBeDisabled();
  });

  it('says the faucet is dry and locks the claim', async () => {
    const fake = createFake({
      session: { address: ME, name: null, x: null, expiresAt: Date.now() + 1e9 },
      status: baseStatus({ enabled: false, dry: true, requireX: false }),
    });
    renderFaucet(fake, { signer: true });
    expect(await screen.findByText('Faucet is dry — try later.')).toBeInTheDocument();
    await waitFor(() => expect(stateOf(3)).toBe('done'));
    expect(stateOf(4)).toBe('locked');
  });

  it('blocks an X account that is too new', async () => {
    const fake = createFake({
      session: { address: ME, name: null, x: { handle: 'fresh' }, expiresAt: Date.now() + 1e9 },
      x: { handle: 'fresh', createdAt: Date.now() - 86_400_000, ageOk: false },
    });
    renderFaucet(fake, { signer: true });
    await waitFor(() => expect(stateOf(3)).toBe('blocked'));
    expect(
      within(step(3)).getByText(/X account too new: it must be at least 30 days old/),
    ).toBeInTheDocument();
    expect(stateOf(4)).toBe('locked');
  });

  it('funds a pasted address but still asks for its wallet to sign in', async () => {
    renderFaucet(createFake(), { search: `?address=${OTHER}` });
    const input = await screen.findByRole('textbox', { name: 'Address to fund' });
    expect(input).toHaveValue(OTHER);
    await waitFor(() => expect(stateOf(1)).toBe('done'));
    expect(
      within(step(2)).getByText('Connect the wallet that holds this address to sign in.'),
    ).toBeInTheDocument();
    const user = userEvent.setup();
    await user.clear(input);
    await user.type(input, 'maw1nope');
    expect(within(step(1)).getByText('That is not a valid address.')).toBeInTheDocument();
    expect(stateOf(1)).toBe('now');
  });

  it('takes a pasted emoji address and shows the address it stands for', async () => {
    renderFaucet(createFake());
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Paste an address' }));
    const input = screen.getByRole('textbox', { name: 'Address to fund' });
    const emoji = toEmojiAddress(OTHER);
    await user.click(input);
    await user.paste(emoji);
    await waitFor(() => expect(stateOf(1)).toBe('done'));
    expect(screen.getByTestId('emoji-resolved')).toHaveTextContent(OTHER);
    await user.clear(input);
    await user.paste([...emoji].slice(1).join(''));
    expect(
      within(step(1)).getByText('That emoji address has a typo or belongs to another network.'),
    ).toBeInTheDocument();
    expect(stateOf(1)).toBe('now');
  });

  it('explains a refused claim with its retry time and asks for a new captcha', async () => {
    const turnstile = {
      render: vi.fn((_el: HTMLElement, opts: Record<string, unknown>) => {
        (opts['callback'] as (t: string) => void)('tok-1');
        return 'w2';
      }),
      reset: vi.fn(),
      remove: vi.fn(),
    };
    window.turnstile = turnstile;
    const fake = createFake({
      session: { address: ME, name: null, x: null, expiresAt: Date.now() + 1e9 },
      status: baseStatus({ requireX: false, turnstileSiteKey: 'site-key' }),
      refuse: { status: 429, reason: 'GLOBAL_LIMIT', retryAt: Date.now() + 5 * 60_000 },
    });
    renderFaucet(fake, { signer: true });
    const user = userEvent.setup();
    const button = await within(await screen.findByTestId('step-4')).findByRole('button', {
      name: /^Claim/,
    });
    await waitFor(() => expect(button).toBeEnabled());
    await user.click(button);
    expect(await within(step(4)).findByText(/The faucet hit its hourly limit/)).toBeInTheDocument();
    expect(within(step(4)).getByTestId('countdown').textContent).toMatch(/^[45]m \d\ds$/);
    // tokens are single-use: the widget resets and the button waits for a new one
    expect(turnstile.reset).toHaveBeenCalledWith('w2');
    expect(button).toBeDisabled();
    expect(fake.state.claims).toEqual([{ address: ME, turnstileToken: 'tok-1' }]);
  });

  it('shows the X linking result from the redirect and removes it from the URL', async () => {
    const replace = vi.spyOn(window.history, 'replaceState');
    renderFaucet(createFake(), { search: '?x=error&reason=taken' });
    expect(
      await screen.findByText('This X account is already linked to another address.'),
    ).toBeInTheDocument();
    expect(replace).toHaveBeenCalled();
  });
});
