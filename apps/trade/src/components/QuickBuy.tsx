/**
 * "Buy {preset}" one-click button (P13 §2): the lightning icon is the kit's SVG, never an emoji.
 * Hover or focus pre-loads the token's curve or pools so the click quotes from memory.
 */
import { DENOM } from '@degen/config';
import { BoltIcon, Button, cn } from '@degen/ui';
import { useTradeActions, type TradeToken } from '../terminal/actions';
import type { TradeSource } from '../trade/engine';

export interface QuickBuyProps {
  token: TradeToken;
  /** DEGEN amount */
  preset: string;
  source: TradeSource;
  size?: 'sm' | 'md';
  className?: string;
  /** visible text (default: the preset) */
  text?: string;
}

export function QuickBuy({ token, preset, source, size = 'sm', className, text }: QuickBuyProps) {
  const { buy, prewarm } = useTradeActions();
  return (
    <Button
      variant="buy"
      size={size}
      className={cn('preset-btn relative z-10 dg-mono', className)}
      icon={<BoltIcon size={14} />}
      aria-label={`Buy ${preset} ${DENOM.display} of ${token.symbol}`}
      data-testid="quick-buy"
      onPointerEnter={() => prewarm(token.ta)}
      onFocus={() => prewarm(token.ta)}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        buy(token, preset, { source, t0: e.timeStamp });
      }}
    >
      {text ?? preset}
    </Button>
  );
}
