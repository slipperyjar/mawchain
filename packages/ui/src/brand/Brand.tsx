import { useId, type SVGProps } from 'react';
import { BRAND } from '@degen/config';
import { cn } from '../lib/cn';
import { COIN } from './coin';
import { MARK } from './mark';
import { MASK_OFF } from '../tokens';
import { maskGrey, ringBand, rippleRings } from './maw-mark';
import { WORDMARK } from './wordmark.generated';

type SvgProps = Omit<SVGProps<SVGSVGElement>, 'children'>;

/** The MAW mark (03 §11): two filled triangles in currentColor. */
export function Mark({
  size = 28,
  title = BRAND.name,
  className,
  ...rest
}: SvgProps & { size?: number; title?: string | null }) {
  return (
    <svg
      viewBox={MARK.viewBox}
      width={size}
      height={size}
      className={cn('dg-mark-logo', className)}
      role={title ? 'img' : undefined}
      aria-label={title ?? undefined}
      aria-hidden={title ? undefined : true}
      focusable="false"
      {...rest}
    >
      <path fill="currentColor" transform={`scale(${MARK.scale})`} d={MARK.path} />
    </svg>
  );
}

/**
 * The mark inside its ripple (03 §11): rings at fixed distances that follow the mark's outline and
 * fade outwards, drawn through an SVG mask. Decorative: hidden from assistive tech. Ring colour is
 * `--ripple` (default white), the mark is `currentColor`; `box` widens the canvas around the mark
 * so the rings can run past its 200-unit box.
 */
export function MawRipple({
  rings = 12,
  start = 9,
  step = 13,
  width = 1.6,
  from = 0.9,
  to = 0.12,
  box = 100,
  mark = true,
  className,
  ...rest
}: SvgProps & {
  rings?: number;
  start?: number;
  step?: number;
  width?: number;
  from?: number;
  to?: number;
  box?: number;
  mark?: boolean;
}) {
  const id = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const list = rippleRings({ count: rings, start, step, from, to });
  return (
    <svg
      viewBox={`${-box} ${-box} ${2 * box} ${2 * box}`}
      className={cn('dg-ripple', className)}
      aria-hidden
      focusable="false"
      {...rest}
    >
      <defs>
        <mask
          id={`ripple-${id}`}
          maskUnits="userSpaceOnUse"
          x={-box}
          y={-box}
          width={2 * box}
          height={2 * box}
        >
          <rect x={-box} y={-box} width={2 * box} height={2 * box} fill={MASK_OFF} />
          <g transform={`scale(${MARK.scale})`} strokeLinejoin="round">
            {list.map((r) => {
              const { outer, inner } = ringBand(r, width);
              const g = maskGrey(r.o);
              return (
                <g key={r.d}>
                  <path d={MARK.path} fill={g} stroke={g} strokeWidth={outer} />
                  <path d={MARK.path} fill={MASK_OFF} stroke={MASK_OFF} strokeWidth={inner} />
                </g>
              );
            })}
          </g>
        </mask>
      </defs>
      <rect
        className="dg-ripple__rings"
        x={-box}
        y={-box}
        width={2 * box}
        height={2 * box}
        mask={`url(#ripple-${id})`}
      />
      {mark && (
        <path className="dg-ripple__mark" transform={`scale(${MARK.scale})`} d={MARK.path} />
      )}
    </svg>
  );
}

/**
 * Wordmark of `brand.short`, as outlines generated from Geist SemiBold by `pnpm brand:build`
 * (re-run after `pnpm rename`).
 */
export function Wordmark({
  height = 20,
  title = BRAND.name,
  className,
  ...rest
}: SvgProps & { height?: number; title?: string | null }) {
  const width = Math.round((WORDMARK.width / WORDMARK.height) * height * 100) / 100;
  return (
    <svg
      viewBox={WORDMARK.viewBox}
      width={width}
      height={height}
      fill="currentColor"
      className={cn('dg-wordmark', className)}
      role={title ? 'img' : undefined}
      aria-label={title ?? undefined}
      aria-hidden={title ? undefined : true}
      focusable="false"
      {...rest}
    >
      <path d={WORDMARK.d} />
    </svg>
  );
}

/** Mark + wordmark lockup. */
export function Lockup({ height = 24, className }: { height?: number; className?: string }) {
  return (
    <span className={cn('dg-lockup', className)} role="img" aria-label={BRAND.name}>
      <Mark size={height + 4} title={null} />
      <Wordmark height={Math.round(height * 0.72)} title={null} />
    </span>
  );
}

/** DEGEN coin glyph (mono). Use next to native amounts instead of a ticker emoji. */
export function CoinIcon({
  size = 14,
  title = null,
  className,
  ...rest
}: SvgProps & { size?: number; title?: string | null }) {
  return (
    <svg
      viewBox={COIN.viewBox}
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={COIN.stroke}
      strokeLinecap="round"
      className={cn('dg-coin', className)}
      role={title ? 'img' : undefined}
      aria-label={title ?? undefined}
      aria-hidden={title ? undefined : true}
      focusable="false"
      {...rest}
    >
      {COIN.paths.map((d) => (
        <path key={d} d={d} />
      ))}
      <path d={COIN.fill} fill="currentColor" stroke="none" />
    </svg>
  );
}
