// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { OG_HEIGHT, OG_WIDTH, ogTemplate, renderOg } from '../src/og/index';

const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

describe('OG renderer (satori → resvg)', () => {
  it('renders a 1200×630 PNG from the shared template', async () => {
    const png = await renderOg({
      title: 'Trench Rat',
      subtitle: 'TRNCH',
      insignia: 'pump',
      tag: 'ON CURVE',
      stats: [{ label: 'MCap', value: '4.23K DEGEN' }],
    });
    expect([...png.slice(0, 8)]).toEqual(PNG_MAGIC);
    const view = new DataView(png.buffer, png.byteOffset);
    expect(view.getUint32(16)).toBe(OG_WIDTH);
    expect(view.getUint32(20)).toBe(OG_HEIGHT);
  });

  it('cleans untrusted titles before they reach the image', () => {
    const tree = JSON.stringify(
      ogTemplate({
        title: `Rat${String.fromCharCode(0x202e)}gnp`,
        subtitle: `a${String.fromCharCode(0x200b)}b`,
      }),
    );
    expect(tree).toContain('Ratgnp');
    expect(tree).not.toMatch(/\u202e|\u200b/i);
    expect(tree).not.toContain(String.fromCharCode(0x202e));
  });

  it('draws the optional mini chart in the sign colour', async () => {
    const { sparkSvg } = await import('../src/og/index');
    const up = sparkSvg(['0.0001', '0.00015', '0.00012', '0.0002']);
    const down = sparkSvg(['0.0002', '0.0001']);
    expect(up).toContain('stroke="#3FD07F"');
    expect(down).toContain('stroke="#FF5260"');
    expect(sparkSvg(['1'])).toBeNull();
    const png = await renderOg({ title: 'Trench Rat', spark: ['1', '2', '1.5', '3'] });
    expect([...png.slice(0, 8)]).toEqual(PNG_MAGIC);
  });

  it('draws subscript zero counts with regular digits (the font subset has no subscripts)', async () => {
    const { ogText } = await import('../src/og/index');
    expect(ogText('4.95', 40)).toBe('4.95');
    const tree = JSON.stringify(ogText(`0.0${String.fromCharCode(0x2085)}28`, 40));
    expect(tree).not.toContain(String.fromCharCode(0x2085));
    expect(tree).toContain('"fontSize":24');
    expect(tree).toMatch(/"children":"5"/);
    const png = await renderOg({
      title: 'Trench Rat',
      stats: [{ label: 'Price', value: `0.0${String.fromCharCode(0x2085)}28` }],
    });
    expect([...png.slice(0, 8)]).toEqual(PNG_MAGIC);
  });
});
