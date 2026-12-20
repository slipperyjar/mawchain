/**
 * The waitlist panel (/waitlist/, `#enlist`): Continue with X, then your spot in line and your
 * share card, an optional launch-day email and sign-out. The spot and the line size come from the
 * Worker; the panel only reads them.
 */
import {
  Badge,
  Button,
  ErrorState,
  Input,
  LiveDot,
  Mark,
  MonoValue,
  SkeletonText,
  formatCount,
} from '@degen/ui';
import { LogIn, LogOut } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Turnstile, type TurnstileHandle } from '../lib/Turnstile.tsx';
import type { WaitlistModel } from '../lib/useWaitlist.ts';
import { ShareCard } from './ShareCard.tsx';

function SignedOut({ model }: { model: WaitlistModel }) {
  const s = model.state;
  const [token, setToken] = useState<string | null>(null);
  const [captchaDown, setCaptchaDown] = useState(false);
  const ts = useRef<TurnstileHandle | null>(null);
  if (!s) return null;
  const needsCaptcha = s.turnstileSiteKey !== null;
  const onClick = async () => {
    const ok = await model.signIn(needsCaptcha ? token : null);
    if (!ok) ts.current?.reset();
  };
  return (
    <div className="wl-enlist__out">
      <p className="wl-enlist__lead">
        Sign in with X to take the next spot in line. Then post your card.
      </p>
      {needsCaptcha && s.turnstileSiteKey && (
        <Turnstile
          ref={ts}
          siteKey={s.turnstileSiteKey}
          onToken={setToken}
          onError={() => setCaptchaDown(true)}
        />
      )}
      <Button
        variant="primary"
        size="lg"
        block
        icon={<LogIn size={18} strokeWidth={1.75} aria-hidden />}
        loading={model.busy === 'signin'}
        disabled={needsCaptcha && token === null}
        onClick={() => void onClick()}
      >
        {needsCaptcha && token === null ? 'Checking you are human…' : 'Continue with X'}
      </Button>
      {captchaDown && (
        <p className="wl-note wl-note--wait" role="alert">
          The captcha did not load. Turn off blockers for this page or open it in your browser.
        </p>
      )}
      <p className="wl-note">
        We read your public X profile once: handle, name, picture, account age and follower count.
        No posting, no DMs, and no X tokens are kept.
      </p>
      <ShareCard handle="you" name="Your name" spot={s.total + 1} avatar={false} sample />
    </div>
  );
}

function Closed({ xHandle }: { xHandle: string | null }) {
  return (
    <div className="wl-enlist__out">
      <p className="wl-enlist__lead">New sign-ups are paused.</p>
      <p className="wl-note">
        {xHandle ? (
          <>
            The reopening is announced on X first:{' '}
            <a
              className="wl-link"
              href={`https://x.com/${xHandle}`}
              target="_blank"
              rel="noopener noreferrer"
            >
              @{xHandle}
            </a>
            .
          </>
        ) : (
          'The reopening is announced on this page first.'
        )}
      </p>
    </div>
  );
}

function EmailForm({ model }: { model: WaitlistModel }) {
  const me = model.state?.me;
  const [value, setValue] = useState(me?.email ?? '');
  const [error, setError] = useState<string | null>(null);
  useEffect(() => setValue(me?.email ?? ''), [me?.email]);
  if (!me) return null;
  const busy = model.busy === 'email';
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const v = value.trim();
    if (v.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) {
      setError('Check the email address.');
      return;
    }
    setError(null);
    await model.setEmail(v);
  };
  return (
    <form className="wl-email" onSubmit={(e) => void submit(e)} noValidate>
      <Input
        label="Launch-day email (optional)"
        type="email"
        inputMode="email"
        autoComplete="email"
        placeholder="you@example.com"
        value={value}
        maxLength={254}
        onChange={(e) => setValue(e.target.value)}
        error={error ?? undefined}
        hint="One email when your wave opens. Nothing else. Remove it any time."
        wrapperClassName="wl-email__field"
      />
      <div className="wl-email__actions">
        <Button type="submit" size="sm" loading={busy} disabled={value.trim() === (me.email ?? '')}>
          {me.email ? 'Update' : 'Save'}
        </Button>
        {me.email && (
          <Button
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={() => void model.setEmail(null)}
          >
            Remove
          </Button>
        )}
      </div>
    </form>
  );
}

function SignedIn({ model }: { model: WaitlistModel }) {
  const s = model.state;
  const me = s?.me;
  if (!s || !me) return null;
  return (
    <div className="wl-enlist__in">
      <div className="wl-spot" aria-label="Your spot on the waitlist">
        <div className="wl-spot__who">
          <span className="dg-mark">Signed in as</span>
          <span className="wl-spot__handle">@{me.xHandle}</span>
        </div>
        <div className="wl-spot__cell">
          <span className="dg-mark">Your spot</span>
          <MonoValue roll className="wl-spot__big">
            {me.spot === null ? '—' : `#${formatCount(me.spot)}`}
          </MonoValue>
          <span className="wl-spot__of dg-mono">of {formatCount(s.total)} in line</span>
        </div>
      </div>
      {me.status === 'review' ? (
        <p className="wl-note wl-note--wait" role="status">
          <Badge tone="wait">REVIEW</Badge> Your entry is held for a manual check, so it has no spot
          for now. Your card comes back when the check clears.
        </p>
      ) : (
        <ShareCard handle={me.xHandle} name={me.xName} spot={me.spot} avatar={me.avatar} />
      )}
      <EmailForm model={model} />
      <div className="wl-enlist__foot">
        <Button
          size="sm"
          variant="ghost"
          icon={<LogOut size={14} strokeWidth={1.5} aria-hidden />}
          loading={model.busy === 'logout'}
          onClick={() => void model.logout()}
        >
          Sign out
        </Button>
        <a className="wl-link wl-note" href="/privacy/#delete">
          Delete my entry
        </a>
      </div>
    </div>
  );
}

export function Enlist({ model }: { model: WaitlistModel }) {
  const s = model.state;
  return (
    <section
      id="enlist"
      className="dg-card dg-card--strong wl-enlist"
      aria-labelledby="enlist-title"
    >
      <header className="wl-enlist__head">
        <span className="wl-enlist__logo" aria-hidden>
          <Mark size={18} title={null} />
        </span>
        <h2 id="enlist-title" className="wl-enlist__title">
          {s?.me ? 'You are in line' : 'Join the waitlist'}
        </h2>
        <span className="dg-eyebrow wl-enlist__mark">
          {s?.open && <LiveDot status="live" size="sm" />}
          <span>{s ? `${formatCount(s.total)} in line` : 'Loading'}</span>
        </span>
      </header>
      <div className="wl-enlist__body" aria-live="polite" aria-busy={model.status === 'loading'}>
        {model.status === 'loading' ? (
          <SkeletonText lines={5} />
        ) : model.status === 'error' || !s ? (
          <ErrorState
            compact
            title="Could not load the waitlist"
            message={model.error ?? 'The waitlist did not answer.'}
            onRetry={() => void model.reload()}
          />
        ) : s.me ? (
          <SignedIn model={model} />
        ) : s.open ? (
          <SignedOut model={model} />
        ) : (
          <Closed xHandle={s.xHandle} />
        )}
      </div>
    </section>
  );
}
