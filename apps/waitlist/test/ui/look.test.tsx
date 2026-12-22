/**
 * The two looks of the site (03 §11.5): the pre-paint script, the look store, the switch in the top
 * bar, the halftone backdrop in every prerendered hero and the print of each look.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MAW_COLORS } from '@degen/ui/tokens';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cellSize, hexToRgb, pixelRatio, printOf, textBox } from '../../src/lib/halftone.ts';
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
    // the ink look prints on paper: the light @degen/ui tokens stay
    expect(document.documentElement.dataset.theme).toBe('maw');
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

  it('applyLook sets the look and the chrome colour, and keeps the light theme', () => {
    applyLook('ink');
    expect(currentLook()).toBe('ink');
    expect(document.documentElement.dataset.theme).toBe('maw');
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
    expect(document.documentElement.dataset.theme).toBe('maw');
    expect(localStorage.getItem(LOOK_KEY)).toBe('ink');
    expect(screen.getByRole('radio', { name: 'Ink' })).toHaveAttribute('aria-checked', 'true');

    await user.click(screen.getByRole('radio', { name: 'Glass' }));
    expect(document.documentElement.dataset.look).toBe('glass');
    expect(localStorage.getItem(LOOK_KEY)).toBe('glass');
  });
});

describe('prerendered heroes print both looks', () => {
  const paths = Object.keys(PAGES) as Array<keyof typeof PAGES>;

  it.each(paths)('%s has a halftone backdrop, the page print and the switch', (p) => {
    const html = renderPage(p);
    // one canvas per hero and band prints the active look; the smooth CSS glass is gone
    expect(html.match(/<canvas[^>]*class="wl-ht /g)?.length ?? 0).toBeGreaterThan(0);
    expect(html).not.toContain('class="dg-glass');
    expect(html.match(/<canvas[^>]*class="wl-field"/g)?.length ?? 0).toBe(1);
    expect(html).toContain('aria-label="Site look"');
  });

  it.each(paths)('%s names its top picture for the ink page print', (p) => {
    const top = renderPage(p).match(
      /<canvas[^>]*class="wl-ht wl-ht--(\w+) wl-ht--(?:hero|page)"[^>]*data-scene="(\w+)" data-seed="(\d+)"/,
    );
    expect(top).not.toBeNull();
    expect(top?.[2]).toBe(top?.[1]);
    expect(['vortex', 'smoke', 'clouds']).toContain(top?.[2]);
  });
});

describe('the sheet under the home hero', () => {
  it('sets the manifesto between two printed edges', () => {
    const html = renderPage('/');
    expect(html.match(/<canvas[^>]*data-scene="edge"/g)?.length ?? 0).toBe(2);
    const sheet = html.indexOf('class="wl-sheet"');
    expect(sheet).toBeGreaterThan(html.indexOf('class="wl-home"'));
    expect(html.indexOf('class="wl-manifesto"')).toBeGreaterThan(sheet);
    expect(html.indexOf('id="rules-title"')).toBeGreaterThan(html.indexOf('wl-edge--out'));
  });
});

describe('the print of each look', () => {
  it('prints the edge of a sheet in ribs on glass and as a cloud line in ink', () => {
    const edge = { scene: 'edge', seed: 3 } as const;
    expect(printOf('glass', edge).scene).toBe('edgeRibs');
    expect(printOf('ink', edge).scene).toBe('edge');
  });

  const ink = { scene: 'clouds', seed: 2, horizon: 0.66, fade: [0, 0.3] } as const;

  it('glass prints the fluted glass on a square screen, keeping the seed and the fades', () => {
    const glass = printOf('glass', ink);
    expect(glass.scene).toBe('flutes');
    expect(glass.screenAngle).toBe(0);
    // every dot reads the light at its own centre, so each rib column prints as a straight line
    expect(glass.dotCenter).toBe(true);
    expect(glass.seed).toBe(2);
    expect(glass.fade).toEqual([0, 0.3]);
    // larger dots than the ink screen, and the clouds' horizon does not move the light
    expect(glass.cellScale).toBeGreaterThan(1);
    expect(glass.horizon).toBeUndefined();
  });

  it('ink prints the picture of the hero on the reel screen', () => {
    expect(printOf('ink', ink)).toBe(ink);
  });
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

  it('counts a mark flagged data-keep, so the print clears around it too', () => {
    const host = document.createElement('div');
    host.innerHTML = '<span data-keep></span><p>Lead</p>';
    document.body.append(host);
    const mark = host.querySelector('[data-keep]') as HTMLElement;
    mark.getBoundingClientRect = () => new DOMRect(200, 10, 60, 60);
    const proto = Range.prototype as { getBoundingClientRect?: () => DOMRect };
    const had = Object.getOwnPropertyDescriptor(proto, 'getBoundingClientRect');
    proto.getBoundingClientRect = () => new DOMRect(110, 140, 300, 20);
    const box = textBox(host, new DOMRect(0, 0, 1000, 600));
    if (had) Object.defineProperty(proto, 'getBoundingClientRect', had);
    else delete proto.getBoundingClientRect;
    host.remove();
    // mark + Lead: x 110…410, y 10…160
    expect(box).toEqual([260, 85, 150, 75]);
  });
});
