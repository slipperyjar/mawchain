import { describe, expect, it } from 'vitest';
import { isArtName, needsRaster, orderArt } from '../src/lib/assets';
import {
  baseName,
  naturalCompare,
  parseCsv,
  parseTraitsCsv,
  traitsFor,
  traitsFromFileName,
  traitSummary,
} from '../src/lib/traits';

describe('traits from file names', () => {
  it('reads Type=Value and Type-Value segments, skipping the order number', () => {
    expect(traitsFromFileName('art/001_Background=Olive_Fur-Mud_Eyes=Laser+Red.png')).toEqual([
      { trait_type: 'Background', value: 'Olive' },
      { trait_type: 'Fur', value: 'Mud' },
      { trait_type: 'Eyes', value: 'Laser Red' },
    ]);
    expect(traitsFromFileName('42.png')).toEqual([]);
    expect(traitsFromFileName('Fur=Mud_Fur=Dust_=x_y=.png')).toEqual([
      { trait_type: 'Fur', value: 'Mud' },
    ]);
  });

  it('strips unsafe characters from trait text', () => {
    expect(traitsFromFileName('Fu‮r=M​ud.png')).toEqual([{ trait_type: 'Fur', value: 'Mud' }]);
  });
});

describe('traits CSV', () => {
  it('parses quotes, escaped quotes, CRLF and semicolons', () => {
    expect(parseCsv('a,"b,c","d ""e"""\r\n1,2,3\n')).toEqual([
      ['a', 'b,c', 'd "e"'],
      ['1', '2', '3'],
    ]);
    expect(parseCsv('x;y\n1;2')).toEqual([
      ['x', 'y'],
      ['1', '2'],
    ]);
  });

  it('maps rows by file and by id, empty cells mean no trait', () => {
    const csv = parseTraitsCsv(
      'file,name,Background,Fur\n1.png,Rat One,Olive,Mud\nRAT-2.PNG,,Dust,\n',
    );
    expect(csv.errors).toEqual([]);
    expect(traitsFor(csv, 'zip/1.png', 1)).toEqual({
      name: 'Rat One',
      attributes: [
        { trait_type: 'Background', value: 'Olive' },
        { trait_type: 'Fur', value: 'Mud' },
      ],
    });
    expect(traitsFor(csv, 'rat-2.png', 2)).toEqual({
      name: null,
      attributes: [{ trait_type: 'Background', value: 'Dust' }],
    });
    // a CSV without a row for the file gives no traits (file names are not mixed in)
    expect(traitsFor(csv, '3_Fur=Gold.png', 3)).toEqual({ name: null, attributes: [] });
    // no CSV: file names
    expect(traitsFor(null, '3_Fur=Gold.png', 3).attributes).toEqual([
      { trait_type: 'Fur', value: 'Gold' },
    ]);

    const byId = parseTraitsCsv('id,Hat\n2,Helmet\n');
    expect(traitsFor(byId, 'whatever.png', 2).attributes).toEqual([
      { trait_type: 'Hat', value: 'Helmet' },
    ]);
    expect(parseTraitsCsv('name,Hat\nx,y').errors).toEqual(['Add a "file" or an "id" column']);
  });

  it('summarizes trait values, rarest first', () => {
    const s = traitSummary([
      { attributes: [{ trait_type: 'Fur', value: 'Mud' }] },
      { attributes: [{ trait_type: 'Fur', value: 'Mud' }] },
      { attributes: [{ trait_type: 'Fur', value: 'Gold' }] },
    ]);
    expect(s).toEqual([
      {
        type: 'Fur',
        values: [
          { value: 'Gold', count: 1 },
          { value: 'Mud', count: 2 },
        ],
      },
    ]);
  });
});

describe('art files', () => {
  it('orders naturally by name and drops duplicates and junk', () => {
    const files = [
      '10.png',
      '2.png',
      'dir/1.png',
      '1.PNG',
      '__MACOSX/._1.png',
      '.DS_Store',
      'notes.txt',
    ];
    const art = files.filter(isArtName).map((name) => ({ name }));
    expect(orderArt(art).map((f) => f.name)).toEqual(['dir/1.png', '2.png', '10.png']);
    expect(baseName('a/b/c.d.png')).toBe('c.d');
    expect(naturalCompare('item9', 'item10')).toBeLessThan(0);
  });

  it('sends supported images as is and rasterizes SVG and oversize files', () => {
    expect(needsRaster('a.png', 1000)).toBe(false);
    expect(needsRaster('a.svg', 1000)).toBe(true);
    expect(needsRaster('a.avif', 1000)).toBe(true);
    expect(needsRaster('a.jpg', 3 * 1024 * 1024)).toBe(true);
    expect(needsRaster('a.gif', 3 * 1024 * 1024)).toBe(false);
    expect(needsRaster('a.gif', 5 * 1024 * 1024)).toBe(true);
  });
});
