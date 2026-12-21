/**
 * Design tokens «MAW» (03 §2–§7) as JS values.
 *
 * `src/styles/tokens.css` (and `theme-ink.css`) is what the DOM uses; this module mirrors it for
 * places that cannot read CSS variables: satori OG images, the brand export, canvas art and
 * `<meta name="theme-color">`. `test/tokens.test.ts` keeps them in sync and checks contrast.
 */

export const COLORS = {
  // surfaces: the cyan page and the frosted ice fills over it
  'mud-950': '#14B8E9',
  'mud-900': 'rgba(242,253,255,0.55)',
  'mud-850': 'rgba(242,253,255,0.72)',
  'mud-800': 'rgba(255,255,255,0.88)',
  line: 'rgba(4,22,31,0.14)',
  'line-strong': 'rgba(4,22,31,0.26)',
  // secondary brand: deep cyan drawings, ink-dim icons
  olive: '#0493C7',
  khaki: '#06384D',
  // text: ink
  bone: '#04161F',
  'bone-dim': '#06384D',
  'bone-faint': '#08405A',
  // the accent is ink; the light is white
  chem: '#04161F',
  'chem-ink': '#F2FDFF',
  'chem-glow': 'rgba(255,255,255,0.6)',
  // semantic text (AA on the page and on glass)
  up: '#013F22',
  down: '#7A0B1F',
  wait: '#4F3000',
  // semantic fills: buttons, candles, bars, flashes
  'up-fill': '#12A150',
  'down-fill': '#F2555F',
  'wait-fill': '#F0B429',
  // the soft contact line under buttons
  stamp: 'rgba(4,22,31,0.16)',
} as const;

/** The dark «ink» variant (03 §2.3), mirrors `src/styles/theme-ink.css`. */
export const INK_COLORS = {
  'mud-950': '#04161F',
  'mud-900': '#071E2A',
  'mud-850': '#0A2635',
  'mud-800': '#0E3042',
  line: 'rgba(158,226,247,0.12)',
  'line-strong': 'rgba(158,226,247,0.24)',
  olive: '#0493C7',
  khaki: '#A7C6D2',
  bone: '#EAF9FD',
  'bone-dim': '#A7C6D2',
  'bone-faint': '#84A8B7',
  chem: '#3ED4FB',
  'chem-ink': '#04161F',
  'chem-glow': 'rgba(62,212,251,0.35)',
  up: '#3FD98A',
  down: '#FF6B7A',
  wait: '#F5B83D',
  'up-fill': '#3FD98A',
  'down-fill': '#FF6B7A',
  'wait-fill': '#F5B83D',
  stamp: 'rgba(0,0,0,0.4)',
} as const satisfies Record<keyof typeof COLORS, string>;

/** `glass` is the default cyan field; `ink` is the dark variant (`<html data-theme="ink">`). */
export type Theme = 'glass' | 'ink';

/** The palette of a theme, for canvas and SVG consumers. */
export function themeColors(theme: Theme = 'glass'): Record<ColorToken, string> {
  return theme === 'ink' ? INK_COLORS : COLORS;
}

export type ColorToken = keyof typeof COLORS;

/** The brand constants (03 §2.1) for the brand export, OG cards and canvas art. */
export const MAW_COLORS = {
  // the page and its cyans
  page: '#14B8E9',
  cyan: '#0AAFE0',
  'cyan-hi': '#3ED4FB',
  'cyan-deep': '#0493C7',
  // ink type and the white light
  ink: '#04161F',
  // the halftone field of the ink promo reel
  black: '#03080B',
  // the paper of the site's ink look: a pale sky, so white cards stand off it
  sky: '#B0E6FB',
  'ink-dim': '#06384D',
  'ink-faint': '#08405A',
  ice: '#F2FDFF',
  white: '#FFFFFF',
} as const;

/** Which CSS token each brand colour lands in (`tokens.css`). */
export const MAW_TOKEN_OF: Record<keyof typeof MAW_COLORS, string> = {
  page: 'mud-950',
  cyan: 'maw-cyan',
  'cyan-hi': 'maw-cyan-hi',
  'cyan-deep': 'maw-cyan-deep',
  ink: 'maw-ink',
  black: 'maw-black',
  sky: 'maw-sky',
  'ink-dim': 'bone-dim',
  'ink-faint': 'bone-faint',
  ice: 'maw-ice',
  white: 'maw-white',
};

/** Frosted glass fills for satori/SVG (the DOM uses --mud-900 / --maw-glass-edge). */
export const MAW_GLASS = {
  fill: 'rgba(242,253,255,.6)',
  edge: 'rgba(255,255,255,.8)',
} as const;

/** SVG mask luminance: black hides, white shows. Not brand colours. */
export const MASK_OFF = '#000000';

/** Grey mask level for an opacity 0–1. */
export function maskGrey(o: number): string {
  const v = Math.round(Math.max(0, Math.min(1, o)) * 255)
    .toString(16)
    .padStart(2, '0');
  return `#${v}${v}${v}`;
}

export const MAW_FONT_FAMILY = {
  display: "'Geist', system-ui, -apple-system, 'Segoe UI', sans-serif",
  ui: "'Geist', system-ui, -apple-system, 'Segoe UI', sans-serif",
  mono: "'Geist Mono', ui-monospace, 'SFMono-Regular', Menlo, monospace",
} as const;

/** Tracker palette for tracked-wallet labels (03 §2, P13). Index 0 = `--tag-1`. Stored with user
 *  data, so the values never change. */
export const TAG_COLORS = [
  '#C792EA',
  '#F78C6C',
  '#89DDFF',
  '#FFCB6B',
  '#A6ACCD',
  '#F07178',
  '#C3E88D',
  '#82AAFF',
] as const;

/** Geist for display and UI, Geist Mono for numbers (03 §3). */
export const FONT_FAMILY = MAW_FONT_FAMILY;

/** UI type scale, px (03 §3). */
export const TYPE_SCALE = [12, 13, 14, 16, 18, 22, 28, 36] as const;

/** Motion (03 §5). Durations in ms. */
export const MOTION = {
  micro: 120,
  panel: 180,
  sheet: 240,
  flash: 600,
  pulse: 2000,
  ease: 'cubic-bezier(.22,1,.36,1)',
  easeArray: [0.22, 1, 0.36, 1] as [number, number, number, number],
} as const;

/** Corner cut, px. The MAW look has none; kept at 0 for old call sites. */
export const NOTCH = 0;

/** Radii, px (03 §4). */
export const RADIUS = { sm: 8, input: 12, card: 20, panel: 24, pill: 999 } as const;

/** Density modes (03 §7): table row height and base text size, px. */
export const DENSITY = {
  dense: { rowHeight: 32, text: 13, control: 32 },
  comfort: { rowHeight: 48, text: 15, control: 44 },
} as const;
export type Density = keyof typeof DENSITY;

/**
 * A colour at `alpha` (0..1) as `rgba()`, for canvas consumers (charts). `#RRGGBB` gets the alpha;
 * an `rgba()` keeps its channels and multiplies its own alpha by `alpha`.
 */
export function withAlpha(color: string, alpha: number): string {
  const a = Math.min(1, Math.max(0, alpha));
  const m = /^#([0-9a-f]{6})$/i.exec(color);
  if (m?.[1]) {
    const n = Number.parseInt(m[1], 16);
    return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
  }
  const f = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*([\d.]+)\s*)?\)$/i.exec(color);
  if (f) {
    const own = f[4] === undefined ? 1 : Number(f[4]);
    return `rgba(${f[1]},${f[2]},${f[3]},${Math.round(own * a * 1000) / 1000})`;
  }
  throw new Error(`withAlpha: expected #RRGGBB or rgba(), got ${color}`);
}
