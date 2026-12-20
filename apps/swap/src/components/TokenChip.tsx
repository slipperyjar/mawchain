/**
 * One token, drawn the same everywhere in Swap: the kit's `TokenLabel` (avatar, cleaned symbol,
 * short TA, VERIFIED / BRIDGED / HIDDEN badges) plus `ON CURVE`; the native coin gets its coin
 * mark instead of a camo avatar.
 */
import { Badge, CoinIcon, TokenLabel, cn } from '@degen/ui';
import { displaySymbol, type SwapToken } from '../lib/tokens.ts';

export interface TokenChipProps {
  token: SwapToken | null;
  size?: 'sm' | 'md' | 'lg';
  showName?: boolean;
  showTa?: boolean;
  badges?: boolean;
  className?: string;
}

const COIN_PX = { sm: 20, md: 32, lg: 44 } as const;

export function TokenChip({
  token,
  size = 'md',
  showName = false,
  showTa = false,
  badges = true,
  className,
}: TokenChipProps) {
  if (!token) return <span className={cn('text-bone-faint', className)}>—</span>;
  if (token.origin === 'native') {
    return (
      <span className={cn('dg-token', `dg-token--${size}`, className)}>
        <span
          className="inline-flex shrink-0 items-center justify-center text-bone"
          style={{ width: COIN_PX[size], height: COIN_PX[size] }}
        >
          <CoinIcon size={Math.round(COIN_PX[size] * 0.8)} />
        </span>
        <span className="dg-token__text">
          <span className="dg-token__line">
            <span className="dg-token__symbol">{displaySymbol(token)}</span>
            {showName && <span className="dg-token__name">{token.name}</span>}
          </span>
        </span>
      </span>
    );
  }
  return (
    <span className={cn('inline-flex min-w-0 items-center gap-2', className)}>
      <TokenLabel token={token} size={size} showName={showName} showTa={showTa} badges={badges} />
      {badges && token.status === 'curve' && <Badge kind="ON CURVE" />}
    </span>
  );
}
