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
