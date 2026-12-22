import { BRAND } from '@degen/config';
import type { ReactNode } from 'react';
import { insigniaSvg } from '../insignia/svg';
import { INSIGNIA, type InsigniaApp } from '../insignia/paths';
import { markSvg } from '../brand/mark';
import { compareDec, decToNumber } from '../lib/decimal';
import { cleanText } from '../lib/sanitize';
import { generateTopo } from '../lib/topo';
import { COLORS, MAW_COLORS, MAW_GLASS } from '../tokens';
import { flutedGlassSvg } from './maw';

export interface OgStat {
  label: string;
  value: string;
}

export interface OgInput {
  /** main line, e.g. token name; untrusted text is cleaned and clipped */
  title: string;
  subtitle?: string | null;
  /** app icon in the corner; omit for the network-wide card */
  insignia?: InsigniaApp | null;
  /** up to 4 stat blocks (values are pre-formatted strings) */
  stats?: OgStat[];
  /** status label under the app name, e.g. "ON CURVE" */
  tag?: string | null;
  /** kept for callers of the earlier card; the glass background needs no seed */
  seed?: string;
  /** mini chart top-right: closes as Dec strings, oldest first (2+ points); colour from the sign */
  spark?: string[] | null;
}

export const OG_WIDTH = 1200;
export const OG_HEIGHT = 630;

const dataUri = (svg: string) => `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;

export function topoSvg(
  seed: string,
  width: number,
  height: number,
  stroke: string = MAW_COLORS.white,
): string {
  const lines = generateTopo({ seed, width, height, cell: 14 });
  const paths = lines
    .map(
      (l) =>
        `<path d="${l.d}" stroke="${stroke}" stroke-opacity="${l.major ? 0.7 : 0.35}" stroke-width="${l.major ? 1.4 : 1}"/>`,
    )
    .join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}"><g fill="none" stroke-linejoin="round">${paths}</g></svg>`;
}

const label = (text: string) => cleanText(text, 28).toUpperCase();

export const OG_SPARK = { width: 420, height: 170 } as const;

/** Sparkline SVG for the OG card (display only: Dec → number at the drawing boundary). */
export function sparkSvg(closes: readonly string[]): string | null {
  const pts = closes.filter((c) => /^-?\d+(\.\d+)?$/.test(c)).slice(-240);
  if (pts.length < 2) return null;
  const first = pts[0] as string;
  const last = pts[pts.length - 1] as string;
  const stroke = compareDec(last, first) >= 0 ? COLORS['up-fill'] : COLORS['down-fill'];
  const vals = pts.map(decToNumber);
  const min = Math.min(...vals);
  const max = Math.max(...vals);
  const { width: w, height: h } = OG_SPARK;
  const pad = 6;
  const span = max - min || 1;
  const d = vals
    .map((v, i) => {
      const x = pad + (i / (vals.length - 1)) * (w - pad * 2);
      const y = max === min ? h / 2 : pad + (1 - (v - min) / span) * (h - pad * 2);
      return `${i === 0 ? 'M' : 'L'}${x.toFixed(1)} ${y.toFixed(1)}`;
    })
    .join(' ');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}"><path d="${d}" fill="none" stroke="${stroke}" stroke-width="4" stroke-linejoin="round" stroke-linecap="round"/></svg>`;
}

const SUBSCRIPT = /([\u2080-\u2089]+)/;

/**
 * Text with the Unicode subscript zero count of small prices (`0.0₅28`, 03 §6). The bundled latin
 * font subsets have no subscript glyphs, so the count is drawn as small regular digits instead.
 */
export function ogText(text: string, size: number): ReactNode {
  if (!SUBSCRIPT.test(text)) return text;
  return (
    <span style={{ display: 'flex', alignItems: 'flex-end' }}>
      {text.split(SUBSCRIPT).map((part, i) =>
        i % 2 === 1 ? (
          <span
            key={i}
            style={{ fontSize: Math.round(size * 0.6), marginBottom: -Math.round(size * 0.12) }}
          >
            {[...part].map((c) => String(c.charCodeAt(0) - 0x2080)).join('')}
          </span>
        ) : (
          <span key={i}>{part}</span>
        ),
      )}
    </span>
  );
}

/** Satori element tree of the 1200×630 OG card (flexbox subset only): fluted cyan glass, the
 *  ink testnet strip, the app icon on a glass tile, ink type in Geist, stats on glass. */
export function ogTemplate(input: OgInput): ReactNode {
  const title = cleanText(input.title, 48) || BRAND.name;
  const subtitle = cleanText(input.subtitle ?? '', 90);
  const stats = (input.stats ?? [])
    .slice(0, 4)
    .map((s) => ({ label: cleanText(s.label, 18), value: cleanText(s.value, 16) }));
  const app = input.insignia ?? null;
  const appLabel = app ? INSIGNIA[app].label : 'Chain';
  const spark = input.spark ? sparkSvg(input.spark) : null;
  const c = MAW_COLORS;
  return (
    <div
      style={{
        width: OG_WIDTH,
        height: OG_HEIGHT,
        display: 'flex',
        flexDirection: 'column',
        backgroundColor: c.page,
        color: c.ink,
        fontFamily: 'Geist',
        position: 'relative',
      }}
    >
      <img
        src={dataUri(flutedGlassSvg(OG_WIDTH, OG_HEIGHT))}
        width={OG_WIDTH}
        height={OG_HEIGHT}
        style={{ position: 'absolute', left: 0, top: 0 }}
      />
      {spark ? (
        <div
          style={{
            display: 'flex',
            position: 'absolute',
            right: 56,
            top: 104,
            padding: 16,
            borderRadius: 24,
            backgroundColor: MAW_GLASS.fill,
            border: `1px solid ${MAW_GLASS.edge}`,
          }}
        >
          <img src={dataUri(spark)} width={OG_SPARK.width} height={OG_SPARK.height} />
        </div>
      ) : null}
      <div
        style={{
          display: 'flex',
          position: 'relative',
          height: 44,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: c.ink,
          fontFamily: 'Geist Mono',
          fontSize: 18,
          letterSpacing: 1,
          color: c.ice,
        }}
      >
        <span style={{ color: c['cyan-hi'] }}>TESTNET</span>
        <span style={{ marginLeft: 16 }}>Tokens have no value</span>
      </div>
      <div
        style={{
          display: 'flex',
          position: 'relative',
          flexDirection: 'column',
          flexGrow: 1,
          padding: '44px 56px 40px',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center' }}>
          <div
            style={{
              display: 'flex',
              width: 88,
              height: 88,
              alignItems: 'center',
              justifyContent: 'center',
              borderRadius: 26,
              backgroundColor: MAW_GLASS.fill,
              border: `1px solid ${MAW_GLASS.edge}`,
            }}
          >
            <img
              src={dataUri(app ? insigniaSvg(app, { size: 56 }) : markSvg({ size: 56 }))}
              width={56}
              height={56}
            />
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', marginLeft: 24 }}>
            <span style={{ display: 'flex', fontSize: 40, letterSpacing: -1 }}>
              <span style={{ fontWeight: 600 }}>{BRAND.short}</span>
              <span style={{ marginLeft: 12, color: c['ink-dim'] }}>{appLabel}</span>
            </span>
            <span
              style={{
                fontFamily: 'Geist Mono',
                fontSize: 18,
                letterSpacing: 1.5,
                color: c['ink-dim'],
              }}
            >
              {label(input.tag ?? BRAND.name)}
            </span>
          </div>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', marginTop: 40, flexGrow: 1 }}>
          <span style={{ fontSize: 92, fontWeight: 600, lineHeight: 1, letterSpacing: -4 }}>
            {title}
          </span>
          {subtitle ? (
            <span
              style={{
                display: 'flex',
                fontSize: 34,
                color: c['ink-dim'],
                marginTop: 18,
              }}
            >
              {ogText(subtitle, 34)}
            </span>
          ) : null}
        </div>
        <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between' }}>
          <div style={{ display: 'flex' }}>
            {stats.map((st) => (
              <div
                key={st.label}
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  marginRight: 16,
                  padding: '14px 22px',
                  borderRadius: 20,
                  backgroundColor: MAW_GLASS.fill,
                  border: `1px solid ${MAW_GLASS.edge}`,
                }}
              >
                <span
                  style={{
                    fontFamily: 'Geist Mono',
                    fontSize: 16,
                    letterSpacing: 1.5,
                    color: c['ink-dim'],
                    textTransform: 'uppercase',
                  }}
                >
                  {st.label}
                </span>
                <span
                  style={{
                    display: 'flex',
                    fontFamily: 'Geist Mono',
                    fontSize: 38,
                    marginTop: 4,
                  }}
                >
                  {ogText(st.value, 38)}
                </span>
              </div>
            ))}
          </div>
          <span
            style={{
              fontFamily: 'Geist Mono',
              fontSize: 16,
              letterSpacing: 1,
              color: c['ink-dim'],
            }}
          >
            Testnet. Not financial advice.
          </span>
        </div>
      </div>
    </div>
  );
}
