/** Honesty note, pause banner and faucet links (P14 §6). */
import { ExternalLink } from 'lucide-react';
import type { BridgeChain } from '@degen/config';
import { useWallet } from '@degen/react';
import { Eyebrow, NotchedCard, links } from '@degen/ui';
import { DEGEN_NAME, externalChains } from '../lib/networks.ts';
import { StateTag } from './PageHead.tsx';

export const HONESTY_TEXT =
  'Testnet bridge operated by a federated set of attesters. Do not send mainnet assets.';

export function HonestyNote({
  threshold,
  attesters,
}: {
  threshold: number | null;
  attesters: number | null;
}) {
  return (
    <div className="bridge-honesty" data-testid="honesty">
      <Eyebrow>Federated testnet bridge</Eyebrow>
      <p>{HONESTY_TEXT}</p>
      {threshold !== null && attesters !== null && attesters > 0 && (
        <p className="bridge-dim">
          A transfer needs {threshold} of {attesters} attester signatures. Limits and a circuit
          breaker cap the damage of a bad set.
        </p>
      )}
    </div>
  );
}

export function PauseBanner({ paused, where }: { paused: boolean; where: string | null }) {
  if (!paused) return null;
  return (
    <div role="status" className="bridge-banner" data-testid="paused">
      <StateTag tone="wait">Paused</StateTag>
      <span>
        {where ? `The bridge on ${where} is paused.` : 'The bridge is paused.'} Deposits and
        withdrawals wait until the operators unpause it. Funds in flight are safe to leave.
      </span>
    </div>
  );
}

/** Where to get test coins: external faucets from config, plus the Degen faucet for fees. */
export function FaucetLinks({ chains }: { chains?: BridgeChain[] }) {
  const { account } = useWallet();
  const list = chains ?? externalChains();
  const items = list.flatMap((c) =>
    c.faucets.map((f) => ({ key: `${c.id}:${f.url}`, chain: c.name, ...f })),
  );
  return (
    <NotchedCard title="Test coins" className="bridge-card">
      <p className="bridge-dim mb-3">
        Bridge only test coins. Get them from a public faucet, then deposit. Withdrawals pay a small{' '}
        {DEGEN_NAME} fee.
      </p>
      <ul className="grid gap-2">
        {items.map((f) => (
          <li key={f.key}>
            <a className="bridge-link" href={f.url} target="_blank" rel="noopener noreferrer">
              {f.chain}: {f.label} <ExternalLink size={12} strokeWidth={1.5} aria-hidden />
            </a>
          </li>
        ))}
        <li>
          <a className="bridge-link" href={links().faucet(account?.address)}>
            {DEGEN_NAME} faucet (fees on {DEGEN_NAME})
          </a>
        </li>
      </ul>
    </NotchedCard>
  );
}
