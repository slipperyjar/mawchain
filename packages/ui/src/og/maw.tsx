/**
 * MAW brand cards (03 §11): fluted cyan glass with a white light behind it, the mark in its ripple
 * and ink type. Used for the default OG card, the waitlist OG card and the X kit in the brand
 * export. Satori elements + plain SVG strings; colours come from `MAW_COLORS`.
 */
import { BRAND } from '@degen/config';
import type { ReactNode } from 'react';
import { mawMarkSvg, rippleRings, rippleSvg, MAW_MARK_PATH } from '../brand/maw-mark';
import { cleanText } from '../lib/sanitize';
import { MAW_COLORS, MAW_GLASS } from '../tokens';

const dataUri = (svg: string) => `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;

export interface FlutedOptions {
  /** rib width in px */
  rib?: number;
  /** centre and radius of the white light, in px */
  light?: { x: number; y: number; r: number };
  /** strength of the light 0–1 */
  glow?: number;
}

/**
 * Fluted glass: vertical ribs, each lit on one edge and shaded on the other, over a cyan gradient,
 * with a soft white light that the ribs break into stripes.
 */
export function flutedGlassSvg(width: number, height: number, opts: FlutedOptions = {}): string {
  const rib = opts.rib ?? 26;
  const light = opts.light ?? {
    x: width * 0.72,
    y: height * 0.32,
    r: Math.max(width, height) * 0.55,
  };
  const glow = opts.glow ?? 0.85;
  const c = MAW_COLORS;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">` +
    `<defs>` +
    `<linearGradient id="g-base" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${c['cyan-hi']}"/><stop offset="0.55" stop-color="${c.page}"/><stop offset="1" stop-color="${c.cyan}"/></linearGradient>` +
    `<radialGradient id="g-light" cx="${light.x}" cy="${light.y}" r="${light.r}" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="${c.white}" stop-opacity="${glow}"/><stop offset="0.45" stop-color="${c.white}" stop-opacity="${glow * 0.35}"/><stop offset="1" stop-color="${c.white}" stop-opacity="0"/></radialGradient>` +
    `<linearGradient id="g-rib" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="${c.white}" stop-opacity="0.34"/><stop offset="0.18" stop-color="${c.white}" stop-opacity="0.06"/><stop offset="0.72" stop-color="${c['cyan-deep']}" stop-opacity="0.05"/><stop offset="1" stop-color="${c['cyan-deep']}" stop-opacity="0.22"/></linearGradient>` +
    `<pattern id="p-rib" width="${rib}" height="${height}" patternUnits="userSpaceOnUse"><rect width="${rib}" height="${height}" fill="url(#g-rib)"/></pattern>` +
    `</defs>` +
    `<rect width="${width}" height="${height}" fill="url(#g-base)"/>` +
    `<rect width="${width}" height="${height}" fill="url(#g-light)"/>` +
    `<rect width="${width}" height="${height}" fill="url(#p-rib)"/>` +
    `</svg>`
  );
}

/** The mark inside its ripple, transparent background, for placing on glass. */
export function rippleMarkSvg(size: number, opts: { rings?: number; box?: number } = {}): string {
  const box = opts.box ?? 200;
  const rings = rippleRings({ count: opts.rings ?? 14, start: 9, step: 13, from: 0.85, to: 0.06 });
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${-box} ${-box} ${2 * box} ${2 * box}" width="${size}" height="${size}">` +
    rippleSvg({ id: 'og-ripple', rings, width: 1.6, color: MAW_COLORS.white, scale: 0.92, box }) +
    `<path fill="${MAW_COLORS.ink}" transform="scale(0.92)" d="${MAW_MARK_PATH}"/>` +
    `</svg>`
  );
}

export interface MawOgInput {
  title: string;
  subtitle?: string | null;
  /** small mono line above the title */
  eyebrow?: string | null;
  /** up to 3 facts along the bottom */
  stats?: Array<{ label: string; value: string }>;
}

export const MAW_OG = { width: 1200, height: 630 } as const;

/** The 1200×630 card: glass on the right with the rippled mark, ink type on the left. */
export function mawOgTemplate(input: MawOgInput): ReactNode {
  const { width, height } = MAW_OG;
  const title = cleanText(input.title, 40);
  const subtitle = input.subtitle ? cleanText(input.subtitle, 110) : null;
  const eyebrow = input.eyebrow ? cleanText(input.eyebrow, 48).toUpperCase() : null;
  const stats = (input.stats ?? []).slice(0, 3);
  return (
    <div
      style={{
        width,
        height,
        display: 'flex',
        position: 'relative',
        backgroundColor: MAW_COLORS.page,
        color: MAW_COLORS.ink,
        fontFamily: 'Geist',
      }}
    >
      <img
        src={dataUri(flutedGlassSvg(width, height, { light: { x: 900, y: 220, r: 620 } }))}
        width={width}
        height={height}
        style={{ position: 'absolute', left: 0, top: 0 }}
      />
      <img
        src={dataUri(rippleMarkSvg(760))}
        width={760}
        height={760}
        style={{ position: 'absolute', left: 620, top: -65 }}
      />
      <div
        style={{
          position: 'relative',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          width: 720,
          height,
          boxSizing: 'border-box',
          padding: '64px 0 56px 72px',
        }}
      >
        <div style={{ display: 'flex', flexDirection: 'column' }}>
          {eyebrow && (
            <span
              style={{
                fontFamily: 'Geist Mono',
                fontSize: 22,
                letterSpacing: 3,
                color: MAW_COLORS['ink-dim'],
              }}
            >
              {eyebrow}
            </span>
          )}
          <span
            style={{
              fontSize: title.length > 12 ? 84 : 112,
              fontWeight: 600,
              letterSpacing: -4,
              lineHeight: 1,
              marginTop: 24,
            }}
          >
            {title}
          </span>
          {subtitle && (
            <span
              style={{
                fontSize: 30,
                lineHeight: 1.3,
                marginTop: 24,
                color: MAW_COLORS['ink-dim'],
                maxWidth: 600,
              }}
            >
              {subtitle}
            </span>
          )}
        </div>
        <div style={{ display: 'flex' }}>
          {stats.map((s) => (
            <div
              key={s.label}
              style={{
                display: 'flex',
                flexDirection: 'column',
                marginRight: 40,
                padding: '14px 20px',
                borderRadius: 16,
                backgroundColor: MAW_GLASS.fill,
                border: `1px solid ${MAW_GLASS.edge}`,
              }}
            >
              <span
                style={{
                  fontFamily: 'Geist Mono',
                  fontSize: 16,
                  letterSpacing: 2,
                  color: MAW_COLORS['ink-dim'],
                }}
              >
                {cleanText(s.label, 20).toUpperCase()}
              </span>
              <span style={{ fontFamily: 'Geist Mono', fontSize: 24, marginTop: 6 }}>
                {cleanText(s.value, 24)}
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/** Square avatar: the rippled mark on fluted glass (X crops it to a circle). */
export function mawAvatarSvg(size: number): string {
  return mawMarkSvg({
    size,
    background: MAW_COLORS.cyan,
    shape: 'square',
    rings: 10,
    ringColor: MAW_COLORS.white,
    scale: 0.5,
    title: BRAND.name,
  });
}
