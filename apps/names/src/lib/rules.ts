/**
 * Client-side name rules (P16 §3). They mirror x/names validation (01 §9) and `@degen/sdk`
 * `validateName`, which stays the single verdict; the per-rule list only explains *why* a name is
 * refused while the user types. Unicode and punycode (`xn--`) never pass.
 */
import { MAX_NAME_LENGTH, MIN_NAME_LENGTH, TLD, isValidName } from '@degen/sdk/core';

export type RuleId = 'length' | 'charset' | 'edges' | 'idna';

export interface RuleCheck {
  id: RuleId;
  label: string;
  ok: boolean;
}

export interface NameCheck {
  /** lower-cased input without the TLD and surrounding spaces */
  name: string;
  /** chain-valid (same verdict as `validateName`) */
  valid: boolean;
  rules: RuleCheck[];
  /** the input carried non-ASCII letters (Unicode names are not supported) */
  unicode: boolean;
}

export const RULE_LABELS: Record<RuleId, string> = {
  length: `${MIN_NAME_LENGTH}–${MAX_NAME_LENGTH} characters`,
  charset: 'Only a–z, 0–9 and hyphens',
  edges: 'Starts and ends with a letter or digit',
  idna: 'No hyphens at positions 3–4 (blocks punycode like xn--)',
};

/** "  Anon.DEGEN " → "anon". Never throws. */
export function stripName(input: string): string {
  let s = input.trim().toLowerCase();
  if (s.endsWith(TLD)) s = s.slice(0, -TLD.length);
  return s;
}

export function checkName(input: string): NameCheck {
  const name = stripName(input);
  const chars = [...name];
  const rules: RuleCheck[] = [
    { id: 'length', ok: chars.length >= MIN_NAME_LENGTH && chars.length <= MAX_NAME_LENGTH },
    { id: 'charset', ok: /^[a-z0-9-]*$/.test(name) && name.length > 0 },
    { id: 'edges', ok: /^[a-z0-9]/.test(name) && /[a-z0-9]$/.test(name) },
    { id: 'idna', ok: !(name.length >= 4 && name.slice(2, 4) === '--') },
  ].map((r) => ({ ...r, id: r.id as RuleId, label: RULE_LABELS[r.id as RuleId] }));
  return {
    name,
    valid: isValidName(name),
    rules,
    // eslint-disable-next-line no-control-regex -- ASCII range check, not control matching
    unicode: /[^\u0000-\u007f]/.test(name),
  };
}

// ------------------------------------------------------------------ lookalikes

/**
 * Characters that read alike in the brand fonts (Barlow, Chivo Mono). A name's "skeleton" maps
 * every one of them to one representative, so `deqen`, `d3gen` and `degen` share a skeleton.
 */
const CONFUSABLE: Record<string, string> = {
  '0': 'o',
  '1': 'l',
  i: 'l',
  '3': 'e',
  '4': 'a',
  '5': 's',
  '6': 'b',
  '7': 't',
  '8': 'b',
  '9': 'g',
  q: 'g',
  '2': 'z',
  u: 'v',
};
const MULTI: Array<[RegExp, string]> = [
  [/rn/g, 'm'],
  [/vv/g, 'w'],
  [/cl/g, 'd'],
];

export function skeleton(name: string): string {
  let s = name.replace(/-/g, '');
  for (const [re, to] of MULTI) s = s.replace(re, to);
  s = [...s].map((c) => CONFUSABLE[c] ?? c).join('');
  for (const [re, to] of MULTI) s = s.replace(re, to);
  return s;
}

/** Damerau–Levenshtein distance capped at `max + 1` (small inputs: ≤ 20 characters). */
export function editDistance(a: string, b: string, max = 2): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) =>
    Array.from({ length: b.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)),
  );
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      const row = d[i] as number[];
      const prev = d[i - 1] as number[];
      let v = Math.min(
        (prev[j] as number) + 1,
        (row[j - 1] as number) + 1,
        (prev[j - 1] as number) + cost,
      );
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        v = Math.min(v, ((d[i - 2] as number[])[j - 2] as number) + 1);
      }
      row[j] = v;
    }
  }
  return (d[a.length] as number[])[b.length] as number;
}

/**
 * The verified name `name` imitates, or null. Same skeleton (`deqen` → `degen`) or, for verified
 * names of 5+ characters, one edit away (`degne`, `degenn`).
 */
export function lookalikeOf(name: string, verified: readonly string[]): string | null {
  if (verified.includes(name)) return null;
  const sk = skeleton(name);
  for (const v of verified) {
    if (skeleton(v) === sk) return v;
  }
  for (const v of verified) {
    if (v.length >= 5 && editDistance(name, v, 1) <= 1) return v;
  }
  return null;
}
