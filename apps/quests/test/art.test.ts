/** Badge art (MAW, 03 §4): deterministic stripes, escaped titles, brand colours and faces only. */
import { MAW_COLORS } from '@degen/ui/tokens';
import { describe, expect, it } from 'vitest';
import { badgeMeta, badgeSvg, stripesOf } from '../netlify/lib/art.ts';

const BADGE = { id: 's1-first-coin', title: 'First coin', symbol: 'S1FC' };

describe('badge art', () => {
  it('derives five stripes from the id, the middle one ink', () => {
    const a = stripesOf(BADGE.id);
    expect(a).toHaveLength(5);
    expect(a[2]?.color).toBe(MAW_COLORS.ink);
    expect(stripesOf(BADGE.id)).toEqual(a);
    expect(stripesOf('s1-other')).not.toEqual(a);
    for (const s of a) expect(s.width).toBeGreaterThanOrEqual(2);
  });

  it('draws a 512 px MAW tile with the title and the soulbound line', () => {
    const svg = badgeSvg(BADGE);
    expect(svg).toMatch(/^<svg [^>]*viewBox="0 0 512 512"/);
    expect(svg).toContain(`fill="${MAW_COLORS.page}"`);
    expect(svg).toContain('>First coin</text>');
    expect(svg).toContain('S1FC · SOULBOUND · TESTNET');
    expect(svg).not.toMatch(/Saira|Chivo|Barlow|\[ /);
  });

  it('escapes the title and the symbol', () => {
    const svg = badgeSvg({ id: 'x', title: '<script>"a"&b', symbol: '<S>' });
    expect(svg).not.toContain('<script>');
    expect(svg).toContain('&lt;script&gt;&quot;a&quot;&amp;b');
    expect(svg).toContain('&lt;S&gt; · SOULBOUND');
  });

  it('metadata says no promised value', () => {
    const meta = badgeMeta(
      { ...BADGE, description: 'Deploy a coin.', season_id: 's1' },
      'https://example.test/x.svg',
    );
    expect(meta.description).toMatch(/No promised value\.$/);
    expect(meta.attributes).toContainEqual({ trait_type: 'Transferable', value: 'No' });
  });
});
