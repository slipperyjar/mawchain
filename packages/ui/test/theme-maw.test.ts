// @vitest-environment node
/**
 * MAW theme (03 §11): theme-maw.css and tokens.ts stay in sync, text stays readable on the cyan
 * page and on the frosted glass, and the theme stays scoped to <html data-theme="maw">.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { MAW_COLORS, MAW_TOKEN_OF, maskGrey } from '../src/tokens';

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');
const themeCss = read('../src/styles/theme-maw.css');
const componentCss = read('../src/styles/components/theme-maw.css');

/** `--name: value` pairs of one CSS file (hex and rgba only). */
function tokens(css: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const [, name, value] of css.matchAll(
    /--([a-z0-9-]+):\s*(#[0-9a-fA-F]{3,8}|rgba?\([^)]*\))/g,
  ))
    if (name && value) out.set(name, value.toLowerCase().replace(/\s+/g, ''));
  return out;
}

type Rgba = [number, number, number, number];

function parse(v: string): Rgba {
  const hex = /^#([0-9a-f]{6})$/i.exec(v);
  if (hex?.[1]) {
    const n = Number.parseInt(hex[1], 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255, 1];
  }
  const fn = /^rgba?\(([^)]+)\)$/.exec(v);
  if (!fn?.[1]) throw new Error(`unparsed colour ${v}`);
  const [r = 0, g = 0, b = 0, a = 1] = fn[1].split(',').map(Number);
  return [r, g, b, a];
}

/** `top` composited over an opaque `bottom`. */
function over(top: Rgba, bottom: Rgba): Rgba {
  const a = top[3];
  return [0, 1, 2].map((i) => (top[i] ?? 0) * a + (bottom[i] ?? 0) * (1 - a)).concat(1) as Rgba;
}

function luminance([r, g, b]: Rgba): number {
  const lin = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

/** Split a selector list on top-level commas only (not inside :not(…) or :where(…)). */
function splitSelectors(list: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = '';
  for (const ch of list) {
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if (ch === ',' && depth === 0) {
      out.push(cur.trim());
      cur = '';
    } else cur += ch;
  }
  out.push(cur.trim());
  return out.filter(Boolean);
}

function contrast(a: Rgba, b: Rgba): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

describe('MAW tokens (03 §11)', () => {
  const css = tokens(themeCss);

  it('tokens.ts MAW_COLORS mirrors theme-maw.css', () => {
    for (const [key, value] of Object.entries(MAW_COLORS)) {
      const token = MAW_TOKEN_OF[key as keyof typeof MAW_COLORS];
      expect(css.get(token), `--${token}`).toBe(value.toLowerCase());
    }
  });

  it('ink text passes WCAG AA on the page and on every glass fill', () => {
    const page = parse(MAW_COLORS.page);
    const grounds = {
      page,
      'glass 900': over(parse(css.get('mud-900') ?? ''), page),
      'glass 850': over(parse(css.get('mud-850') ?? ''), page),
      'glass 800': over(parse(css.get('mud-800') ?? ''), page),
    };
    const texts = {
      ink: parse(MAW_COLORS.ink),
      dim: parse(MAW_COLORS['ink-dim']),
      faint: parse(MAW_COLORS['ink-faint']),
      down: parse(css.get('down') ?? ''),
      up: parse(css.get('up') ?? ''),
      wait: parse(css.get('wait') ?? ''),
    };
    for (const [g, ground] of Object.entries(grounds))
      for (const [t, text] of Object.entries(texts))
        expect(contrast(text, ground), `${t} on ${g}`).toBeGreaterThanOrEqual(4.5);
  });

  it('light text on the ink strip and footer passes AA', () => {
    const ink = parse(MAW_COLORS.ink);
    expect(contrast(parse(MAW_COLORS.ice), ink)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(parse(MAW_COLORS['cyan-hi']), ink)).toBeGreaterThanOrEqual(4.5);
  });

  it('is scoped: every rule lives under the MAW root, so the other apps keep Trench Ops', () => {
    expect(themeCss).toMatch(/^:root\[data-theme='maw'\] \{/m);
    // every selector line of the component file starts with the MAW root or a MAW-only class
    const selectors = [
      ...componentCss.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/^([^\s@}][^{]*)\{/gm),
    ]
      .map((m) => (m[1] ?? '').trim())
      .flatMap(splitSelectors);
    expect(selectors.length).toBeGreaterThan(20);
    for (const sel of selectors)
      expect(sel, sel).toMatch(
        /^(:root\[data-theme='maw'\]|:where\(:root\[data-theme='maw'\]\)|\.dg-eyebrow|\.dg-ripple)/,
      );
  });

  it('mask greys run from black to white', () => {
    expect(maskGrey(0)).toBe('#000000');
    expect(maskGrey(1)).toBe('#ffffff');
    expect(maskGrey(0.5)).toBe('#808080');
    expect(maskGrey(2)).toBe('#ffffff');
  });
});
