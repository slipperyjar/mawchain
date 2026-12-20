/**
 * Get started (P16 §1.4): four steps with live state for the connected user, laid out as glass
 * cards with a numbered marker. Check marks are SVG icons (no emoji in chrome, 03 §10).
 */
import { BRAND, DENOM } from '@degen/config';
import { TLD, formatAmount } from '@degen/sdk/core';
import {
  Badge,
  Button,
  SectionHead,
  links,
  useWalletAvailability,
  type BadgeTone,
} from '@degen/ui';
import { Check, CircleDashed, LoaderCircle } from 'lucide-react';
import { memo, type ReactNode } from 'react';
import {
  deriveSteps,
  useAddressProgress,
  type StepId,
  type StepState,
} from '../data/get-started.ts';
import { useHubWallet } from '../shell/HubShell.tsx';

const TEXT: Record<StepId, { title: string; body: string }> = {
  wallet: {
    title: 'Install wallet',
    body: `${BRAND.short} Wallet, or Keplr / Leap with the network added.`,
  },
  degen: {
    title: `Get test ${DENOM.display}`,
    body: 'Claim from the faucet. Test tokens have no value.',
  },
  coin: {
    title: 'Launch or buy a coin',
    body: 'Launch on a curve in one tx, or buy one that is live.',
  },
  name: {
    title: `Claim your ${TLD} name`,
    body: 'Your name replaces the address across every app.',
  },
};

const STATE_LABEL: Record<StepState, string> = {
  done: 'Done',
  current: 'Next',
  todo: 'Pending',
  checking: 'Checking',
};

const STATE_TONE: Record<StepState, BadgeTone> = {
  done: 'up',
  current: 'chem',
  todo: 'khaki',
  checking: 'khaki',
};

function StepMarker({ state, n }: { state: StepState; n: number }) {
  if (state === 'done') return <Check size={16} strokeWidth={2.25} aria-hidden />;
  if (state === 'checking')
    return <LoaderCircle size={16} strokeWidth={1.75} className="hub-spin" aria-hidden />;
  if (state === 'todo') return <CircleDashed size={16} strokeWidth={1.75} aria-hidden />;
  return <span aria-hidden>{n}</span>;
}

function Cta({
  href,
  children,
  primary,
}: {
  href: string;
  children: ReactNode;
  primary?: boolean;
}) {
  return (
    <a
      className={`dg-btn dg-btn--sm ${primary ? 'dg-btn--primary dg-btn--filled' : 'dg-btn--secondary'}`}
      href={href}
    >
      <span className="dg-btn__content">
        <span className="dg-btn__label">{children}</span>
      </span>
    </a>
  );
}

export const GetStarted = memo(function GetStarted() {
  const { state, openConnect } = useHubWallet();
  const avail = useWalletAvailability();
  const detected = avail.degen || avail.keplr || avail.leap;
  const progress = useAddressProgress(state.address);
  const steps = deriveSteps({
    walletDetected: detected,
    address: state.address,
    nativeBalance: progress.nativeBalance,
    hasCoinActivity: progress.hasCoinActivity,
    hasName: progress.hasName,
  });
  const connected = state.address !== null;

  const action = (id: StepId, s: StepState): ReactNode => {
    const primary = s === 'current';
    switch (id) {
      case 'wallet':
        if (!detected && !connected)
          return (
            <Cta href={links().wallet.home()} primary={primary}>
              Get {BRAND.short} Wallet
            </Cta>
          );
        if (!connected)
          return (
            <Button
              size="sm"
              variant="primary"
              onClick={openConnect}
              loading={state.status === 'connecting'}
            >
              Connect
            </Button>
          );
        return null;
      case 'degen':
        return (
          <Cta href={links().faucet(state.address ?? undefined)} primary={primary}>
            Open faucet
          </Cta>
        );
      case 'coin':
        return (
          <Cta href={links().pump.create()} primary={primary}>
            Launch coin
          </Cta>
        );
      case 'name':
        return (
          <Cta href={links().names()} primary={primary}>
            Claim name
          </Cta>
        );
    }
  };

  return (
    <section id="get-started" className="hub-section hub-start" aria-labelledby="start-title">
      <SectionHead
        id="start-title"
        index="02"
        mark="Get started"
        title="Four steps to your first coin"
        sub={
          connected
            ? 'Your progress updates live as you go.'
            : 'From zero to your first coin and name. Connect to track the steps live.'
        }
      />
      <ol className="hub-steps">
        {steps.map((s, i) => (
          <li
            key={s.id}
            className={`hub-step hub-step--${s.state}`}
            aria-current={s.state === 'current' ? 'step' : undefined}
          >
            <span className="hub-step__head">
              <span className="hub-step__marker">
                <StepMarker state={s.state} n={i + 1} />
              </span>
              <span className="hub-step__num">Step {i + 1}</span>
              <Badge tone={STATE_TONE[s.state]} className="hub-step__state">
                {STATE_LABEL[s.state]}
              </Badge>
            </span>
            <h3 className="hub-step__title">{TEXT[s.id].title}</h3>
            <p className="hub-step__body">
              {s.id === 'degen' &&
              connected &&
              progress.nativeBalance !== null &&
              s.state === 'done'
                ? `Balance: ${formatAmount(progress.nativeBalance, DENOM.exponent)} ${DENOM.display}`
                : TEXT[s.id].body}
            </p>
            <span className="hub-step__cta">{s.state !== 'done' && action(s.id, s.state)}</span>
          </li>
        ))}
      </ol>
    </section>
  );
});
