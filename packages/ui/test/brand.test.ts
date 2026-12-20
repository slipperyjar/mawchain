// @vitest-environment node
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { APP_PORTS, BRAND } from '@degen/config';
import { WORDMARK_FONT, buildWordmark, wordmarkText } from '../src/brand/wordmark-gen';
import { WORDMARK } from '../src/brand/wordmark.generated';
import { markSvg } from '../src/brand/mark';
import { INSIGNIA, SWITCHER_APPS } from '../src/insignia/paths';
import { insigniaSvg } from '../src/insignia/svg';
import { camoFor } from '../src/lib/identicon';
import { generateTopo } from '../src/lib/topo';
import { COLORS, TAG_COLORS } from '../src/tokens';

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');

function cssColors(css: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const [, name, value] of css.matchAll(
    /--([a-z0-9-]+):\s*(#[0-9a-fA-F]{3,8}|rgba?\([^)]*\))/g,
  )) {
    if (name && value) out.set(name, value.toLowerCase().replace(/\s+/g, ''));
  }
  return out;
}

const norm = (v: string) => v.toLowerCase().replace(/\s+/g, '').replace(/,\./g, ',0.');

describe('design tokens stay in sync (03 §2 ↔ tokens.css ↔ tokens.ts)', () => {
  const css = cssColors(read('../src/styles/tokens.css'));
  const spec = cssColors(read('../../../docs/knowledge/03-design-system.md'));

  it('tokens.css matches every colour in 03 §2', () => {
    expect(spec.size).toBeGreaterThan(20);
    for (const [name, value] of spec) {
      expect(css.get(name), `--${name}`).toBe(norm(value));
    }
  });

  it('tokens.ts mirrors tokens.css', () => {
    for (const [name, value] of Object.entries(COLORS)) {
      expect(norm(value), name).toBe(css.get(name));
    }
    TAG_COLORS.forEach((value, i) => expect(norm(value)).toBe(css.get(`tag-${i + 1}`)));
  });
});

describe('wordmark is generated from chain.json → brand.short', () => {
  it('matches a fresh build (run `pnpm brand:build` after `pnpm rename`)', () => {
    const font = readFileSync(fileURLToPath(new URL(`../fonts/${WORDMARK_FONT}`, import.meta.url)));
    const fresh = buildWordmark(
      font.buffer.slice(font.byteOffset, font.byteOffset + font.byteLength) as ArrayBuffer,
      wordmarkText(BRAND.short),
    );
    expect(WORDMARK.text).toBe(wordmarkText(BRAND.short));
    expect(fresh).toEqual({ ...WORDMARK });
    expect(WORDMARK.d).not.toMatch(/NaN|e[-+]/);
  });
});

describe('insignia and generative brand pieces', () => {
  it('every app (and the bot) has an insignia with valid paths', () => {
    for (const app of [...Object.keys(APP_PORTS), 'bot'] as Array<keyof typeof INSIGNIA>) {
      const glyph = INSIGNIA[app];
      expect(glyph, app).toBeDefined();
      expect(glyph.paths.length, app).toBeGreaterThan(0);
      const svg = insigniaSvg(app, { size: 24 });
      expect(svg).toMatch(/^<svg [^>]*viewBox="0 0 24 24"/);
      expect(svg).not.toMatch(/NaN|undefined/);
    }
    // every app is in the switcher except the pre-launch waitlist site, which retires at launch
    expect(new Set(SWITCHER_APPS)).toEqual(
      new Set(Object.keys(APP_PORTS).filter((a) => a !== 'waitlist')),
    );
  });

  it('mark SVG is self-contained', () => {
    expect(markSvg({ size: 64 })).toMatch(/^<svg [^>]*width="64"/);
  });

  it('camo avatars and topo lines are deterministic per seed', () => {
    expect(camoFor('maw1abc')).toEqual(camoFor('maw1abc'));
    expect(camoFor('maw1abc').cells).not.toEqual(camoFor('maw1abd').cells);
    const a = generateTopo({ seed: 'ta', width: 240, height: 120 });
    expect(a).toEqual(generateTopo({ seed: 'ta', width: 240, height: 120 }));
    expect(a.length).toBeGreaterThan(3);
    expect(a.some((l) => l.major)).toBe(true);
  });
});
