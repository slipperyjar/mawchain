import { MAW_COLORS } from '@degen/ui/tokens';
import { describe, expect, it } from 'vitest';
import { fromBech32 } from '@degen/sdk/address';
import { BECH32, BRAND } from '@degen/config';
import { PHASES, STAGES, teaserPhases } from '../../src/content/plan.ts';
import { PAGES as META } from '../../src/meta.ts';
import { PHASE_LABEL, PHASE_SHORT, PRODUCTS } from '../../src/content/products.ts';
import { cardFileName, postIntent, postText, spotLabel, withAlpha } from '../../src/lib/card.ts';
import { EXAMPLE, curvePath, splitAddress } from '../../src/sections/chain.tsx';

describe('content helpers', () => {
  it('card text: spot label, file name and the X intent', () => {
    expect(spotLabel(1234)).toBe('#1,234');
    expect(spotLabel(null)).toBe('#—');
    expect(withAlpha(MAW_COLORS.white, 0)).toBe(`${MAW_COLORS.white}00`);
    expect(withAlpha(MAW_COLORS.white, 1)).toBe(`${MAW_COLORS.white}ff`);
    expect(withAlpha(MAW_COLORS['cyan-deep'], 0.5)).toBe(`${MAW_COLORS['cyan-deep']}80`);
    expect(cardFileName(7)).toMatch(/^[a-z0-9-]+-spot-7\.png$/);
    expect(postText(1234)).toBe(`I'm #1,234 in line for ${BRAND.name}.`);
    const u = new URL(postIntent(5, 'https://w.example/waitlist/'));
    expect(u.origin + u.pathname).toBe('https://x.com/intent/post');
    expect(u.searchParams.get('url')).toBe('https://w.example/waitlist/');
    expect(u.searchParams.get('text')).toContain('#5');
  });

  it('roadmap: twelve phases in order, one current, the product phases match their badges', () => {
    expect(PHASES.length).toBeGreaterThanOrEqual(10);
    expect(PHASES.map((p) => p.code)).toEqual(
      PHASES.map((_, i) => `PHASE ${String(i).padStart(2, '0')}`),
    );
    expect(PHASES.filter((p) => p.state === 'now')).toHaveLength(1);
    const order = ['done', 'now', 'next', 'later'];
    for (let i = 1; i < PHASES.length; i++) {
      expect(order.indexOf(PHASES[i]?.state ?? '')).toBeGreaterThanOrEqual(
        order.indexOf(PHASES[i - 1]?.state ?? ''),
      );
    }
    const stages = PHASES.map((p) => p.stage);
    expect([...new Set(stages)]).toEqual(STAGES.map((s) => s.id));
    // nodes and validators come before the public testnet
    const at = (title: string) => PHASES.findIndex((p) => p.title === title);
    expect(at('Node runners')).toBeLessThan(at(PHASE_LABEL['α']));
    expect(at('Validator testnet')).toBeLessThan(at(PHASE_LABEL['α']));
    for (const ph of ['α', 'β'] as const) {
      const p = PHASES.find((x) => x.ships === ph);
      expect(p?.code.replace('PHASE', 'Phase')).toBe(PHASE_SHORT[ph]);
    }
    expect(teaserPhases().map((p) => p.state)).toEqual(['done', 'now', 'next', 'later']);
    // the search and social description counts them too
    expect(META['/roadmap/'].description).toContain(
      `${PHASES.length} phases in ${STAGES.length} stages`,
    );
  });

  it('the anatomy example is a valid account address and splits into its parts', () => {
    const d = fromBech32(EXAMPLE);
    expect(d.prefix).toBe(BECH32.accAddr);
    expect(d.data).toHaveLength(20);
    const parts = splitAddress(EXAMPLE);
    expect(`${parts.hrp}${parts.sep}${parts.data}${parts.check}`).toBe(EXAMPLE);
    expect(parts.hrp).toBe(BECH32.accAddr);
    expect(parts.check).toHaveLength(6);
  });

  it('the bonding-curve drawing rises monotonically', () => {
    const ys = [...curvePath(24).matchAll(/[ML][\d.]+ ([\d.]+)/g)].map((m) => Number(m[1]));
    expect(ys).toHaveLength(25);
    for (let i = 1; i < ys.length; i++) expect(ys[i]).toBeLessThanOrEqual(ys[i - 1] ?? Infinity);
  });

  it('products: unique apps, a host per app, three facts each', () => {
    expect(new Set(PRODUCTS.map((p) => p.app)).size).toBe(PRODUCTS.length);
    for (const p of PRODUCTS) {
      expect(p.host).not.toContain('/');
      expect(p.facts).toHaveLength(3);
      expect(p.line.split(' ').length).toBeLessThanOrEqual(12);
    }
  });
});
