import { BRAND } from '@degen/config';
import type { ReactNode } from 'react';
import { insigniaSvg } from '../insignia/svg';
import { INSIGNIA, type InsigniaApp } from '../insignia/paths';
import { markSvg } from '../brand/mark';
import { compareDec, decToNumber } from '../lib/decimal';
import { cleanText } from '../lib/sanitize';
import { generateTopo } from '../lib/topo';
import { COLORS } from '../tokens';

export interface OgStat {
  label: string;
  value: string;
}

export interface OgInput {
  /** main line, e.g. token name; untrusted text is cleaned and clipped */
  title: string;
  subtitle?: string | null;
  /** app patch in the corner; omit for the network-wide card */
  insignia?: InsigniaApp | null;
  /** up to 4 stat blocks (values are pre-formatted strings) */
  stats?: OgStat[];
  /** stencil status mark, e.g. "ON CURVE" → `[ ON CURVE ]` */
  tag?: string | null;
  /** seed for the topo background (default: title) */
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
  stroke: string = COLORS['line-strong'],
): string {
  const lines = generateTopo({ seed, width, height, cell: 14 });
  const paths = lines
    .map(
      (l) =>
        `<path d="${l.d}" stroke="${l.major ? COLORS.olive : stroke}" stroke-width="${l.major ? 1.4 : 1}"/>`,
    )
    .join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}"><g fill="none" stroke-linejoin="round">${paths}</g></svg>`;
}

const mark = (text: string) => `[ ${cleanText(text, 28).toUpperCase()} ]`;

export const OG_SPARK = { width: 420, height: 170 } as const;

/** Sparkline SVG for the OG card (display only: Dec → number at the drawing boundary). */
export function sparkSvg(closes: readonly string[]): string | null {
  const pts = closes.filter((c) => /^-?\d+(\.\d+)?$/.test(c)).slice(-240);
  if (pts.length < 2) return null;
  const first = pts[0] as string;
  const last = pts[pts.length - 1] as string;
  const stroke = compareDec(last, first) >= 0 ? COLORS.up : COLORS.down;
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

/** Satori element tree of the 1200×630 OG card (flexbox subset only). */
export function ogTemplate(input: OgInput): ReactNode {
  const title = cleanText(input.title, 48) || BRAND.name;
  const subtitle = cleanText(input.subtitle ?? '', 90);
  const stats = (input.stats ?? [])
    .slice(0, 4)
    .map((s) => ({ label: cleanText(s.label, 18), value: cleanText(s.value, 16) }));
  const app = input.insignia ?? null;
  const appLabel = app ? INSIGNIA[app].label : BRAND.short;
  const spark = input.spark ? sparkSvg(input.spark) : null;
  return (
    <div
      style={{
        width: OG_WIDTH,
        height: OG_HEIGHT,
        display: 'flex',
        flexDirection: 'column',
        backgroundColor: COLORS['mud-950'],
        color: COLORS.bone,
        fontFamily: 'Barlow Semi Condensed',
        position: 'relative',
      }}
    >
      <img
        src={dataUri(topoSvg(input.seed ?? title, OG_WIDTH, OG_HEIGHT))}
        width={OG_WIDTH}
        height={OG_HEIGHT}
        style={{ position: 'absolute', left: 0, top: 0, opacity: 0.55 }}
      />
      {spark ? (
        <img
          src={dataUri(spark)}
          width={OG_SPARK.width}
          height={OG_SPARK.height}
          style={{ position: 'absolute', right: 56, top: 120 }}
        />
      ) : null}
      <div
        style={{
          display: 'flex',
          position: 'relative',
          height: 40,
          alignItems: 'center',
          paddingLeft: 56,
          paddingRight: 56,
          backgroundColor: COLORS['mud-900'],
          borderBottom: `1px solid ${COLORS.line}`,
          fontFamily: 'Chivo Mono',
          fontSize: 18,
          letterSpacing: 2,
          color: COLORS['bone-faint'],
        }}
      >
        <span style={{ color: COLORS.wait }}>[ TESTNET ]</span>
        <span style={{ marginLeft: 16 }}>TOKENS HAVE NO VALUE</span>
      </div>
      <div
        style={{
          display: 'flex',
          position: 'relative',
          flexDirection: 'column',
          flexGrow: 1,
          padding: '48px 56px 44px',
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
              backgroundColor: COLORS['mud-850'],
              border: `2px solid ${COLORS.olive}`,
            }}
          >
            <img
              src={dataUri(app ? insigniaSvg(app, { size: 60 }) : markSvg({ size: 60 }))}
              width={60}
              height={60}
            />
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', marginLeft: 24 }}>
            <span
              style={{
                fontFamily: 'Saira Stencil One',
                fontSize: 40,
                letterSpacing: 2,
                textTransform: 'uppercase',
              }}
            >
              {appLabel}
            </span>
            {input.tag ? (
              <span
                style={{
                  fontFamily: 'Chivo Mono',
                  fontSize: 18,
                  letterSpacing: 2,
                  color: COLORS.chem,
                }}
              >
                {mark(input.tag)}
              </span>
            ) : (
              <span
                style={{
                  fontFamily: 'Chivo Mono',
                  fontSize: 18,
                  letterSpacing: 2,
                  color: COLORS['bone-faint'],
                }}
              >
                {mark(BRAND.name)}
              </span>
            )}
          </div>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', marginTop: 44, flexGrow: 1 }}>
          <span style={{ fontSize: 88, fontWeight: 700, lineHeight: 1, letterSpacing: -1 }}>
            {title}
          </span>
          {subtitle ? (
            <span
              style={{
                display: 'flex',
                fontSize: 34,
                fontWeight: 500,
                color: COLORS['bone-dim'],
                marginTop: 16,
              }}
            >
              {ogText(subtitle, 34)}
            </span>
          ) : null}
        </div>
        <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between' }}>
          <div style={{ display: 'flex' }}>
            {stats.map((s) => (
              <div
                key={s.label}
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  marginRight: 48,
                  paddingLeft: 16,
                  borderLeft: `2px solid ${COLORS['line-strong']}`,
                }}
              >
                <span
                  style={{
                    fontFamily: 'Chivo Mono',
                    fontSize: 18,
                    letterSpacing: 2,
                    color: COLORS['bone-faint'],
                    textTransform: 'uppercase',
                  }}
                >
                  {s.label}
                </span>
                <span
                  style={{
                    display: 'flex',
                    fontFamily: 'Chivo Mono',
                    fontSize: 40,
                    fontWeight: 500,
                    marginTop: 4,
                  }}
                >
                  {ogText(s.value, 40)}
                </span>
              </div>
            ))}
          </div>
          <span
            style={{
              fontFamily: 'Chivo Mono',
              fontSize: 16,
              letterSpacing: 2,
              color: COLORS['bone-faint'],
            }}
          >
            TESTNET. NOT FINANCIAL ADVICE.
          </span>
        </div>
      </div>
    </div>
  );
}
