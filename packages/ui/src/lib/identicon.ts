/**
 * Fallback token avatar: a procedural «camo» mosaic derived from the TA (P07 §3, TokenAvatar).
 * Deterministic: the same TA always yields the same pattern. Palette stays in mud/olive/khaki.
 */
import { mulberry32, seedFrom } from './hash';

export const CAMO_SIZE = 8;

/** CSS colour references (tokens only). Index 0 is the base fill. */
const PALETTES = [
  ['var(--mud-850)', 'var(--olive)', 'var(--khaki)', 'var(--mud-950)'],
  ['var(--olive)', 'var(--mud-800)', 'var(--khaki)', 'var(--line-strong)'],
  ['var(--mud-800)', 'var(--khaki)', 'var(--olive)', 'var(--mud-950)'],
  ['var(--line-strong)', 'var(--olive)', 'var(--mud-950)', 'var(--khaki)'],
  ['var(--khaki)', 'var(--olive)', 'var(--mud-850)', 'var(--bone-faint)'],
] as const;

export interface Camo {
  size: number;
  /** palette index per cell, row-major */
  cells: number[];
  colors: readonly string[];
}

export function camoFor(key: string): Camo {
  const rand = mulberry32(seedFrom(key));
  const n = CAMO_SIZE;
  let cells = Array.from({ length: n * n }, () => Math.floor(rand() * 4));
  // Two majority-smoothing passes turn noise into camouflage blobs.
  for (let pass = 0; pass < 2; pass++) {
    const next = cells.slice();
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        const votes = [0, 0, 0, 0];
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const v = cells[((y + dy + n) % n) * n + ((x + dx + n) % n)] ?? 0;
            votes[v] = (votes[v] ?? 0) + (dx === 0 && dy === 0 ? 2 : 1);
          }
        }
        let best = 0;
        for (let i = 1; i < 4; i++) if ((votes[i] ?? 0) > (votes[best] ?? 0)) best = i;
        next[y * n + x] = best;
      }
    }
    cells = next;
  }
  const colors = PALETTES[Math.floor(rand() * PALETTES.length)] ?? PALETTES[0];
  return { size: n, cells, colors };
}
