import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { Waitlist } from '../../src/pages/Waitlist.tsx';
import { installFakeApi, me, state } from './fake-api.ts';

const panel = () => screen.getByRole('region', { name: /join the waitlist|you are in line/i });

/** `window.location` with a spy for `assign`, the rest as jsdom has it. */
function mockAssign() {
  const assign = vi.fn();
  vi.spyOn(window, 'location', 'get').mockReturnValue({
    ...window.location,
    href: window.location.href,
    origin: window.location.origin,
    host: window.location.host,
    pathname: '/waitlist/',
    search: '',
    hash: '',
    assign,
  } as Location);
  return assign;
}

describe('Enlist panel', () => {
  it('signed out: Continue with X goes straight to the direct sign-in link', async () => {
    const api = installFakeApi(state());
    const assign = mockAssign();
    render(<Waitlist />);
    const btn = await screen.findByRole('button', { name: 'Continue with X' });
    expect(within(panel()).getByText('42 in line')).toBeInTheDocument();
    // signed out the panel is one line and the button: no preview card, no fine print
    expect(
      within(panel()).getByText('Sign in with X to take the next spot in line.'),
    ).toBeInTheDocument();
    expect(within(panel()).queryByRole('img')).toBeNull();
    expect(within(panel()).queryByRole('figure')).toBeNull();
    expect(within(panel()).queryByText(/post your card|we read your public x profile/i)).toBeNull();
    expect(within(panel()).queryByText(/points|task|invite/i)).toBeNull();
    await userEvent.click(btn);
    await waitFor(() =>
      expect(assign).toHaveBeenCalledWith('https://waitlist.test/api/auth/x/start'),
    );
    // one hop: the Worker answers that navigation with X's consent screen, no API call first
    expect(api.calls.some((c) => c.path === '/auth/x/start')).toBe(false);
  });

  it('with Turnstile: the token goes to POST /auth/x/start, then the page navigates to X', async () => {
    const turnstile = {
      render: vi.fn((_el: HTMLElement, opts: Record<string, unknown>) => {
        (opts.callback as (t: string) => void)('ts-token');
        return 'w1';
      }),
      reset: vi.fn(),
      remove: vi.fn(),
    };
    window.turnstile = turnstile;
    const api = installFakeApi(state({ turnstileSiteKey: 'site-key' }), (c) =>
      c.path === '/auth/x/start'
        ? { body: { url: 'https://x.com/i/oauth2/authorize?client_id=c&state=s' } }
        : undefined,
    );
    const assign = mockAssign();
    try {
      render(<Waitlist />);
      const btn = await screen.findByRole('button', { name: 'Continue with X' });
      await userEvent.click(btn);
      await waitFor(() =>
        expect(assign).toHaveBeenCalledWith('https://x.com/i/oauth2/authorize?client_id=c&state=s'),
      );
      expect(api.calls.find((c) => c.path === '/auth/x/start')).toMatchObject({
        method: 'POST',
        body: { turnstileToken: 'ts-token' },
      });
    } finally {
      delete window.turnstile;
    }
  });

  it('says when there were too many sign-in tries', async () => {
    window.history.replaceState(null, '', '/waitlist/?x=limited#enlist');
    installFakeApi(state());
    render(<Waitlist />);
    expect(await screen.findByText('Too many tries')).toBeInTheDocument();
    expect(window.location.search).toBe('');
  });

  it('strips ?x= and a leftover ?ref= from the address bar', async () => {
    window.history.replaceState(null, '', '/waitlist/?ref=abcd2345&x=linked#enlist');
    installFakeApi(state({ me: me() }));
    render(<Waitlist />);
    await screen.findByText('@trench_rat');
    expect(window.location.search).toBe('');
    expect(window.location.hash).toBe('#enlist');
  });

  it('paused line: no sign-in button, says where the reopening is announced', async () => {
    installFakeApi(state({ open: false }));
    render(<Waitlist />);
    expect(await screen.findByText('New sign-ups are paused.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Continue with X' })).toBeNull();
    expect(screen.getByRole('link', { name: '@trenchtest' })).toHaveAttribute(
      'href',
      'https://x.com/trenchtest',
    );
  });

  it('signed in: the spot, the card and a Post on X intent with the spot and the link', async () => {
    const api = installFakeApi(state({ total: 1234, me: me({ spot: 1001, avatar: true }) }));
    render(<Waitlist />);
    expect(await screen.findByText('@trench_rat')).toBeInTheDocument();
    expect(within(panel()).getByText('of 1,234 in line')).toBeInTheDocument();
    const card = await within(panel()).findByRole('img', {
      name: /waitlist card: @trench_rat, #1,001 in line/,
    });
    expect(card).toBeInTheDocument();
    const post = within(panel()).getByRole('link', { name: 'Post on X' });
    const intent = new URL(post.getAttribute('href') ?? '');
    expect(`${intent.origin}${intent.pathname}`).toBe('https://x.com/intent/post');
    expect(intent.searchParams.get('text')).toMatch(/^I'm #1,001 in line for /);
    expect(intent.searchParams.get('url')).toBe(`${window.location.origin}/waitlist/`);
    expect(post).toHaveAttribute('rel', 'noopener noreferrer');
    // the picture is asked for through the SDK (same origin), not hot-linked from X
    await waitFor(() => expect(api.calls.some((c) => c.path === '/me/avatar')).toBe(true));
  });

  it('signed in: the X picture, name and handle sit next to the spot', async () => {
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
    const api = installFakeApi(
      state({ total: 7, me: me({ spot: 2, avatar: true, xName: 'Trench\u202eRat' }) }),
      (c) =>
        c.path === '/me/avatar'
          ? new Response(jpeg, { headers: { 'content-type': 'image/jpeg' } })
          : undefined,
    );
    const { container } = render(<Waitlist />);
    const row = await screen.findByRole('group', { name: 'Your spot on the waitlist' });
    // the name is cleaned of bidi controls before it is shown
    expect(within(row).getByText('TrenchRat')).toBeInTheDocument();
    expect(within(row).getByText('@trench_rat')).toBeInTheDocument();
    expect(within(row).getByText('#2')).toBeInTheDocument();
    expect(within(row).getByText('of 7 in line')).toBeInTheDocument();
    await waitFor(() =>
      expect(container.querySelector('.wl-me__pic img')?.getAttribute('src')).toMatch(
        /^data:image\/jpeg;base64,/,
      ),
    );
    // one request for the picture, shared by the row and the card
    expect(api.calls.filter((c) => c.path === '/me/avatar')).toHaveLength(1);
  });

  it('signed in without an X picture: the first letter of the handle', async () => {
    installFakeApi(state({ me: me({ avatar: false, xName: '' }) }));
    const { container } = render(<Waitlist />);
    const row = await screen.findByRole('group', { name: 'Your spot on the waitlist' });
    expect(within(row).getByText('@trench_rat')).toBeInTheDocument();
    expect(container.querySelector('.wl-me__pic')?.textContent).toBe('T');
    expect(container.querySelector('.wl-me__pic img')).toBeNull();
  });

  it('review status shows the hold notice, no spot and no card', async () => {
    installFakeApi(state({ me: me({ status: 'review', spot: null }) }));
    render(<Waitlist />);
    expect(await screen.findByText(/held for a manual check/)).toBeInTheDocument();
    expect(within(panel()).getAllByText('—').length).toBeGreaterThan(0);
    expect(within(panel()).queryByText(/^#\d/)).toBeNull();
    expect(within(panel()).queryByRole('link', { name: 'Post on X' })).toBeNull();
  });

  it('saves and removes the launch-day email', async () => {
    const api = installFakeApi(state({ me: me() }), (c) =>
      c.path === '/me/email'
        ? { body: me({ email: (c.body as { email: string | null }).email }) }
        : undefined,
    );
    render(<Waitlist />);
    const input = await screen.findByRole('textbox', { name: /launch-day email/i });
    await userEvent.type(input, 'rat@example.com');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(api.calls.find((c) => c.path === '/me/email')?.body).toEqual({
        email: 'rat@example.com',
      }),
    );
    await userEvent.click(await screen.findByRole('button', { name: 'Remove' }));
    await waitFor(() =>
      expect(api.calls.filter((c) => c.path === '/me/email').at(-1)?.body).toEqual({ email: null }),
    );
  });

  it('renders handles and names as text, never markup', async () => {
    installFakeApi(state({ me: me({ xHandle: '<img src=x onerror=alert(1)>' }) }));
    const { container } = render(<Waitlist />);
    await screen.findByText('@<img src=x onerror=alert(1)>');
    expect(container.querySelector('img[src="x"]')).toBeNull();
  });

  it('server error: retry reloads the state', async () => {
    let fail = true;
    installFakeApi(state(), (c) =>
      c.path === '/state' && fail
        ? {
            status: 500,
            body: { error: { code: 'INTERNAL', reason: null, message: 'boom', retryAt: null } },
          }
        : undefined,
    );
    render(<Waitlist />);
    const retry = await screen.findByRole('button', { name: /retry/i });
    fail = false;
    await act(async () => {
      await userEvent.click(retry);
    });
    expect(await screen.findByRole('button', { name: 'Continue with X' })).toBeInTheDocument();
  });

  it('an unknown refusal reads in plain words, and the header stops saying Loading', async () => {
    installFakeApi(state(), (c) => (c.path === '/state' ? { status: 404, body: {} } : undefined));
    const { container } = render(<Waitlist />);
    await screen.findByRole('button', { name: /retry/i });
    const panel = container.querySelector('#enlist');
    expect(panel?.textContent).toContain('Try again in a minute');
    expect(panel?.textContent).not.toMatch(/HTTP|Loading/);
  });
});
