/**
 * The halftone prints of the site (03 §11.5): one canvas in every prerendered hero and band, the
 * page print, the sheet on the home page, and the helpers of the renderer.
 */
import { MAW_COLORS } from '@degen/ui/tokens';
import { describe, expect, it } from 'vitest';
import { cellSize, hexToRgb, pixelRatio, textBox } from '../../src/lib/halftone.ts';
import { PAGES, render as renderPage } from '../../src/server.tsx';

describe('prerendered heroes', () => {
  const paths = Object.keys(PAGES) as Array<keyof typeof PAGES>;

  it.each(paths)('%s has a halftone hero and the page print', (p) => {
    const html = renderPage(p);
    expect(html).toMatch(/<canvas[^>]*class="wl-ht wl-ht--flutes wl-ht--(?:hero|page)"/);
    // the smooth CSS glass is gone
    expect(html).not.toContain('class="dg-glass');
    expect(html.match(/<canvas[^>]*class="wl-field"/g)?.length ?? 0).toBe(1);
  });

  it.each(paths)('%s has one look, with nothing to switch', (p) => {
    expect(renderPage(p)).not.toContain('Site look');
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
