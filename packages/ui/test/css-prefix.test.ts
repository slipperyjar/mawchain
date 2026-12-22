// @vitest-environment node
/**
 * Lightning CSS (the Vite build) drops `backdrop-filter` when its `-webkit-` twin comes after it, and
 * Chrome then paints glass bars and cards without any blur. The prefixed line always goes first.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const STYLES = fileURLToPath(new URL('../src/styles', import.meta.url));
const files = readdirSync(STYLES, { recursive: true, encoding: 'utf8' }).filter((f) =>
  f.endsWith('.css'),
);

describe('vendor prefixes', () => {
  it('no backdrop-filter is followed by its -webkit- twin', () => {
    expect(files.length).toBeGreaterThan(5);
    const wrong = files.filter((f) =>
      /[^-]backdrop-filter:[^;]+;\s*-webkit-backdrop-filter:/.test(
        readFileSync(join(STYLES, f), 'utf8'),
      ),
    );
    expect(wrong).toEqual([]);
  });
});
