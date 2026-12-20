/** The standing warning of the trading wallets (P13 §1). */
import { TriangleAlert } from 'lucide-react';
import { cn } from '@degen/ui';

export const HOT_WALLET_TEXT = 'Hot wallet in this browser. Keep only what you trade.';

export function HotWalletNote({ className }: { className?: string }) {
  return (
    <p
      role="note"
      className={cn(
        'flex items-start gap-2 border border-wait bg-wait-soft px-3 py-2 text-13 text-wait',
        className,
      )}
    >
      <TriangleAlert size={16} strokeWidth={1.5} aria-hidden className="mt-0.5 shrink-0" />
      <span>{HOT_WALLET_TEXT}</span>
    </p>
  );
}
