/**
 * The two looks of the site (03 §11.5): the pre-paint script, the look store, the switch in the top
 * bar, and both backdrops in every prerendered hero.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MAW_COLORS } from '@degen/ui/tokens';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  boxesInView,
  cellSize,
  colorAlpha,
  hexToRgb,
  mergeRects,
  pixelRatio,
  textBlocks,
  textBox,
} from '../../src/lib/halftone.ts';
import {
  LOOK_EVENT,
  LOOK_KEY,
  applyLook,
  currentLook,
  parseLook,
  setLook,
  useLook,
} from '../../src/lib/look.ts';
import { PAGES, render as renderPage } from '../../src/server.tsx';
import { LookSwitch } from '../../src/shell/LookSwitch.tsx';

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');
const BOOT = read('../../public/look.js');
const HTML_FILES = [
  'index.html',
  '404.html',
  'chain/index.html',
  'ecosystem/index.html',
  'privacy/index.html',
  'roadmap/index.html',
  'waitlist/index.html',
];

/** The <head> of a page as the browser sees it before the scripts run. */
function resetHead() {
  const root = document.documentElement;
  root.setAttribute('data-theme', 'maw');
  root.setAttribute('data-look', 'glass');
  document.head.innerHTML =
    '<meta name="theme-color" content="glass-colour" data-glass="glass-colour" data-ink="ink-colour" />';
}

const meta = () => document.querySelector('meta[name="theme-color"]')?.getAttribute('content');
const boot = () => {
  new Function(BOOT)();
};

beforeEach(resetHead);
afterEach(resetHead);

describe('public/look.js (first paint)', () => {
  it('is glass with nothing saved', () => {
    boot();
    expect(document.documentElement.dataset.look).toBe('glass');
    expect(document.documentElement.dataset.theme).toBe('maw');
    expect(meta()).toBe('glass-colour');
  });

  it('puts a saved ink look on <html> and the browser chrome', () => {
    localStorage.setItem(LOOK_KEY, 'ink');
    boot();
    expect(document.documentElement.dataset.look).toBe('ink');
    expect(document.documentElement.dataset.theme).toBe('ink');
    expect(meta()).toBe('ink-colour');
  });

  it('takes ?look= over the saved look and remembers it', () => {
    localStorage.setItem(LOOK_KEY, 'glass');
    window.history.replaceState(null, '', '/chain/?look=ink');
    boot();
    expect(document.documentElement.dataset.look).toBe('ink');
    expect(localStorage.getItem(LOOK_KEY)).toBe('ink');
  });

  it('ignores unknown values', () => {
    localStorage.setItem(LOOK_KEY, '<script>');
    window.history.replaceState(null, '', '/?look=neon');
    boot();
    expect(document.documentElement.dataset.look).toBe('glass');
    expect(localStorage.getItem(LOOK_KEY)).toBe('<script>');
  });

  it.each(HTML_FILES)('%s loads it before the styles, with both chrome colours', (file) => {
    const html = read(`../../${file}`);
    const script = html.indexOf('<script src="/look.js"></script>');
    expect(script).toBeGreaterThan(html.indexOf('name="theme-color"'));
    expect(script).toBeLessThan(html.indexOf('<!--head-->'));
    expect(html).toMatch(
      /name="theme-color"[^>]*data-glass="#[0-9a-f]{6}"[^>]*data-ink="#[0-9a-f]{6}"/,
    );
    expect(html).toContain('data-look="glass"');
  });
});

describe('look store', () => {
  it('parses only the two looks', () => {
    expect(parseLook('ink')).toBe('ink');
    expect(parseLook('glass')).toBe('glass');
    expect(parseLook('dark')).toBeNull();
    expect(parseLook(undefined)).toBeNull();
  });

  it('applyLook sets the look, the @degen/ui theme and the chrome colour', () => {
    applyLook('ink');
    expect(currentLook()).toBe('ink');
    expect(document.documentElement.dataset.theme).toBe('ink');
    expect(meta()).toBe('ink-colour');
    applyLook('glass');
    expect(currentLook()).toBe('glass');
    expect(document.documentElement.dataset.theme).toBe('maw');
    expect(meta()).toBe('glass-colour');
  });

  it('setLook remembers the look and tells the page', () => {
    const heard = vi.fn();
    window.addEventListener(LOOK_EVENT, heard);
    setLook('ink');
    window.removeEventListener(LOOK_EVENT, heard);
    expect(heard).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem(LOOK_KEY)).toBe('ink');
  });

  it('useLook follows switches', () => {
    function Probe() {
      return <span data-testid="look">{useLook()}</span>;
    }
    render(<Probe />);
    expect(screen.getByTestId('look')).toHaveTextContent('glass');
    act(() => setLook('ink'));
    expect(screen.getByTestId('look')).toHaveTextContent('ink');
  });
});

describe('look switch', () => {
  it('switches the whole page to ink and back', async () => {
    const user = userEvent.setup();
    render(<LookSwitch />);
    const group = screen.getByRole('radiogroup', { name: 'Site look' });
    expect(group).toBeVisible();
    expect(screen.getByRole('radio', { name: 'Glass' })).toHaveAttribute('aria-checked', 'true');

    await user.click(screen.getByRole('radio', { name: 'Ink' }));
    expect(document.documentElement.dataset.look).toBe('ink');
    expect(document.documentElement.dataset.theme).toBe('ink');
    expect(localStorage.getItem(LOOK_KEY)).toBe('ink');
    expect(screen.getByRole('radio', { name: 'Ink' })).toHaveAttribute('aria-checked', 'true');

    await user.click(screen.getByRole('radio', { name: 'Glass' }));
    expect(document.documentElement.dataset.look).toBe('glass');
    expect(localStorage.getItem(LOOK_KEY)).toBe('glass');
  });
});

describe('prerendered heroes carry both looks', () => {
  const paths = Object.keys(PAGES) as Array<keyof typeof PAGES>;

  it.each(paths)(
    '%s has the glass and the halftone backdrop, the page print and the switch',
    (p) => {
      const html = renderPage(p);
      const glass = html.match(/class="dg-glass /g)?.length ?? 0;
      const ink = html.match(/<canvas[^>]*class="wl-ht /g)?.length ?? 0;
      expect(glass).toBeGreaterThan(0);
      expect(ink).toBe(glass);
      expect(html.match(/<canvas[^>]*class="wl-field"/g)?.length ?? 0).toBe(1);
      expect(html).toContain('aria-label="Site look"');
    },
  );
});

describe('halftone helpers', () => {
  it('keeps the dot pass within its pixel budget and at most 2x', () => {
    expect(pixelRatio(390, 800, 3)).toBe(2);
    expect(pixelRatio(1440, 900, 1)).toBe(1);
    const r = pixelRatio(3840, 2160, 2);
    expect(r).toBeGreaterThanOrEqual(1);
    expect(3840 * 2160 * r * r).toBeLessThanOrEqual(2_600_000 * 1.0001 + 3840 * 2160);
    expect(cellSize(390)).toBeLessThan(cellSize(1440));
  });

  it('reads brand constants as 0…1 channels', () => {
    expect(hexToRgb(MAW_COLORS.white)).toEqual([1, 1, 1]);
    const [r, g, b] = hexToRgb(MAW_COLORS.black);
    expect(Math.max(r, g, b)).toBeLessThan(0.05);
  });

  it('measures only the visible text, not the screen-reader copy', () => {
    const host = document.createElement('div');
    host.innerHTML =
      '<h1><span class="dg-sr-only">Hidden copy</span><span>Seen</span></h1><p>Lead</p>';
    document.body.append(host);
    const rects = new Map<string, DOMRect>([
      ['Hidden copy', new DOMRect(0, 0, 900, 40)],
      ['Seen', new DOMRect(100, 50, 200, 80)],
      ['Lead', new DOMRect(110, 140, 300, 20)],
    ]);
    // jsdom does no layout: give each text node the box a browser would
    const proto = Range.prototype as { getBoundingClientRect?: () => DOMRect };
    const had = Object.getOwnPropertyDescriptor(proto, 'getBoundingClientRect');
    proto.getBoundingClientRect = function (this: Range) {
      return rects.get(this.startContainer.textContent ?? '') ?? new DOMRect();
    };
    const box = textBox(host, new DOMRect(0, 0, 1000, 600));
    if (had) Object.defineProperty(proto, 'getBoundingClientRect', had);
    else delete proto.getBoundingClientRect;
    host.remove();
    // Seen + Lead: x 100…410, y 50…160
    expect(box).toEqual([255, 105, 155, 55]);
  });
});

describe('page print keep boxes', () => {
  // a colour as getComputedStyle reports it, from a brand constant
  const computed = (fn: 'rgb' | 'rgba', hex: string, alpha?: number) =>
    `${fn}(${hexToRgb(hex)
      .map((c) => Math.round(c * 255))
      .concat(alpha === undefined ? [] : [alpha])
      .join(', ')})`;

  it('reads the alpha of computed colours', () => {
    expect(colorAlpha('transparent')).toBe(0);
    expect(colorAlpha(computed('rgba', MAW_COLORS.black, 0))).toBe(0);
    expect(colorAlpha(computed('rgba', MAW_COLORS.black, 0.4))).toBe(0.4);
    expect(colorAlpha(computed('rgb', MAW_COLORS.black))).toBe(1);
    expect(colorAlpha('color(srgb 0.03 0.12 0.16 / 0.88)')).toBe(0.88);
    expect(colorAlpha('color(srgb 0.03 0.12 0.16 / 55%)')).toBe(0.55);
  });

  it('merges blocks that nearly touch and keeps apart the ones that do not', () => {
    const merged = mergeRects(
      [
        [0, 500, 100, 540],
        [0, 0, 300, 40],
        [0, 60, 200, 100],
      ],
      [40, 28],
    );
    expect(merged).toEqual([
      [0, 0, 300, 100],
      [0, 500, 100, 540],
    ]);
  });

  it('keeps the boxes near the view, in view px, and joins the closest past the cap', () => {
    const rects: Array<[number, number, number, number]> = [
      [0, 0, 100, 50],
      [0, 1000, 200, 1040],
      [0, 1100, 200, 1140],
      [0, 1400, 200, 1440],
      [0, 5000, 100, 5050],
    ];
    expect(boxesInView(rects, 1000, 800, 40, 8)).toEqual([
      [100, 20, 100, 20],
      [100, 120, 100, 20],
      [100, 420, 100, 20],
    ]);
    // capped at two: the two closest (1000…1040 and 1100…1140) become one
    expect(boxesInView(rects, 1000, 800, 40, 2)).toEqual([
      [100, 70, 100, 70],
      [100, 420, 100, 20],
    ]);
  });

  it('measures the words on the page, not those in a hero or on a card', () => {
    const host = document.createElement('main');
    host.innerHTML = [
      '<section class="wl-hero"><h1>Hero words</h1></section>',
      '<h2>Section <span>title</span></h2>',
      `<div style="background-color: ${computed('rgb', MAW_COLORS.black)}"><p>Card words</p></div>`,
      '<p>Far below</p>',
    ].join('');
    document.body.append(host);
    const rects = new Map<string, DOMRect>([
      ['Hero words', new DOMRect(0, 0, 900, 80)],
      ['Section ', new DOMRect(100, 900, 200, 50)],
      ['title', new DOMRect(300, 900, 120, 50)],
      ['Card words', new DOMRect(100, 1000, 400, 20)],
      ['Far below', new DOMRect(100, 1600, 300, 20)],
    ]);
    const proto = Range.prototype as { getBoundingClientRect?: () => DOMRect };
    const had = Object.getOwnPropertyDescriptor(proto, 'getBoundingClientRect');
    proto.getBoundingClientRect = function (this: Range) {
      return rects.get(this.startContainer.textContent ?? '') ?? new DOMRect();
    };
    const blocks = textBlocks([host], '.wl-hero', [40, 28]);
    if (had) Object.defineProperty(proto, 'getBoundingClientRect', had);
    else delete proto.getBoundingClientRect;
    host.remove();
    expect(blocks).toEqual([
      [100, 900, 420, 950],
      [100, 1600, 400, 1620],
    ]);
  });
});
