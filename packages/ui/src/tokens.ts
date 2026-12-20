/**
 * Design tokens «Trench Ops» (03 §2–§7) as JS values.
 *
 * `src/styles/tokens.css` is what the DOM uses; this module mirrors it for places that cannot read
 * CSS variables: the Lightweight Charts theme (canvas), satori OG images and the brand export.
 * `test/tokens.test.ts` keeps both files in sync.
 */

export const COLORS = {
  // mud — backgrounds and surfaces
  'mud-950': '#0A0B08',
  'mud-900': '#10120D',
  'mud-850': '#161912',
  'mud-800': '#1D2018',
  line: '#2A2E22',
  'line-strong': '#3A3F2F',
  // crate — secondary brand
  olive: '#59603C',
  khaki: '#A39E7A',
  // bone — text
  bone: '#ECE6D2',
  'bone-dim': '#B4AE97',
  'bone-faint': '#87826D',
  // chemlight — the only accent
  chem: '#4C8DFF',
  'chem-ink': '#0A1A3A',
  'chem-glow': 'rgba(76,141,255,.35)',
  // semantic — meaning only
  up: '#3FD07F',
  down: '#FF5260',
  wait: '#E9B23C',
  // hard «stamp» shadow under buttons (03 §4)
  stamp: '#000000',
} as const;

export type ColorToken = keyof typeof COLORS;

/**
 * MAW theme (03 §11) for places that cannot read CSS variables (brand export, OG). Mirrors
 * `src/styles/theme-maw.css`; `test/theme-maw.test.ts` keeps them in sync.
 */
export const MAW_COLORS = {
  // the page and its cyans
  page: '#14B8E9',
  cyan: '#0AAFE0',
  'cyan-hi': '#3ED4FB',
  'cyan-deep': '#0493C7',
  // ink type and the white light
  ink: '#04161F',
  'ink-dim': '#06384D',
  'ink-faint': '#08405A',
  ice: '#F2FDFF',
  white: '#FFFFFF',
} as const;

/** Which theme token each MAW colour lands in (`theme-maw.css`). */
export const MAW_TOKEN_OF: Record<keyof typeof MAW_COLORS, string> = {
  page: 'mud-950',
  cyan: 'maw-cyan',
  'cyan-hi': 'maw-cyan-hi',
  'cyan-deep': 'maw-cyan-deep',
  ink: 'maw-ink',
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

/** Tracker palette for tracked-wallet labels (03 §2, P13). Index 0 = `--tag-1`. */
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

export const FONT_FAMILY = {
  display: "'Saira Stencil One', 'Barlow Semi Condensed', system-ui, sans-serif",
  ui: "'Barlow Semi Condensed', system-ui, -apple-system, 'Segoe UI', sans-serif",
  mono: "'Chivo Mono', ui-monospace, 'SFMono-Regular', Menlo, monospace",
} as const;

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

/** Crate corner cut, px (03 §4). */
export const NOTCH = 6;

/** Density modes (03 §7): table row height and base text size, px. */
export const DENSITY = {
  dense: { rowHeight: 32, text: 13, control: 32 },
  comfort: { rowHeight: 48, text: 15, control: 44 },
} as const;
export type Density = keyof typeof DENSITY;

/** `#RRGGBB` + alpha 0..1 → `rgba()` for canvas consumers (charts). */
export function withAlpha(hex: string, alpha: number): string {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!m?.[1]) throw new Error(`withAlpha: expected #RRGGBB, got ${hex}`);
  const n = Number.parseInt(m[1], 16);
  const a = Math.min(1, Math.max(0, alpha));
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}
