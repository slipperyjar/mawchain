// @vitest-environment node
/**
 * Design tokens (03 §2): 03 ↔ tokens.css / theme-ink.css ↔ tokens.ts stay in sync, every text
 * token passes WCAG AA on the page and on every glass fill in both themes, ink type passes on the
 * semantic fills, and the ink variant stays scoped to <html data-theme="ink">.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  COLORS,
  INK_COLORS,
  MAW_COLORS,
  MAW_TOKEN_OF,
  TAG_COLORS,
  maskGrey,
  themeColors,
  withAlpha,
} from '../src/tokens';

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');
const glassCss = read('../src/styles/tokens.css');
const inkCss = read('../src/styles/theme-ink.css');
const spec = read('../../../docs/knowledge/03-design-system.md');

const norm = (v: string) => v.toLowerCase().replace(/\s+/g, '').replace(/,\./g, ',0.');

/** `--name: value` pairs (hex and rgba only); the first rule block of the CSS when `firstBlock`. */
function tokens(css: string, firstBlock = false): Map<string, string> {
  const src = firstBlock ? css.slice(0, css.indexOf('}') + 1) : css;
  const out = new Map<string, string>();
  for (const [, name, value] of src.matchAll(
    /--([a-z0-9-]+):\s*(#[0-9a-fA-F]{3,8}|rgba?\([^)]*\))/g,
  ))
    if (name && value) out.set(name, norm(value));
  return out;
}

/** The css code block that follows a heading of 03. */
function specBlock(heading: string): string {
  const at = spec.indexOf(heading);
  expect(at, heading).toBeGreaterThan(-1);
  const start = spec.indexOf('```css', at);
  return spec.slice(start, spec.indexOf('```', start + 6));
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

function contrast(a: Rgba, b: Rgba): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

const TEXT = ['bone', 'bone-dim', 'bone-faint', 'up', 'down', 'wait'] as const;
const FILLS = ['up-fill', 'down-fill', 'wait-fill'] as const;

describe('tokens stay in sync (03 §2 ↔ CSS ↔ tokens.ts)', () => {
  const glass = tokens(glassCss, true);
  const ink = tokens(inkCss);

  it('tokens.css matches every colour of 03 §2.2', () => {
    const doc = tokens(specBlock('### §2.2'));
    expect(doc.size).toBeGreaterThan(25);
    for (const [name, value] of doc) expect(glass.get(name), `--${name}`).toBe(value);
  });

  it('theme-ink.css matches every colour of 03 §2.3', () => {
    const doc = tokens(specBlock('### §2.3'));
    expect(doc.size).toBeGreaterThan(18);
    for (const [name, value] of doc) expect(ink.get(name), `--${name}`).toBe(value);
  });

  it('COLORS mirrors tokens.css and INK_COLORS mirrors theme-ink.css', () => {
    for (const [name, value] of Object.entries(COLORS))
      expect(norm(value), name).toBe(glass.get(name));
    for (const [name, value] of Object.entries(INK_COLORS))
      expect(norm(value), `ink ${name}`).toBe(ink.get(name));
    TAG_COLORS.forEach((value, i) => expect(norm(value)).toBe(glass.get(`tag-${i + 1}`)));
    expect(themeColors('ink')).toBe(INK_COLORS);
    expect(themeColors()).toBe(COLORS);
  });

  it('MAW_COLORS (brand constants) mirror tokens.css', () => {
    for (const [key, value] of Object.entries(MAW_COLORS)) {
      const token = MAW_TOKEN_OF[key as keyof typeof MAW_COLORS];
      expect(glass.get(token), `--${token}`).toBe(norm(value));
    }
  });

  it('the tracker palette never changes (it is stored with user data)', () => {
    expect(TAG_COLORS).toEqual([
      '#C792EA',
      '#F78C6C',
      '#89DDFF',
      '#FFCB6B',
      '#A6ACCD',
      '#F07178',
      '#C3E88D',
      '#82AAFF',
    ]);
  });
});

describe('contrast (WCAG AA, 03 §2.4)', () => {
  it('glass: every text token passes on the page and on every glass fill, dense included', () => {
    const glass = tokens(glassCss, true);
    const dense = tokens(glassCss.slice(glassCss.indexOf("[data-density='dense']")));
    const page = parse(COLORS['mud-950']);
    const grounds: Record<string, Rgba> = { page };
    for (const g of ['mud-900', 'mud-850', 'mud-800']) {
      grounds[g] = over(parse(glass.get(g) ?? ''), page);
      grounds[`dense ${g}`] = over(parse(dense.get(g) ?? ''), page);
    }
    for (const [g, ground] of Object.entries(grounds))
      for (const t of TEXT)
        expect(contrast(parse(COLORS[t]), ground), `${t} on ${g}`).toBeGreaterThanOrEqual(4.5);
  });

  it('ink: every text token passes on every surface', () => {
    for (const g of ['mud-950', 'mud-900', 'mud-850', 'mud-800'] as const)
      for (const t of TEXT)
        expect(
          contrast(parse(INK_COLORS[t]), parse(INK_COLORS[g])),
          `${t} on ${g}`,
        ).toBeGreaterThanOrEqual(4.5);
  });

  it('text on the accent and ink type on the semantic fills pass, in both themes', () => {
    for (const P of [COLORS, INK_COLORS]) {
      expect(contrast(parse(P['chem-ink']), parse(P.chem))).toBeGreaterThanOrEqual(4.5);
      for (const f of FILLS)
        expect(contrast(parse(MAW_COLORS.ink), parse(P[f])), f).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('light type on the ink strip and footer passes', () => {
    const ink = parse(MAW_COLORS.ink);
    expect(contrast(parse(MAW_COLORS.ice), ink)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(parse(MAW_COLORS['cyan-hi']), ink)).toBeGreaterThanOrEqual(4.5);
  });
});

describe('theme structure', () => {
  it('glass is the default at :root and the ink variant is scoped', () => {
    expect(glassCss).toMatch(/^:root \{/m);
    const selectors = [...inkCss.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/^([^\s}][^{]*)\{/gm)];
    expect(selectors).toHaveLength(1);
    for (const m of selectors) {
      expect((m[1] ?? '').trim().replace(/\s+/g, ' ')).toBe(
        ":root[data-theme='ink'], :root[data-theme='dark']",
      );
    }
  });

  it('no stylesheet is scoped to the retired data-theme="maw" switch', () => {
    const index = read('../src/styles/index.css');
    expect(index).not.toMatch(/theme-maw/);
    expect(glassCss + inkCss).not.toMatch(/data-theme='maw'/);
  });

  it('the retired fonts are gone from the stylesheets', () => {
    const fonts = read('../src/styles/fonts.css');
    expect(fonts + glassCss).not.toMatch(/Barlow|Chivo|Saira/);
    expect(fonts).toMatch(/font-family: 'Geist';/);
    expect(fonts).toMatch(/font-family: 'Geist Mono';/);
  });
});

describe('helpers', () => {
  it('withAlpha takes hex and rgba', () => {
    expect(withAlpha('#04161F', 0.5)).toBe('rgba(4,22,31,0.5)');
    expect(withAlpha('rgba(4,22,31,0.14)', 0.5)).toBe('rgba(4,22,31,0.07)');
    expect(withAlpha('rgb(1,2,3)', 2)).toBe('rgba(1,2,3,1)');
    expect(() => withAlpha('var(--line)', 1)).toThrow();
  });

  it('mask greys run from black to white', () => {
    expect(maskGrey(0)).toBe('#000000');
    expect(maskGrey(1)).toBe('#ffffff');
    expect(maskGrey(0.5)).toBe('#808080');
    expect(maskGrey(2)).toBe('#ffffff');
  });
});
