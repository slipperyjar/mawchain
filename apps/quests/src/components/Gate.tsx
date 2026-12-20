/**
 * The sign-in gate (P17 §5): Connect → Sign in (ADR-036, no transaction) → Link X → join. Joining
 * happens on its own once X is linked: the server creates the profile, binds the stored referral
 * code once and credits "Link X".
 */
import { useDegen, useSession, useWallet } from '@degen/react';
import { AddressLabel, Badge, Button, NotchedCard } from '@degen/ui';
import { useEffect, useRef, type ReactNode } from 'react';
import { useJoin } from '../lib/hooks.ts';
import { xStartUrl, cleanUrl } from '../lib/launch.ts';
import { clearRef, readRef } from '../lib/ref.ts';
import { errorText, xResultText } from '../lib/words.ts';
import { useOpenConnect } from './QuestsShell.tsx';

type StepState = 'done' | 'now' | 'locked';

const TONE: Record<StepState, { tone: 'up' | 'chem' | 'olive'; text: string }> = {
  done: { tone: 'up', text: 'DONE' },
  now: { tone: 'chem', text: 'NOW' },
  locked: { tone: 'olive', text: 'LOCKED' },
};

function Step({
  n,
  title,
  state,
  children,
}: {
  n: number;
  title: string;
  state: StepState;
  children?: ReactNode;
}) {
  return (
    <li data-testid={`gate-${n}`} data-state={state} className="qs-gate__step">
      <span className="dg-mono text-12 text-bone-faint">0{n}</span>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <h3 className="text-16 font-semibold text-bone">{title}</h3>
          <Badge tone={TONE[state].tone}>{TONE[state].text}</Badge>
        </div>
        {children && <div className="pt-2 text-14 text-bone-dim">{children}</div>}
      </div>
    </li>
  );
}

export interface GateProps {
  /** joined: the server already has a profile for the session address */
  joined: boolean;
  /** the `?x=` result read at load */
  xResult: { result: string; reason: string | null } | null;
}

export function Gate({ joined, xResult }: GateProps) {
  const wallet = useWallet();
  const session = useSession();
  const { api } = useDegen();
  const openConnect = useOpenConnect();
  const join = useJoin();
  const tried = useRef<string | null>(null);

  const signedIn = !!session.session && (!wallet.address || session.matchesWallet);
  const xLinked = signedIn && !!session.session?.x;
  const address = session.session?.address ?? null;

  useEffect(() => {
    if (!xLinked || joined || !address || tried.current === address || join.isPending) return;
    tried.current = address;
    join.mutate(readRef(), { onSuccess: () => clearRef() });
  }, [xLinked, joined, address, join]);

  if (joined && signedIn) return null;

  const s1: StepState = wallet.address || session.session ? 'done' : 'now';
  const s2: StepState = s1 !== 'done' ? 'locked' : signedIn ? 'done' : 'now';
  const s3: StepState = s2 !== 'done' ? 'locked' : xLinked ? 'done' : 'now';
  const x = xResult ? xResultText(xResult.result, xResult.reason) : null;

  return (
    <NotchedCard strong title="Join the campaign" marking="UNIT-17" data-testid="gate">
      <ol className="flex flex-col gap-4">
        <Step n={1} title="Connect a wallet" state={s1}>
          {s1 === 'now' ? (
            <Button
              variant="primary"
              onClick={openConnect}
              loading={wallet.status === 'connecting'}
            >
              Connect wallet
            </Button>
          ) : wallet.address ? (
            <AddressLabel address={wallet.address} name={wallet.name} />
          ) : null}
        </Step>
        <Step n={2} title="Sign in" state={s2}>
          {s2 === 'now' && (
            <>
              <p className="pb-2">Your wallet signs a message. No transaction, no fee.</p>
              {session.session && !session.matchesWallet && (
                <p className="pb-2 text-wait">You are signed in with another address.</p>
              )}
              <Button
                variant="primary"
                loading={session.isSigningIn}
                onClick={() => void session.signIn().catch(() => undefined)}
              >
                Sign in
              </Button>
              {session.error && !session.isSigningIn && (
                <p className="pt-2 text-down" role="alert">
                  {errorText(session.error)}
                </p>
              )}
            </>
          )}
        </Step>
        <Step n={3} title="Link X" state={s3}>
          {s3 === 'now' && (
            <>
              <p className="pb-2">
                One X account per address. Referrals count for X accounts 30+ days old.
              </p>
              <Button
                variant="primary"
                onClick={() =>
                  window.location.assign(xStartUrl(api.xLinkUrl(), cleanUrl(window.location.href)))
                }
              >
                Link X
              </Button>
            </>
          )}
          {s3 === 'done' && session.session?.x && (
            <span>Linked @{session.session.x.handle.replace(/[^A-Za-z0-9_]/g, '')}</span>
          )}
          {x && (
            <p
              className={`pt-2 ${x.ok ? 'text-up' : 'text-down'}`}
              role={x.ok ? undefined : 'alert'}
            >
              {x.text}
            </p>
          )}
        </Step>
        {xLinked && !joined && (
          <li className="qs-gate__step" data-testid="gate-join">
            <span className="dg-mono text-12 text-bone-faint">04</span>
            <div className="flex-1 text-14 text-bone-dim">
              {join.isPending ? (
                <span>Joining…</span>
              ) : join.error ? (
                <>
                  <p className="text-down" role="alert">
                    {errorText(join.error)}
                  </p>
                  <Button
                    className="mt-2"
                    variant="secondary"
                    onClick={() => join.mutate(readRef())}
                  >
                    Try again
                  </Button>
                </>
              ) : (
                <span>Joining…</span>
              )}
            </div>
          </li>
        )}
      </ol>
    </NotchedCard>
  );
}
