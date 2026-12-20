/**
 * Number display for the wallet: the `@degen/ui` formatters, rewritten into the number style the
 * user picked in Settings (1,234.5 / 1.234,5 / 1 234,5). Amounts stay BigInt until display.
 */
import { useQueries, useQuery } from '@tanstack/react-query';
import { DENOM } from '@degen/config';
import { useDegen } from '@degen/react';
import { taFromDenom } from '@degen/sdk';
import {
  CoinIcon,
  MINUS,
  Tooltip,
  baseToDec,
  cleanText,
  cn,
  formatAmount,
  formatFull,
  parseDec,
  type MonoValueProps,
} from '@degen/ui';
import type { NumberStyle } from '../settings.ts';
import { useView } from './context.tsx';

const NBSP = ' ';

/** Rewrites an `en` formatted number ("1,234.56") into the chosen style. */
export function styleNumber(text: string, style: NumberStyle): string {
  if (style === 'en') return text;
  const group = style === 'eu' ? '.' : NBSP;
  return text.replace(/[,.]/g, (c) => (c === ',' ? group : ','));
}

export function useNumberStyle(): NumberStyle {
  return useView().settings.numberStyle;
}

/** Signed Dec string → display with grouping, truncated to `maxFrac` digits. */
export function formatDec(dec: string, style: NumberStyle, maxFrac = 2): string {
  const p = parseDec(dec);
  if (!p) return '—';
  const int = p.int.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const frac = p.frac.slice(0, maxFrac).replace(/0+$/, '');
  const zero = /^0*$/.test(p.int) && frac === '';
  const sign = p.neg && !zero ? MINUS : '';
  return styleNumber(`${sign}${int}${frac ? `.${frac}` : ''}`, style);
}

export interface DenomMeta {
  denom: string;
  symbol: string;
  decimals: number;
  /** Token address for `t/…` denoms. */
  ta: string | null;
  /** Metadata is still loading (decimals unknown). */
  pending?: boolean;
}

const NATIVE: DenomMeta = {
  denom: DENOM.base,
  symbol: DENOM.display,
  decimals: DENOM.exponent,
  ta: null,
};

/** Symbol and decimals of a denom from the chain's token registry (cached). */
export function useDenomMeta(denom: string | null | undefined): DenomMeta | null {
  const { client } = useDegen();
  const ta = denom ? taFromDenom(denom) : null;
  const query = useQuery({
    queryKey: ['wallet', 'denom', denom ?? ''],
    queryFn: async (): Promise<DenomMeta> => {
      const t = await client.getToken(denom as string);
      if (!t)
        return { denom: denom as string, symbol: shortDenom(denom as string), decimals: 0, ta };
      return {
        denom: denom as string,
        symbol: cleanText(t.symbol) || '?',
        decimals: Number(t.decimals),
        ta,
      };
    },
    enabled: !!denom && denom !== DENOM.base,
    staleTime: Infinity,
  });
  if (!denom) return null;
  if (denom === DENOM.base) return NATIVE;
  return query.data ?? null;
}

/** Metadata of several denoms at once (token selects). Unknown ones fall back to the raw denom. */
export function useDenomMetas(denoms: readonly string[]): DenomMeta[] {
  const { client } = useDegen();
  const results = useQueries({
    queries: denoms.map((denom) => ({
      queryKey: ['wallet', 'denom', denom],
      queryFn: async (): Promise<DenomMeta> => {
        const ta = taFromDenom(denom);
        const t = await client.getToken(denom);
        if (!t) return { denom, symbol: shortDenom(denom), decimals: 0, ta };
        return { denom, symbol: cleanText(t.symbol) || '?', decimals: Number(t.decimals), ta };
      },
      enabled: denom !== DENOM.base,
      staleTime: Infinity,
    })),
  });
  return denoms.map((denom, i) =>
    denom === DENOM.base
      ? NATIVE
      : (results[i]?.data ?? {
          denom,
          symbol: shortDenom(denom),
          decimals: 0,
          ta: taFromDenom(denom),
          pending: true,
        }),
  );
}

export function shortDenom(denom: string): string {
  return denom.length > 14 ? `${denom.slice(0, 8)}…${denom.slice(-4)}` : denom;
}

export interface NumProps {
  /** Integer base units. */
  value: string | bigint | null | undefined;
  decimals: number;
  symbol?: string | null;
  /** Prefix with + for positive values (balance changes). */
  signed?: boolean;
  maxFrac?: number;
  tone?: MonoValueProps['tone'];
  className?: string;
}

/** Amount in base units → display in the user's number style; the exact value in a tooltip. */
export function Num({
  value,
  decimals,
  symbol = DENOM.display,
  signed,
  maxFrac,
  tone,
  className,
}: NumProps) {
  const style = useNumberStyle();
  if (value === null || value === undefined || value === '') {
    return <span className={cn('dg-mono dg-value dg-tone--faint', className)}>—</span>;
  }
  let raw: bigint;
  try {
    raw = typeof value === 'bigint' ? value : BigInt(value);
  } catch {
    return <span className={cn('dg-mono dg-value dg-tone--faint', className)}>—</span>;
  }
  const neg = raw < 0n;
  const abs = neg ? -raw : raw;
  const text = styleNumber(
    formatAmount(abs, decimals, maxFrac !== undefined ? { maxFrac } : {}),
    style,
  );
  const full = styleNumber(formatFull(baseToDec(abs, decimals), decimals), style);
  const sign = neg ? MINUS : signed && raw > 0n ? '+' : '';
  return (
    <Tooltip content={`${sign}${full}${symbol ? ` ${symbol}` : ''}`}>
      <span className={cn('dg-mono dg-value dg-amount', tone && `dg-tone--${tone}`, className)}>
        {symbol === DENOM.display && !signed && <CoinIcon size={13} className="dg-amount__coin" />}
        {sign}
        {text}
        {symbol && <span className="dg-unit">{symbol}</span>}
      </span>
    </Tooltip>
  );
}

/** Amount of any denom: looks up symbol and decimals. */
export function DenomAmount({
  denom,
  amount,
  signed,
  tone,
  className,
}: {
  denom: string;
  amount: string | bigint;
  signed?: boolean;
  tone?: MonoValueProps['tone'];
  className?: string;
}) {
  const meta = useDenomMeta(denom);
  return (
    <Num
      value={amount}
      decimals={meta?.decimals ?? 0}
      symbol={meta?.symbol ?? shortDenom(denom)}
      signed={signed}
      tone={tone}
      className={className}
    />
  );
}

/** Signed Dec (PnL in DEGEN) with up/down colour. */
export function DecValue({
  value,
  unit = DENOM.display,
  className,
}: {
  value: string;
  unit?: string;
  className?: string;
}) {
  const style = useNumberStyle();
  const p = parseDec(value);
  const zero = !p || (/^0*$/.test(p.int) && /^0*$/.test(p.frac));
  const tone = zero ? 'faint' : p?.neg ? 'down' : 'up';
  const text = formatDec(value, style, 2);
  return (
    <span className={cn('dg-mono dg-value', `dg-tone--${tone}`, className)}>
      {!zero && !p?.neg ? '+' : ''}
      {text}
      {unit && <span className="dg-unit">{unit}</span>}
    </span>
  );
}
