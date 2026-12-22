import { BadgeCheck, RotateCw, TriangleAlert } from 'lucide-react';
import type { CSSProperties, ElementType, HTMLAttributes, ReactNode } from 'react';
import { fnv1a } from '../lib/hash';
import { unbracket } from '../lib/label';
import { cn } from '../lib/cn';
import { Button } from './Button';

// ---------------------------------------------------------------------------------------------
// Badge

export type BadgeTone = 'chem' | 'wait' | 'khaki' | 'bone' | 'olive' | 'down' | 'up';

/** Standard badges (P07 §3). Tones respect 03 §2: up/down only for price, side and tx status. */
export const BADGES = {
  TESTNET: 'wait',
  SIM: 'khaki',
  DEMO: 'khaki',
  MOCK: 'wait',
  'ON CURVE': 'chem',
  BOOSTED: 'chem',
  GRADUATED: 'bone',
  BRIDGED: 'khaki',
  VERIFIED: 'bone',
  HIDDEN: 'wait',
} as const satisfies Record<string, BadgeTone>;

export type BadgeKind = keyof typeof BADGES;

const BADGE_TITLE: Partial<Record<BadgeKind, string>> = {
  TESTNET: 'Testnet: tokens have no value',
  SIM: 'Synthetic value from a fixed rate, not a market price',
  DEMO: 'Demo data, not from the network',
  MOCK: 'Mocked until the backing service ships',
  'ON CURVE': 'Trading on the bonding curve',
  BOOSTED: 'Paid testnet boost: shown in Top boosted, never counted in trending',
  GRADUATED: 'Curve sold out; liquidity moved to a Swap pool',
  BRIDGED: 'Bridged from another chain',
  VERIFIED: 'Curated list',
  HIDDEN: 'Hidden by moderators',
};

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  /** one of the standard badges; sets text, tone and title */
  kind?: BadgeKind;
  tone?: BadgeTone;
  children?: ReactNode;
}

export function Badge({ kind, tone, children, className, title, ...rest }: BadgeProps) {
  const t = tone ?? (kind ? BADGES[kind] : 'bone');
  return (
    <span
      className={cn('dg-badge', `dg-badge--${t}`, className)}
      title={title ?? (kind ? BADGE_TITLE[kind] : undefined)}
      {...rest}
    >
      {kind === 'VERIFIED' && <BadgeCheck size={11} strokeWidth={2} aria-hidden />}
      {children ?? kind}
    </span>
  );
}

// ---------------------------------------------------------------------------------------------
// Mono labels

export interface StencilLabelProps extends HTMLAttributes<HTMLSpanElement> {
  children: ReactNode;
  tone?: 'faint' | 'chem' | 'wait' | 'bone';
  /** live dot before the text */
  dot?: boolean;
}

/** Status label: mono 11px caps, 0.08em tracking, no brackets (03 §3). The name is historic. */
export function StencilLabel({
  children,
  tone = 'faint',
  dot,
  className,
  ...rest
}: StencilLabelProps) {
  return (
    <span className={cn('dg-stencil', `dg-stencil--${tone}`, className)} {...rest}>
      {dot && <LiveDot status={tone === 'wait' ? 'reconnecting' : 'live'} size="sm" />}
      {unbracket(children)}
    </span>
  );
}

/**
 * Eyebrow (03 §3): mono caps with an optional index ("01") and a short rule before the text.
 * Section heads, page heroes and card kickers use it.
 */
export function Eyebrow({
  children,
  index,
  className,
  as: Tag = 'span',
  ...rest
}: HTMLAttributes<HTMLElement> & { index?: string; as?: 'span' | 'p' | 'div' }) {
  return (
    <Tag className={cn('dg-eyebrow', className)} {...rest}>
      {index && <span className="dg-eyebrow__index">{index}</span>}
      {index && <span className="dg-eyebrow__rule" aria-hidden />}
      <span>{unbracket(children)}</span>
    </Tag>
  );
}

/**
 * Section head (03 §3): an eyebrow, a display title and an optional lead. The title level is
 * `h2` unless `as` says otherwise; `id` lets the section use `aria-labelledby`.
 */
export function SectionHead({
  index,
  mark,
  title,
  id,
  sub,
  as: H = 'h2',
  align = 'start',
  className,
  ...rest
}: Omit<HTMLAttributes<HTMLDivElement>, 'title'> & {
  index?: string;
  mark?: ReactNode;
  title: ReactNode;
  id?: string;
  sub?: ReactNode;
  as?: 'h1' | 'h2' | 'h3';
  align?: 'start' | 'center';
}) {
  return (
    <div className={cn('dg-sectionhead', `dg-sectionhead--${align}`, className)} {...rest}>
      {mark && <Eyebrow index={index}>{mark}</Eyebrow>}
      <H id={id} className="dg-sectionhead__title">
        {title}
      </H>
      {sub && <p className="dg-sectionhead__sub">{sub}</p>}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Live dot

export type LiveStatus = 'live' | 'reconnecting' | 'offline';

/** Green dot with a 2 s soft pulse while live; amber while reconnecting, grey offline (03 §5). */
export function LiveDot({
  status = 'live',
  size = 'md',
  label,
}: {
  status?: LiveStatus;
  size?: 'sm' | 'md';
  label?: string;
}) {
  return (
    <span
      className={cn('dg-livedot', `dg-livedot--${status}`, `dg-livedot--${size}`)}
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    />
  );
}

// ---------------------------------------------------------------------------------------------
// GlassCard (NotchedCard is its older name)

export interface NotchedCardProps extends Omit<HTMLAttributes<HTMLElement>, 'title'> {
  as?: ElementType;
  /** a denser glass fill for the block that holds attention (03 §4) */
  strong?: boolean;
  /** small mono label top-right, e.g. "LOT 0042" or "Live" */
  marking?: ReactNode;
  title?: ReactNode;
  /** right side of the header */
  actions?: ReactNode;
  /** remove inner padding (tables) */
  flush?: boolean;
}

/**
 * Frosted glass card (03 §4): ice fill, white 1px edge, inner highlight, soft shadow, 20px radius.
 * `GlassCard` and `NotchedCard` are the same component; new code uses `GlassCard`.
 */
export function GlassCard({
  as: Tag = 'section',
  strong,
  marking,
  title,
  actions,
  flush,
  className,
  children,
  ...rest
}: NotchedCardProps) {
  return (
    <Tag
      className={cn('dg-card', strong && 'dg-card--strong', flush && 'dg-card--flush', className)}
      {...rest}
    >
      {(title || actions || marking) && (
        <header className="dg-card__head">
          {title && <h3 className="dg-card__title">{title}</h3>}
          <div className="dg-card__actions">
            {actions}
            {marking && <span className="dg-mark">{unbracket(marking)}</span>}
          </div>
        </header>
      )}
      <div className="dg-card__body">{children}</div>
    </Tag>
  );
}

/** @deprecated The earlier name of {@link GlassCard}; kept so existing screens compile. */
export const NotchedCard = GlassCard;
export type GlassCardProps = NotchedCardProps;

// ---------------------------------------------------------------------------------------------
// Skeleton

export interface SkeletonProps {
  width?: number | string;
  height?: number | string;
  className?: string;
  style?: CSSProperties;
}

/** Loading placeholder; shimmer stops under reduced motion. */
export function Skeleton({ width = '100%', height = 14, className, style }: SkeletonProps) {
  return (
    <span
      className={cn('dg-skeleton', className)}
      style={{ width, height, ...style }}
      aria-hidden
    />
  );
}

export function SkeletonText({ lines = 3, className }: { lines?: number; className?: string }) {
  return (
    <span className={cn('dg-skeleton-text', className)} aria-hidden>
      {Array.from({ length: lines }, (_, i) => (
        <Skeleton key={i} width={i === lines - 1 ? '60%' : '100%'} />
      ))}
    </span>
  );
}

// ---------------------------------------------------------------------------------------------
// Empty / error states

/** Phrase bank for empty states (03 §9): plain and calm. */
export const EMPTY_PHRASES = [
  'Nothing here yet.',
  'Quiet for now. Waiting for the first trade.',
  'Nothing launched yet.',
  'Still syncing. One moment.',
] as const;

export interface EmptyStateProps {
  /** explicit phrase; otherwise one from the bank, picked by `seed` */
  phrase?: string;
  seed?: string;
  /** short instruction under the phrase, ≤ 20 words (03 §9) */
  hint?: ReactNode;
  action?: ReactNode;
  className?: string;
  compact?: boolean;
}

/** Empty state on fluted glass ribs (03 §4) with a phrase from the bank. */
export function EmptyState({
  phrase,
  seed = '',
  hint,
  action,
  className,
  compact,
}: EmptyStateProps) {
  const text = phrase ?? EMPTY_PHRASES[fnv1a(seed) % EMPTY_PHRASES.length];
  return (
    <div
      className={cn('dg-empty dg-crosses', compact && 'dg-empty--compact', className)}
      role="status"
    >
      <p className="dg-empty__phrase">{text}</p>
      {hint && <p className="dg-empty__hint">{hint}</p>}
      {action && <div className="dg-empty__action">{action}</div>}
    </div>
  );
}

export interface ErrorStateProps {
  title?: string;
  /** humanized error text (SDK `errors.humanize` or API message) */
  message?: ReactNode;
  onRetry?: () => void;
  retrying?: boolean;
  className?: string;
  compact?: boolean;
}

export function ErrorState({
  title = 'Could not load',
  message = 'Check your connection and try again.',
  onRetry,
  retrying,
  className,
  compact,
}: ErrorStateProps) {
  return (
    <div className={cn('dg-error-state', compact && 'dg-empty--compact', className)} role="alert">
      <span className="dg-error-state__icon" aria-hidden>
        <TriangleAlert size={18} strokeWidth={1.75} />
      </span>
      <p className="dg-error-state__title">{title}</p>
      <p className="dg-empty__hint">{message}</p>
      {onRetry && (
        <Button
          size="sm"
          variant="secondary"
          loading={retrying}
          onClick={onRetry}
          icon={<RotateCw size={14} strokeWidth={1.5} />}
        >
          Retry
        </Button>
      )}
    </div>
  );
}
