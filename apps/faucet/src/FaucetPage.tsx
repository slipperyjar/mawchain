/**
 * The faucet on one screen (P09 §3): 1 wallet or pasted address → 2 ADR-036 sign-in → 3 link X →
 * 4 captcha and claim, with the claim followed `queued → sent → confirmed` and links to the next
 * apps. Every refusal is shown in plain words; the cooldown has a live timer.
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Check, ExternalLink, Lock } from 'lucide-react';
import { BECH32, DENOM } from '@degen/config';
import { useDegen, useSession, useWallet } from '@degen/react';
import { cleanText, links, looksLikeEmojiAddress, parseAccountInput } from '@degen/sdk';
import type { FaucetClaim, FaucetDenyReason, FaucetEligibility, FaucetStatus } from '@degen/types';
import {
  AddressInput,
  AddressLabel,
  Amount,
  Badge,
  Button,
  Eyebrow,
  GlassBackdrop,
  GlassCard,
  MawRipple,
  MonoValue,
  Skeleton,
  cn,
  formatCount,
} from '@degen/ui';
import { useOpenConnect } from './App';
import { LinkButton } from './components/LinkButton';
import { Turnstile } from './components/Turnstile';
import { errorText, retryAtOf } from './lib/errors';
import { useClaimFlow, useEligibility, useFaucetStatus, useNow, type ClaimFlow } from './lib/hooks';
import { readLaunchParams, returnUrl, xStartUrl } from './lib/launch';
import { STEP_REASONS, formatCountdown, reasonText, xResultText } from './lib/words';

type StepState = 'done' | 'now' | 'locked' | 'blocked';

const STATE_BADGE: Record<StepState, { tone: 'up' | 'chem' | 'olive' | 'down'; text: string }> = {
  done: { tone: 'up', text: 'Done' },
  now: { tone: 'chem', text: 'Now' },
  locked: { tone: 'olive', text: 'Locked' },
  blocked: { tone: 'down', text: 'Blocked' },
};

function StepMarker({ n, state }: { n: number; state: StepState }) {
  return (
    <span className="fc-step__marker" aria-hidden>
      {state === 'done' ? (
        <Check size={16} strokeWidth={2.25} />
      ) : state === 'locked' ? (
        <Lock size={14} strokeWidth={2} />
      ) : (
        n
      )}
    </span>
  );
}

function Step({
  n,
  title,
  state,
  children,
}: {
  n: number;
  title: string;
  state: StepState;
  children: ReactNode;
}) {
  const badge = STATE_BADGE[state];
  return (
    <li
      data-testid={`step-${n}`}
      data-state={state}
      className={cn('fc-step', `fc-step--${state}`)}
      aria-current={state === 'now' ? 'step' : undefined}
    >
      <StepMarker n={n} state={state} />
      <GlassCard strong={state === 'now'} className="fc-step__card">
        <header className="fc-step__head">
          <h2 className="fc-step__title">{title}</h2>
          <Badge tone={badge.tone}>{badge.text}</Badge>
        </header>
        <div className="fc-step__body">{children}</div>
      </GlassCard>
    </li>
  );
}

function Note({ tone = 'dim', children }: { tone?: 'dim' | 'down' | 'up'; children: ReactNode }) {
  const cls = tone === 'down' ? 'text-down' : tone === 'up' ? 'text-up' : 'text-bone-dim';
  return (
    <p className={`text-14 ${cls}`} role={tone === 'down' ? 'alert' : undefined}>
      {children}
    </p>
  );
}

function Countdown({ until, prefix }: { until: number; prefix: string }) {
  const now = useNow(1000, until > Date.now());
  const left = until - now;
  if (left <= 0) return <>{prefix} now.</>;
  return (
    <>
      {prefix} in <MonoValue data-testid="countdown">{formatCountdown(left)}</MonoValue>.
    </>
  );
}

function StatusStrip({ status }: { status: FaucetStatus | undefined }) {
  if (!status) return <Skeleton height={132} className="fc-stats__skeleton" />;
  const items: Array<[string, ReactNode]> = [
    ['Per claim', <Amount key="a" value={status.amount} decimals={DENOM.exponent} coin />],
    ['Faucet balance', <Amount key="b" value={status.balance} decimals={DENOM.exponent} coin />],
    ['Bonus', `×${status.bonusMultiplier} with a primary name or activity`],
    ['Queue', formatCount(status.queue)],
  ];
  return (
    <dl aria-label="Faucet status" className="fc-stats">
      {items.map(([label, value]) => (
        <div key={label} className="fc-stat">
          <dt className="fc-stat__label">{label}</dt>
          <dd className="fc-stat__value">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function Banner({ status }: { status: FaucetStatus | undefined }) {
  if (!status || status.enabled) return null;
  const reason: FaucetDenyReason = status.paused ? 'PAUSED' : status.dry ? 'DRY' : 'NOT_CONFIGURED';
  return (
    <GlassCard strong role="alert" className="fc-banner">
      <p className="text-16 font-semibold text-down">{reasonText(reason, status)}</p>
      <p className="pt-1 text-14 text-bone-dim">
        Claims are off for now. The page checks again on its own.
      </p>
    </GlassCard>
  );
}

const STAGES = ['queued', 'sent', 'confirmed'] as const;

function ClaimProgress({ claim }: { claim: FaucetClaim }) {
  const at = claim.status === 'failed' ? -1 : STAGES.indexOf(claim.status);
  return (
    <div className="flex flex-col gap-3">
      <ol aria-label="Claim progress" className="fc-progress">
        {STAGES.map((s, i) => (
          <li
            key={s}
            data-stage={s}
            data-reached={i <= at ? 'true' : 'false'}
            className={cn('fc-progress__stage', i <= at && 'fc-progress__stage--reached')}
          >
            {i <= at ? <Check size={14} strokeWidth={2} aria-hidden /> : <span aria-hidden>·</span>}
            {s}
            {i < STAGES.length - 1 && (
              <span className="fc-progress__sep" aria-hidden>
                →
              </span>
            )}
          </li>
        ))}
      </ol>
      {claim.txHash && (
        <a
          href={links().tx(claim.txHash)}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 text-14 text-chem"
        >
          View the transaction on Scan <ExternalLink size={14} strokeWidth={1.75} aria-hidden />
        </a>
      )}
      {claim.status === 'failed' && (
        <Note tone="down">
          The payout failed: {cleanText(claim.error, 200) || 'unknown error'}. Nothing was sent.
        </Note>
      )}
    </div>
  );
}

function NextSteps({ claim }: { claim: FaucetClaim }) {
  const l = links();
  return (
    <div className="fc-success" data-testid="claim-success">
      <p className="text-16 font-semibold text-up">
        <Amount value={claim.amount} decimals={DENOM.exponent} coin /> landed
        {claim.bonus ? ' (bonus included)' : ''}.
      </p>
      <p className="pt-1 text-14 text-bone-dim">
        Test DEGEN has no value. Spend it on the testnet.
      </p>
      <div className="flex flex-wrap gap-2 pt-3">
        <LinkButton href={l.pump.create()} variant="primary">
          Next: Deploy a coin
        </LinkButton>
        <LinkButton href={l.swap.home()}>Swap</LinkButton>
        <LinkButton href={l.screener.home()}>Explore</LinkButton>
      </div>
    </div>
  );
}

function ClaimStep({
  state,
  status,
  me,
  target,
  flow,
}: {
  state: StepState;
  status: FaucetStatus | undefined;
  me: FaucetEligibility | undefined;
  target: string | null;
  flow: ClaimFlow;
}) {
  const [token, setToken] = useState<string | null>(null);
  const [resetKey, setResetKey] = useState(0);
  const siteKey = status?.turnstileSiteKey ?? null;
  const blocking = (me?.reasons ?? []).filter(
    (r) => !STEP_REASONS.has(r) && r !== 'CAPTCHA_FAILED',
  );
  const busy = flow.phase === 'submitting' || flow.phase === 'tracking';
  const ready = state === 'now' && !!target && blocking.length === 0 && (!siteKey || !!token);

  const claim = async () => {
    if (!target) return;
    await flow.start(target, token ?? '');
    setToken(null);
    setResetKey((k) => k + 1);
  };

  const retryAt = retryAtOf(flow.error);
  const done = flow.phase === 'done' && flow.claim?.status === 'confirmed';

  return (
    <Step n={4} title="Claim" state={done ? 'done' : state}>
      {me && (
        <p>
          A claim pays{' '}
          <span className="text-bone">
            <Amount value={me.amount} decimals={DENOM.exponent} coin />
          </span>
          {me.bonus && (
            <>
              {' '}
              <Badge tone="chem">BONUS</Badge>
            </>
          )}
          . The server decides the amount; the page only asks.
        </p>
      )}
      {blocking.map((r) => (
        <Note key={r} tone="down">
          {r === 'COOLDOWN' && me?.nextClaimAt ? (
            <Countdown until={me.nextClaimAt} prefix="Already claimed. Next claim" />
          ) : (
            reasonText(r, status ?? { minXAgeDays: 30, cooldownHours: 24, ipPerDay: 3 })
          )}
        </Note>
      ))}
      {state !== 'locked' && !done && siteKey && (
        <Turnstile siteKey={siteKey} onToken={setToken} resetKey={resetKey} />
      )}
      {state !== 'locked' && !done && status && !siteKey && (
        <Note>No captcha on this network (localnet).</Note>
      )}
      {!done && (
        <div>
          <Button
            variant="primary"
            size="lg"
            loading={busy}
            disabled={!ready || busy}
            onClick={() => void claim()}
          >
            {me ? (
              <>
                Claim <Amount value={me.amount} decimals={DENOM.exponent} />
              </>
            ) : (
              'Claim'
            )}
          </Button>
        </div>
      )}
      {flow.error !== null && (
        <Note tone="down">
          {retryAt ? (
            <Countdown until={retryAt} prefix={`${errorText(flow.error, status)} Try again`} />
          ) : (
            errorText(flow.error, status)
          )}
        </Note>
      )}
      {flow.claim && <ClaimProgress claim={flow.claim} />}
      {done && flow.claim && <NextSteps claim={flow.claim} />}
    </Step>
  );
}

export function FaucetPage({ search }: { search: string }) {
  const launch = useMemo(() => readLaunchParams(search), [search]);
  const { api } = useDegen();
  const wallet = useWallet();
  const session = useSession();
  const openConnect = useOpenConnect();
  const statusQ = useFaucetStatus();
  const meQ = useEligibility(session.session?.address ?? null);
  const flow = useClaimFlow();
  const status = statusQ.data;
  const me = meQ.data;

  const [pasted, setPasted] = useState(launch.address ?? '');
  const [pasteOpen, setPasteOpen] = useState(!!launch.address);
  const [signInError, setSignInError] = useState<string | null>(null);

  useEffect(() => {
    if (!launch.x || typeof window === 'undefined') return;
    window.history.replaceState(window.history.state, '', returnUrl(window.location.href));
  }, [launch.x]);

  const pastedClean = pasted.trim();
  const pastedAddress = useMemo(() => {
    try {
      return pastedClean ? parseAccountInput(pastedClean) : null;
    } catch {
      return null;
    }
  }, [pastedClean]);
  const pastedValid = pastedAddress !== null;
  const pastedEmoji = looksLikeEmojiAddress(pastedClean);
  const target = pasteOpen && pastedAddress ? pastedAddress : (wallet.address ?? null);
  const signedInHere = !!session.session && session.session.address === target;
  const walletIsTarget = !!wallet.address && wallet.address === target;
  const requireX = status?.requireX ?? true;
  const x = signedInHere ? (me?.x ?? null) : null;
  const xDone = !requireX || (!!x && x.ageOk);
  const xResult = launch.x ? xResultText(launch.x.result, launch.x.reason) : null;

  const s1: StepState = target ? 'done' : 'now';
  const s2: StepState = !target ? 'locked' : signedInHere ? 'done' : 'now';
  const s3: StepState =
    s2 !== 'done' ? 'locked' : xDone ? 'done' : x && !x.ageOk ? 'blocked' : 'now';
  const s4: StepState = s3 !== 'done' || !status?.enabled ? 'locked' : 'now';

  const signIn = async () => {
    setSignInError(null);
    try {
      await session.signIn();
    } catch (e) {
      setSignInError(errorText(e));
    }
  };

  const linkX = () => {
    window.location.assign(xStartUrl(api.xLinkUrl(), returnUrl(window.location.href)));
  };

  return (
    <div className="fc-page">
      <section className="fc-hero" aria-labelledby="faucet-title">
        <GlassBackdrop variant="hero" />
        <div className="fc-hero__inner">
          <div className="fc-hero__copy">
            <Eyebrow>Faucet · testnet</Eyebrow>
            <h1 id="faucet-title" className="fc-hero__title">
              Get test {DENOM.display}
            </h1>
            <p className="fc-hero__lede">
              Test {DENOM.display} has no value. It pays gas and lets you try every app on the
              testnet.
            </p>
          </div>
          <span className="fc-hero__emblem" aria-hidden>
            <MawRipple rings={12} start={12} step={20} width={2} from={0.85} to={0.1} box={340} />
          </span>
        </div>
      </section>

      <div className="fc-body">
        <aside className="fc-side">
          <StatusStrip status={status} />
          <Banner status={status} />
          {statusQ.error && <Note tone="down">{errorText(statusQ.error)}</Note>}
          <p className="fc-side__note">
            One claim per X account and per address every {status?.cooldownHours ?? 24} hours. The
            server decides the amount; the page only asks.
          </p>
        </aside>

        <ol className="fc-steps" aria-label="Steps">
          <Step n={1} title="Wallet" state={s1}>
            {wallet.address && !pasteOpen ? (
              <p>
                Claiming to <AddressLabel address={wallet.address} name={wallet.name} />
              </p>
            ) : (
              !wallet.address && (
                <p>Connect a wallet, or paste the address that should get the DEGEN.</p>
              )
            )}
            <div className="flex flex-wrap gap-2">
              {!wallet.address && (
                <Button
                  variant="primary"
                  onClick={openConnect}
                  loading={wallet.status === 'connecting'}
                >
                  Connect wallet
                </Button>
              )}
              <Button variant="ghost" onClick={() => setPasteOpen((v) => !v)}>
                {pasteOpen ? 'Use the connected wallet' : 'Paste an address'}
              </Button>
            </div>
            {pasteOpen && (
              <div className="flex flex-col gap-1">
                <AddressInput
                  label="Address to fund"
                  hideLabel
                  value={pasted}
                  onValueChange={setPasted}
                  parse={parseAccountInput}
                  placeholder={`${BECH32.accAddr}1… or an emoji address`}
                  hint="A wallet address or an emoji address"
                  error={
                    pastedClean !== '' && !pastedValid
                      ? pastedEmoji
                        ? 'That emoji address has a typo or belongs to another network.'
                        : 'That is not a valid address.'
                      : undefined
                  }
                />
                {pastedValid && (
                  <Note>
                    A claim still needs a session for this address: sign in with its wallet.
                  </Note>
                )}
              </div>
            )}
          </Step>

          <Step n={2} title="Sign in" state={s2}>
            {signedInHere && session.session ? (
              <p>
                Signed in as{' '}
                <AddressLabel address={session.session.address} name={session.session.name} />
              </p>
            ) : walletIsTarget ? (
              <>
                <p>
                  Your wallet signs a message to prove the address is yours. No transaction, no fee.
                </p>
                <div>
                  <Button
                    variant="primary"
                    onClick={() => void signIn()}
                    loading={session.isSigningIn}
                  >
                    Sign in
                  </Button>
                </div>
              </>
            ) : target ? (
              <>
                <p>Connect the wallet that holds this address to sign in.</p>
                {session.session && (
                  <Note>
                    You are signed in with another address (
                    <AddressLabel address={session.session.address} href={null} />
                    ).
                  </Note>
                )}
                <div>
                  <Button variant="secondary" onClick={openConnect}>
                    {wallet.address ? 'Switch wallet' : 'Connect wallet'}
                  </Button>
                </div>
              </>
            ) : (
              <p>Pick the address first.</p>
            )}
            {signInError && <Note tone="down">{signInError}</Note>}
          </Step>

          <Step n={3} title="Link X" state={s3}>
            {!requireX ? (
              <p>Not required on this network.</p>
            ) : x ? (
              <>
                <p>
                  Linked <span className="text-bone">@{cleanText(x.handle, 30)}</span>
                  {status?.mockX ? ' (simulated on localnet)' : ''}.
                </p>
                {!x.ageOk && status && <Note tone="down">{reasonText('X_TOO_NEW', status)}</Note>}
              </>
            ) : (
              <>
                <p>
                  One X account claims once per {status?.cooldownHours ?? 24} hours. X accounts must
                  be at least {status?.minXAgeDays ?? 30} days old.
                </p>
                <div>
                  <Button variant="primary" onClick={linkX} disabled={s3 !== 'now'}>
                    Link X
                  </Button>
                </div>
              </>
            )}
            {xResult && <Note tone={xResult.ok ? 'up' : 'down'}>{xResult.text}</Note>}
          </Step>

          <ClaimStep
            state={s4}
            status={status}
            me={signedInHere ? me : undefined}
            target={target}
            flow={flow}
          />
        </ol>
      </div>
    </div>
  );
}
