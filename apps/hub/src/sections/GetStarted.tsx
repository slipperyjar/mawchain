/**
 * Get started (P16 §1.4): four steps with live state for the connected user. Check marks are SVG
 * icons (no emoji, 03 §10).
 */
import { DENOM } from '@degen/config';
import { TLD, formatAmount } from '@degen/sdk/core';
import { Button, links, useWalletAvailability } from '@degen/ui';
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
    body: 'Degen Wallet, or Keplr / Leap with the network added.',
  },
  degen: {
    title: `Get test ${DENOM.display}`,
    body: 'Claim from the faucet. Test tokens have no value.',
  },
  coin: {
    title: 'Deploy or ape a coin',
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

function StepIcon({ state }: { state: StepState }) {
  if (state === 'done') return <Check size={18} strokeWidth={2} aria-hidden />;
  if (state === 'checking')
    return <LoaderCircle size={18} strokeWidth={1.5} className="hub-spin" aria-hidden />;
  return <CircleDashed size={18} strokeWidth={1.5} aria-hidden />;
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
              Get Degen Wallet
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
            Deploy coin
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
      <header className="hub-section__head">
        <span className="dg-mark">UNIT-02</span>
        <h2 id="start-title" className="hub-section__title">
          Get started
        </h2>
        <p className="hub-section__lede">
          {connected
            ? 'Your progress updates live as you go.'
            : 'Four moves from zero to your first coin. Connect to track them live.'}
        </p>
      </header>
      <ol className="hub-steps">
        {steps.map((s, i) => (
          <li
            key={s.id}
            className={`hub-step hub-step--${s.state}`}
            aria-current={s.state === 'current' ? 'step' : undefined}
          >
            <span className="hub-step__num dg-mark" aria-hidden>
              STEP {i + 1}
            </span>
            <span className="hub-step__icon">
              <StepIcon state={s.state} />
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
            <span className="hub-step__state dg-mark">[ {STATE_LABEL[s.state]} ]</span>
            <span className="hub-step__cta">{s.state !== 'done' && action(s.id, s.state)}</span>
          </li>
        ))}
      </ol>
    </section>
  );
});
