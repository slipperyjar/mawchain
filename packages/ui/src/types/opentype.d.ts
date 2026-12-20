// Minimal typings for opentype.js 2.x (the package ships none; @types/opentype.js targets 1.x).
declare module 'opentype.js' {
  namespace opentype {
    interface BoundingBox {
      x1: number;
      y1: number;
      x2: number;
      y2: number;
    }
    interface PathCommand {
      type: 'M' | 'L' | 'Q' | 'C' | 'Z';
      x?: number;
      y?: number;
      x1?: number;
      y1?: number;
      x2?: number;
      y2?: number;
    }
    interface Path {
      commands: PathCommand[];
      getBoundingBox(): BoundingBox;
      toPathData(options?: { decimalPlaces?: number; optimize?: boolean } | number): string;
    }
    interface Glyph {
      advanceWidth?: number;
      getPath(x: number, y: number, fontSize: number): Path;
    }
    interface Font {
      unitsPerEm: number;
      stringToGlyphs(text: string): Glyph[];
      getKerningValue(left: Glyph, right: Glyph): number;
    }
  }
  const opentype: { parse(buffer: ArrayBuffer): opentype.Font };
  export default opentype;
}
