/** `/privacy/`: what the waitlist keeps and why, plus self-service deletion (`#delete`). */
import { Button, Eyebrow } from '@degen/ui';
import { Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useWaitlist } from '../lib/useWaitlist.ts';
import { PageHero, SectionHead } from '../sections/common.tsx';
import { SiteShell } from '../shell/SiteShell.tsx';

const KEPT: Array<{ what: string; why: string }> = [
  {
    what: 'X account id, handle, display name, account creation date and follower count',
    why: 'One spot per X account, and spotting farmed accounts. Read once at each sign-in.',
  },
  {
    what: 'The address of your X profile picture',
    why: 'Drawing your share card. The picture is fetched from X when you open your card, for you only.',
  },
  { what: 'When you joined', why: 'Your spot in line: first come, first served.' },
  {
    what: 'Email, only if you add it',
    why: 'One message when your wave opens. You can remove it any time.',
  },
  {
    what: 'A salted hash of your IP address, inside rate-limit counters',
    why: 'Slowing down bots. Counters expire within minutes and are purged daily.',
  },
];

const NOT_KEPT = [
  'X access tokens: used once to read your profile, then revoked.',
  'Passwords, wallets or keys: the waitlist never asks for them.',
  'Analytics, ad trackers or third-party cookies.',
];

function DeleteEntry() {
  const model = useWaitlist();
  const [armed, setArmed] = useState(false);
  const me = model.state?.me;
  if (model.status === 'loading') return <p className="wl-note">Checking your session…</p>;
  if (!me)
    return (
      <p className="wl-note">
        Not signed in on this device.{' '}
        <a className="wl-link" href="/waitlist/">
          Continue with X
        </a>{' '}
        on the waitlist page, then come back here to delete your entry.
      </p>
    );
  return (
    <div className="wl-delete">
      <p>
        Signed in as <span className="dg-mono">@{me.xHandle}</span>. Deleting removes your spot,
        your X details and your email at once. Everyone behind you moves up by one.
      </p>
      {armed ? (
        <div className="wl-delete__confirm">
          <Button
            variant="danger"
            icon={<Trash2 size={16} strokeWidth={1.75} aria-hidden />}
            loading={model.busy === 'delete'}
            onClick={() => void model.deleteMe().then((ok) => ok && setArmed(false))}
          >
            Yes, delete my entry
          </Button>
          <Button
            variant="ghost"
            onClick={() => setArmed(false)}
            disabled={model.busy === 'delete'}
          >
            Keep it
          </Button>
        </div>
      ) : (
        <Button variant="secondary" onClick={() => setArmed(true)}>
          Delete my entry
        </Button>
      )}
    </div>
  );
}

export function Privacy() {
  return (
    <SiteShell page="privacy">
      <PageHero
        seed={4}
        eyebrow="Privacy"
        title="Your data"
        lead="The waitlist keeps the least it can to run fairly. Here is all of it."
      />
      <section className="wl-section wl-prose" aria-labelledby="kept-title">
        <SectionHead index="01" mark="Data" id="kept-title" title="What we keep and why" />
        <div className="dg-card wl-prose__card">
          <dl className="wl-kept">
            {KEPT.map((k) => (
              <div key={k.what} className="wl-kept__row">
                <dt>{k.what}</dt>
                <dd>{k.why}</dd>
              </div>
            ))}
          </dl>
          <h3 className="wl-h3">What we never keep</h3>
          <ul className="wl-list">
            {NOT_KEPT.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
          <h3 className="wl-h3">Cookies and services</h3>
          <ul className="wl-list">
            <li>
              <span className="dg-mono">wl_session</span>: keeps you signed in for 30 days.
              HttpOnly, first-party.
            </li>
            <li>
              <span className="dg-mono">wl_x_oauth</span>: lives 10 minutes during X sign-in, then
              removed.
            </li>
            <li>
              The site runs on Cloudflare. When a captcha is on, Cloudflare Turnstile checks that
              you are human before X sign-in.
            </li>
          </ul>
        </div>
      </section>
      <section id="delete" className="wl-section wl-prose" aria-labelledby="delete-title">
        <SectionHead index="02" mark="Self-service" id="delete-title" title="Delete your entry" />
        <div className="dg-card wl-delete__card">
          <Eyebrow>Cannot be undone</Eyebrow>
          <DeleteEntry />
        </div>
      </section>
    </SiteShell>
  );
}
