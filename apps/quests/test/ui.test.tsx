// @vitest-environment jsdom
/** The quests UI against in-memory functions: gate, join, quest card states, daily, badges, referrals. */
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryHistory } from '@tanstack/react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BadgeView, Session } from '@degen/types';
import { QuestsApp } from '../src/App.tsx';
import { ME, TX_HASH, createFake, fakeClients, meOf, quest, testSigner } from './fake.ts';

const signedIn: Session = {
  address: ME,
  name: null,
  x: { handle: 'trencher' },
  expiresAt: Date.now() + 1e9,
};

function renderApp(
  fake: ReturnType<typeof createFake>,
  opts: { signer?: boolean; path?: string } = {},
) {
  const clients = fakeClients(fake.fetch, opts.signer ? testSigner() : undefined);
  const history = createMemoryHistory({ initialEntries: [opts.path ?? '/'] });
  return render(<QuestsApp clients={clients} history={history} />);
}

const card = (id: string) => screen.getByTestId(`quest-${id}`);

afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

describe('quests page', () => {
  it('signed out: the season hero, the gate and locked actions', async () => {
    renderApp(createFake());
    expect(await screen.findByRole('heading', { name: 'Season 1' })).toBeInTheDocument();
    expect(screen.getByTestId('season-countdown')).toHaveTextContent(/^\d+d \d\d:\d\d:\d\d$/);
    expect(screen.getByTestId('gate-1')).toHaveAttribute('data-state', 'now');
    expect(screen.getByTestId('gate-2')).toHaveAttribute('data-state', 'locked');
    await waitFor(() => expect(card('s1-deploy-coin')).toBeInTheDocument());
    expect(within(card('s1-deploy-coin')).getByRole('button', { name: 'Verify' })).toBeDisabled();
    expect(within(card('s1-deploy-coin')).getByRole('link', { name: /^Go\b/ })).toHaveAttribute(
      'href',
      'http://localhost:3003/create?ref=quests',
    );
    expect(within(card('s1-daily')).getByRole('button', { name: 'Check in' })).toBeDisabled();
    expect(screen.getAllByText(/no promised value/).length).toBeGreaterThan(0);
  });

  it('signs in, then joins with the stored referral code once X is linked', async () => {
    localStorage.setItem('degen:quests:ref', 'ref00001');
    const fake = createFake();
    const first = renderApp(fake, { signer: true });
    const user = userEvent.setup();
    await waitFor(() => expect(screen.getByTestId('gate-2')).toHaveAttribute('data-state', 'now'));
    await user.click(within(screen.getByTestId('gate-2')).getByRole('button', { name: 'Sign in' }));
    await waitFor(() => expect(screen.getByTestId('gate-3')).toHaveAttribute('data-state', 'now'));
    expect(fake.state.calls).not.toContain('POST /api/profile');

    // X linked (the API's OAuth callback redirects back): the reloaded page reads it and joins
    fake.state.session = signedIn;
    first.unmount();
    renderApp(fake, { signer: true });
    await waitFor(() => expect(fake.state.calls).toContain('POST /api/profile'));
    expect(fake.state.bodies['/api/profile']).toEqual({ ref: 'ref00001' });
    await waitFor(() => expect(screen.queryByTestId('gate')).not.toBeInTheDocument());
    expect(localStorage.getItem('degen:quests:ref')).toBeNull();
    expect(screen.getByTestId('my-points')).toHaveTextContent('50');
  });

  it('Verify shows the progress, then the credit', async () => {
    const fake = createFake({ session: signedIn, joined: true });
    const progress = quest({
      id: 's1-curve-buys',
      title: 'Buy on 5 different curves',
      kind: 'curve_buy_count',
      reward: 250,
      state: 'progress',
      progress: 2,
      target: 5,
    });
    fake.state.verify['s1-curve-buys'] = [
      { status: 200, body: { outcome: 'progress', credited: 0, quest: progress, me: meOf() } },
      {
        status: 200,
        body: {
          outcome: 'credited',
          credited: 250,
          quest: { ...progress, state: 'done', count: 1, progress: null, target: null },
          me: meOf({ points: 300 }),
        },
      },
    ];
    renderApp(fake, { signer: true });
    const user = userEvent.setup();
    await waitFor(() =>
      expect(within(card('s1-curve-buys')).getByRole('button', { name: 'Verify' })).toBeEnabled(),
    );
    await user.click(within(card('s1-curve-buys')).getByRole('button', { name: 'Verify' }));
    expect(
      await within(card('s1-curve-buys')).findByText('Not done yet: 2 of 5.'),
    ).toBeInTheDocument();
    expect(card('s1-curve-buys')).toHaveAttribute('data-state', 'progress');
    expect(within(card('s1-curve-buys')).getAllByText('2/5').length).toBeGreaterThan(0);

    await user.click(within(card('s1-curve-buys')).getByRole('button', { name: 'Verify' }));
    expect(await within(card('s1-curve-buys')).findByText('+250 points.')).toBeInTheDocument();
    expect(card('s1-curve-buys')).toHaveAttribute('data-state', 'done');
    expect(screen.getByTestId('my-points')).toHaveTextContent('300');
  });

  it('shows a refusal in plain words', async () => {
    const fake = createFake({ session: signedIn, joined: true });
    fake.state.verify['s1-deploy-coin'] = [
      { status: 403, body: { error: { code: 'FORBIDDEN', message: 'held', reason: 'REVIEW' } } },
    ];
    renderApp(fake, { signer: true });
    const user = userEvent.setup();
    await waitFor(() =>
      expect(within(card('s1-deploy-coin')).getByRole('button', { name: 'Verify' })).toBeEnabled(),
    );
    await user.click(within(card('s1-deploy-coin')).getByRole('button', { name: 'Verify' }));
    expect(await within(card('s1-deploy-coin')).findByRole('alert')).toHaveTextContent(
      /manual review/,
    );
  });

  it('timer quests: Go opens X in the click and starts the server timer', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    const fake = createFake({ session: signedIn, joined: true });
    renderApp(fake, { signer: true });
    const user = userEvent.setup();
    await waitFor(() =>
      expect(within(card('s1-follow-x')).getByRole('button', { name: 'Claim' })).toBeDisabled(),
    );
    await user.click(within(card('s1-follow-x')).getByRole('button', { name: /^Go\b/ }));
    expect(open).toHaveBeenCalledWith(
      'https://x.com/intent/follow?screen_name=degen',
      '_blank',
      'noopener,noreferrer',
    );
    await waitFor(() => expect(fake.state.calls).toContain('POST /api/quests/s1-follow-x/open'));
    expect(await within(card('s1-follow-x')).findByText(/Claim in/)).toBeInTheDocument();
    expect(within(card('s1-follow-x')).getByRole('button', { name: 'Claim' })).toBeDisabled();
  });

  it('daily check-in credits once and shows the streak', async () => {
    const fake = createFake({ session: signedIn, joined: true });
    renderApp(fake, { signer: true });
    const user = userEvent.setup();
    await waitFor(() =>
      expect(within(card('s1-daily')).getByRole('button', { name: 'Check in' })).toBeEnabled(),
    );
    await user.click(within(card('s1-daily')).getByRole('button', { name: 'Check in' }));
    expect(await within(card('s1-daily')).findByText('+20 points. Streak 1d.')).toBeInTheDocument();
    expect(fake.state.calls.filter((c) => c === 'POST /api/daily')).toHaveLength(1);
  });
});

describe('badges and referrals', () => {
  const badge: BadgeView = {
    id: 's1-recruit',
    title: 'Season 1 Recruit',
    description: 'Linked X and finished one on-chain quest.',
    image: 'http://localhost:3010/api/badges/s1-recruit/image.svg',
    collection: ME,
    criteria: [{ key: 'onchain', label: 'On-chain quests', have: 1, need: 1, ok: true }],
    eligible: true,
    claim: null,
  };

  it('claims an earned badge and links the mint', async () => {
    const fake = createFake({ session: signedIn, joined: true, badges: [badge] });
    renderApp(fake, { signer: true, path: '/badges' });
    const user = userEvent.setup();
    const el = await screen.findByTestId('badge-s1-recruit');
    await waitFor(() => expect(within(el).getByRole('button', { name: 'Claim' })).toBeEnabled());
    await user.click(within(el).getByRole('button', { name: 'Claim' }));
    expect(await within(el).findByText('MINTED')).toBeInTheDocument();
    expect(
      within(el)
        .getByRole('link', { name: /View mint/ })
        .getAttribute('href'),
    ).toContain(TX_HASH);
  });

  it('keeps Claim locked when the criteria are not met', async () => {
    const fake = createFake({
      session: signedIn,
      joined: true,
      badges: [
        {
          ...badge,
          eligible: false,
          criteria: [{ key: 'onchain', label: 'On-chain quests', have: 0, need: 1, ok: false }],
        },
      ],
    });
    renderApp(fake, { signer: true, path: '/badges' });
    const el = await screen.findByTestId('badge-s1-recruit');
    expect(within(el).getByText('LOCKED')).toBeInTheDocument();
    expect(within(el).getByRole('button', { name: 'Claim' })).toBeDisabled();
    expect(within(el).getByText('0/1')).toBeInTheDocument();
  });

  it('shows my referral link and the rules', async () => {
    const fake = createFake({ session: signedIn, joined: true });
    renderApp(fake, { signer: true, path: '/referrals' });
    const link = await screen.findByTestId('ref-link');
    expect(link).toHaveTextContent('http://localhost:3010/?ref=abc12345');
    expect(
      within(link)
        .getByRole('link', { name: /Post on X/ })
        .getAttribute('href'),
    ).toContain(encodeURIComponent('http://localhost:3010/?ref=abc12345'));
    expect(screen.getByText(/on-chain\s+quests\./)).toBeInTheDocument();
    expect(screen.getByTestId('ref-qualified')).toHaveTextContent('0/0 qualified');
  });
});
