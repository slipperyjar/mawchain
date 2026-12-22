/**
 * A pool pair in the order people read it: the token first, the native coin second
 * (`PEPE / DEGEN`). Each side is resolved like everywhere else in Swap (`useTokenMeta`), so symbols
 * are cleaned and a hidden or unknown token never shows raw text.
 */
import { CoinIcon, TokenAvatar, cn } from '@degen/ui';
import { useTokenMeta } from '../hooks/useTokenMeta.ts';
import { displaySymbol, isNative, type SwapToken } from '../lib/tokens.ts';

function Avatar({ token, size }: { token: SwapToken | null; size: number }) {
  if (token && isNative(token.denom)) {
    return (
      <span
        className="inline-flex shrink-0 items-center justify-center rounded-full bg-mud-850 text-bone"
        style={{ width: size, height: size }}
      >
        <CoinIcon size={Math.round(size * 0.75)} />
      </span>
    );
  }
  return (
    <TokenAvatar
      seed={token?.ta ?? token?.denom ?? '?'}
      src={token?.image ?? null}
      alt={token ? displaySymbol(token) : ''}
      size={size}
    />
  );
}

export function orderedPair(denom0: string, denom1: string): [string, string] {
  return isNative(denom0) ? [denom1, denom0] : [denom0, denom1];
}

const AVATAR_PX = { sm: 22, md: 32, lg: 40 } as const;
const TEXT_CLASS = {
  sm: 'text-14 font-semibold',
  md: 'text-22 font-semibold tracking-tight',
  // lg sits inside a page title and takes its size from it
  lg: '',
} as const;

export function PairLabel({
  denom0,
  denom1,
  size = 'sm',
  live = false,
  className,
}: {
  denom0: string;
  denom1: string;
  size?: 'sm' | 'md' | 'lg';
  live?: boolean;
  className?: string;
}) {
  const [a, b] = orderedPair(denom0, denom1);
  const ta = useTokenMeta(a, { live });
  const tb = useTokenMeta(b, { live });
  const px = AVATAR_PX[size];
  return (
    <span className={cn('inline-flex min-w-0 items-center gap-2', className)}>
      <span className="inline-flex shrink-0 items-center">
        <Avatar token={ta.token} size={px} />
        <span className="-ml-2 inline-flex rounded-full ring-2 ring-mud-850">
          <Avatar token={tb.token} size={px} />
        </span>
      </span>
      <span className={cn('truncate text-bone', TEXT_CLASS[size])}>
        {ta.token ? displaySymbol(ta.token) : '…'}
        <span className="text-bone-faint"> / </span>
        {tb.token ? displaySymbol(tb.token) : '…'}
      </span>
    </span>
  );
}

/** Plain-text pair for toasts and titles. */
export function pairText(a: SwapToken | null, b: SwapToken | null): string {
  return `${a ? displaySymbol(a) : '…'} / ${b ? displaySymbol(b) : '…'}`;
}
