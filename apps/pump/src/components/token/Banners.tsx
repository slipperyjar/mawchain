/**
 * Coin page banners: hidden by moderators (02 §11), lookalike of a verified ticker (P11 §5),
 * and the post-deploy "Deployed" seal with Share on X (P11 §2).
 */
import { links } from '@degen/sdk';
import { Button, LiveDot, NotchedCard, cleanText, shortAddress } from '@degen/ui';
import { AlertTriangle, EyeOff, Share2 } from 'lucide-react';
import type { LookalikeHit } from '../../lib/lookalike';
import { shareOnXUrl } from '../../lib/share';
import { LinkButton } from '../LinkButton';
import { Stamp } from '../Stamp';

export function HiddenBanner({ onShow }: { onShow: () => void }) {
  return (
    <NotchedCard strong>
      <div className="flex flex-wrap items-center justify-between gap-3" role="alert">
        <span className="flex items-center gap-2 text-14 text-wait">
          <EyeOff size={18} strokeWidth={1.5} aria-hidden />
          Hidden by moderators
        </span>
        <Button size="sm" variant="secondary" onClick={onShow}>
          Show anyway
        </Button>
      </div>
      <p className="m-0 mt-2 text-13 text-bone-dim">
        Moderation hides coins on this site only. The coin still exists and trades on chain.
      </p>
    </NotchedCard>
  );
}

export function LookalikeWarning({ hit }: { hit: LookalikeHit }) {
  const ref = hit.ref;
  const symbol = cleanText(ref.symbol, 12);
  return (
    <div
      role="alert"
      className="pump-glass flex flex-wrap items-start gap-3 border-wait bg-wait-soft p-card text-14 text-bone"
    >
      <AlertTriangle size={18} strokeWidth={1.5} className="mt-0.5 text-wait" aria-hidden />
      <p className="m-0 min-w-0 flex-1">
        This coin&apos;s {hit.field === 'symbol' ? 'ticker' : 'name'} looks like the verified{' '}
        <span className="font-mono">${symbol}</span>, but it is a different token. Check the address
        {ref.ta ? (
          <>
            : verified ${symbol} is{' '}
            <a href={links().pump.token(ref.ta)} className="font-mono">
              {shortAddress(ref.ta)}
            </a>
          </>
        ) : null}
        .
      </p>
    </div>
  );
}

export function DeployedBanner({
  ta,
  symbol,
  name,
  onDismiss,
}: {
  ta: string;
  symbol: string;
  name: string;
  onDismiss: () => void;
}) {
  return (
    <div className="pump-glass pump-chem-pulse flex flex-wrap items-center justify-between gap-4 bg-mud-850 p-card">
      <div className="flex flex-wrap items-center gap-4">
        <Stamp>Deployed</Stamp>
        <div className="grid gap-1">
          <span className="flex items-center gap-2 text-14 font-medium text-bone">
            <LiveDot size="sm" />
            Trading on the curve
          </span>
          <p className="m-0 text-14 text-bone-dim">
            ${cleanText(symbol, 12)} is live. Share the link so people can find it.
          </p>
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        <LinkButton
          href={shareOnXUrl({ ta, symbol: cleanText(symbol, 12), name: cleanText(name, 32) })}
          variant="primary"
          icon={<Share2 size={16} strokeWidth={1.5} />}
          external
        >
          Share on X
        </LinkButton>
        <Button variant="ghost" onClick={onDismiss}>
          Done
        </Button>
      </div>
    </div>
  );
}
