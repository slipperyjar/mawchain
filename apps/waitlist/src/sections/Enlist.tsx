/**
 * The waitlist panel (/waitlist/, `#enlist`): signed out, one line and Continue with X; signed in,
 * who you are and your spot, your share card, an optional launch-day email and sign-out. The spot
 * and the line size come from the Worker; the panel only reads them.
 */
import {
  Badge,
  Button,
  ErrorState,
  Input,
  LiveDot,
  Mark,
  SkeletonText,
  cleanText,
  formatCount,
} from '@degen/ui';
import { LogIn, LogOut } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Turnstile, type TurnstileHandle } from '../lib/Turnstile.tsx';
import { usePicture, type Picture } from '../lib/usePicture.ts';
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
      <p className="wl-enlist__lead">Sign in with X to take the next spot in line.</p>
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

/** Who is signed in and their place in line: the X picture, name and handle, then the spot. */
function Me({
  handle,
  name,
  spot,
  total,
  picture,
}: {
  handle: string;
  name: string;
  spot: number | null;
  total: number;
  picture: Picture | null | undefined;
}) {
  const shown = cleanText(name, 50);
  return (
    <div className="wl-me" role="group" aria-label="Your spot on the waitlist">
      <span className="wl-me__pic" aria-hidden>
        {picture ? <img src={picture.src} alt="" draggable={false} /> : handle[0]?.toUpperCase()}
      </span>
      <span className="wl-me__who">
        {shown && <span className="wl-me__name">{shown}</span>}
        <span className={shown ? 'wl-me__handle' : 'wl-me__name'}>@{handle}</span>
      </span>
      <span className="wl-me__spot">
        <span className="wl-me__num">{spot === null ? '—' : `#${formatCount(spot)}`}</span>
        <span className="wl-me__of">of {formatCount(total)} in line</span>
      </span>
    </div>
  );
}

function SignedIn({ model }: { model: WaitlistModel }) {
  const s = model.state;
  const me = s?.me;
  const picture = usePicture(Boolean(me?.avatar), me?.xHandle ?? '');
  if (!s || !me) return null;
  return (
    <div className="wl-enlist__in">
      <Me handle={me.xHandle} name={me.xName} spot={me.spot} total={s.total} picture={picture} />
      {me.status === 'review' ? (
        <p className="wl-note wl-note--wait" role="status">
          <Badge tone="wait">REVIEW</Badge> Your entry is held for a manual check, so it has no spot
          for now. Your card comes back when the check clears.
        </p>
      ) : (
        <ShareCard
          handle={me.xHandle}
          name={me.xName}
          spot={me.spot}
          picture={picture === null ? null : picture?.image}
        />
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
          {s ? (
            <span>{formatCount(s.total)} in line</span>
          ) : (
            model.status === 'loading' && <span>Loading</span>
          )}
        </span>
      </header>
      <div className="wl-enlist__body" aria-live="polite" aria-busy={model.status === 'loading'}>
        {model.status === 'loading' ? (
          <SkeletonText lines={2} />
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
