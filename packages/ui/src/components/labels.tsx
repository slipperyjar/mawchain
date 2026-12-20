import { CHAIN } from '@degen/config';
import type { Address, Token, TokenAddress } from '@degen/types';
import { Check, Copy } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { copyText } from '../lib/clipboard';
import { cn } from '../lib/cn';
import { shortAddress } from '../lib/format';
import { camoFor } from '../lib/identicon';
import { links } from '../lib/links';
import { cleanText, safeHttpUrl } from '../lib/sanitize';
import { playSound } from '../lib/sound';
import { Badge } from './feedback';
import { Tooltip } from './overlay';
import { toast } from './toast';

/** `anon` → `anon.degen` (01 §x/names: the TLD is implied and not stored on chain). */
export function displayName(name: string): string {
  const clean = cleanText(name, 40);
  return clean.includes('.') ? clean : `${clean}.${CHAIN.codename}`;
}

// ---------------------------------------------------------------------------------------------

export interface CopyButtonProps {
  value: string;
  /** accessible label, e.g. "Copy address" */
  label?: string;
  /** toast text */
  toastText?: string;
  size?: 'sm' | 'md';
  className?: string;
}

/** One-click copy: «Copied» toast, chem pulse around the icon, tick sound if enabled (03 §6). */
export function CopyButton({
  value,
  label = 'Copy',
  toastText = 'Copied',
  size = 'sm',
  className,
}: CopyButtonProps) {
  const [done, setDone] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );
  const onClick = async (e: MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const ok = await copyText(value);
    if (!ok) {
      toast.error('Copy failed', { description: 'Select the text and copy it manually.' });
      return;
    }
    playSound('tick');
    toast.success(toastText, { duration: 1600 });
    setDone(true);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setDone(false), 1200);
  };
  const px = size === 'sm' ? 13 : 16;
  return (
    <button
      type="button"
      className={cn('dg-copy', `dg-copy--${size}`, done && 'dg-copy--done', className)}
      aria-label={label}
      title={label}
      onClick={onClick}
    >
      {done ? <Check size={px} strokeWidth={2} /> : <Copy size={px} strokeWidth={1.5} />}
    </button>
  );
}

// ---------------------------------------------------------------------------------------------

export interface AddressLabelProps {
  address: Address | TokenAddress;
  /** registered name without or with TLD; shown instead of the address (03 §6) */
  name?: string | null;
  /** `ta` adds the TA marker on hover and links to the token page in Scan */
  kind?: 'address' | 'ta';
  /** link target; default: Scan; null = no link */
  href?: string | null;
  copy?: boolean;
  /** tracker colour token index 1..8 (P13) */
  tag?: number | null;
  /** prefix label (e.g. tracked-wallet label) */
  label?: ReactNode;
  className?: string;
}

/** Name or `maw1qx8k…k9p4`, copy, Scan link, full address in the tooltip (03 §6). */
export function AddressLabel({
  address,
  name,
  kind = 'address',
  href,
  copy = true,
  tag,
  label,
  className,
}: AddressLabelProps) {
  const text = name ? displayName(name) : shortAddress(address);
  const target =
    href === null
      ? null
      : (href ?? (kind === 'ta' ? links().scan.token(address) : links().scan.address(address)));
  const inner = (
    <span className={cn('dg-addr__text', name ? 'dg-addr__text--name' : 'dg-mono')}>
      {label && <span className="dg-addr__label">{label}</span>}
      {text}
    </span>
  );
  return (
    <span
      className={cn(
        'dg-addr',
        kind === 'ta' && 'dg-addr--ta',
        tag ? `dg-addr--tag dg-tag-${tag}` : undefined,
        className,
      )}
    >
      <Tooltip
        content={
          <span className="dg-mono dg-addr__tip">
            {kind === 'ta' && <span className="dg-addr__ta">TA</span>}
            {address}
          </span>
        }
      >
        {target ? (
          <a className="dg-addr__link" href={target} target="_blank" rel="noopener noreferrer">
            {inner}
          </a>
        ) : (
          inner
        )}
      </Tooltip>
      {kind === 'ta' && (
        <span className="dg-addr__ta-hover" aria-hidden>
          TA
        </span>
      )}
      {copy && (
        <CopyButton value={address} label={kind === 'ta' ? 'Copy token address' : 'Copy address'} />
      )}
    </span>
  );
}

// ---------------------------------------------------------------------------------------------

export interface EmojiAddressProps {
  /** the emoji form of an account address (SDK `toEmojiAddress`, 02 §8.1) */
  emoji: string;
  /**
   * `full` wraps all 22 emoji inline; `short` shows the first and last four, the full form in the
   * title; `grid` lays the 22 emoji out as tiles, 11 to a row, for Receive and onboarding.
   */
  display?: 'full' | 'short' | 'grid';
  copy?: boolean;
  className?: string;
  'data-testid'?: string;
}

/** The emoji of an emoji address, one entry per code point, spaces and variation selectors dropped. */
function emojiList(emoji: string): string[] {
  return [...emoji.replace(/[\s\uFE0E\uFE0F]/gu, '')];
}

/** First and last four emoji (same as SDK `shortEmojiAddress`). */
function shortEmoji(emoji: string): string {
  const list = emojiList(emoji);
  return list.length <= 9
    ? list.join('')
    : `${list.slice(0, 4).join('')}…${list.slice(-4).join('')}`;
}

/**
 * The emoji address (03 §6): the one place emoji appear in the UI. It sits next to the `maw1…`
 * address, never instead of it. Screen readers hear "Emoji address", not 22 emoji names. The
 * copy button always copies all 22 emoji, without separators, whatever the display.
 */
export function EmojiAddress({
  emoji,
  display = 'full',
  copy = true,
  className,
  'data-testid': testId,
}: EmojiAddressProps) {
  const list = emojiList(emoji);
  const value = list.join('');
  return (
    <span
      className={cn('dg-emoji-addr', `dg-emoji-addr--${display}`, className)}
      data-testid={testId}
    >
      {display === 'grid' ? (
        <span className="dg-emoji-addr__grid" role="img" aria-label="Emoji address" title={value}>
          {list.map((e, i) => (
            <span key={i} className="dg-emoji-addr__tile" aria-hidden>
              {e}
            </span>
          ))}
        </span>
      ) : (
        <span className="dg-emoji-addr__glyphs" role="img" aria-label="Emoji address" title={value}>
          {display === 'short' ? shortEmoji(value) : value}
        </span>
      )}
      {copy && (
        <CopyButton value={value} label="Copy emoji address" toastText="Emoji address copied" />
      )}
    </span>
  );
}

// ---------------------------------------------------------------------------------------------

export interface TokenAvatarProps {
  /** image URL (untrusted: only http(s) is loaded) */
  src?: string | null;
  /** TA (or denom) seeding the camo fallback */
  seed: string;
  /** accessible name, e.g. symbol */
  alt?: string;
  size?: number;
  className?: string;
}

/** Token image with a procedural camo identicon fallback from the TA. */
export function TokenAvatar({ src, seed, alt = '', size = 32, className }: TokenAvatarProps) {
  const url = safeHttpUrl(src);
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [url]);
  const camo = useMemo(() => camoFor(seed), [seed]);
  const style = { width: size, height: size };
  if (url && !failed) {
    return (
      <img
        src={url}
        alt={alt}
        width={size}
        height={size}
        loading="lazy"
        decoding="async"
        referrerPolicy="no-referrer"
        className={cn('dg-avatar', className)}
        style={style}
        onError={() => setFailed(true)}
      />
    );
  }
  return (
    <svg
      viewBox={`0 0 ${camo.size} ${camo.size}`}
      width={size}
      height={size}
      shapeRendering="crispEdges"
      className={cn('dg-avatar dg-avatar--camo', className)}
      style={style}
      role={alt ? 'img' : undefined}
      aria-label={alt || undefined}
      aria-hidden={alt ? undefined : true}
    >
      {camo.cells.map((c, i) => (
        <rect
          key={i}
          x={i % camo.size}
          y={Math.floor(i / camo.size)}
          width={1.02}
          height={1.02}
          fill={camo.colors[c]}
        />
      ))}
    </svg>
  );
}

// ---------------------------------------------------------------------------------------------

export type TokenLike = Pick<
  Token,
  'symbol' | 'name' | 'image' | 'origin' | 'hidden' | 'verified' | 'denom'
> & {
  ta: TokenAddress | null;
  status?: Token['status'];
};

export interface TokenLabelProps {
  token: TokenLike;
  size?: 'sm' | 'md' | 'lg';
  /** show the full name under the symbol */
  showName?: boolean;
  /** show the short TA with copy */
  showTa?: boolean;
  /** show origin / hidden / verified badges */
  badges?: boolean;
  /** makes the symbol a link (token page in the current app) */
  href?: string;
  className?: string;
}

const AVATAR_PX = { sm: 20, md: 32, lg: 44 } as const;

/** Avatar + symbol + short TA + badges. Name and symbol are untrusted and get cleaned. */
export function TokenLabel({
  token,
  size = 'md',
  showName = true,
  showTa = true,
  badges = true,
  href,
  className,
}: TokenLabelProps) {
  const symbol = cleanText(token.symbol, 12) || '???';
  const name = cleanText(token.name, 40);
  const bridged = token.origin === 'bridge' || token.origin === 'ibc';
  const sym = <span className="dg-token__symbol">{symbol}</span>;
  return (
    <span className={cn('dg-token', `dg-token--${size}`, className)}>
      <TokenAvatar src={token.image} seed={token.ta ?? token.denom} alt="" size={AVATAR_PX[size]} />
      <span className="dg-token__text">
        <span className="dg-token__line">
          {href ? (
            <a href={href} className="dg-token__link">
              {sym}
            </a>
          ) : (
            sym
          )}
          {showName && name && <span className="dg-token__name">{name}</span>}
          {badges && (
            <span className="dg-token__badges">
              {token.verified && <Badge kind="VERIFIED" />}
              {bridged && <Badge kind="BRIDGED" />}
              {token.hidden && <Badge kind="HIDDEN" />}
            </span>
          )}
        </span>
        {showTa && token.ta && size !== 'sm' && (
          <span className="dg-token__ta">
            <AddressLabel address={token.ta} kind="ta" />
          </span>
        )}
      </span>
    </span>
  );
}
