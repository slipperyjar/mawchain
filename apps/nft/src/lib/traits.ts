/**
 * Traits for the launchpad wizard (P15 §4, step 2a): from a CSV (`file` or `id` column, optional
 * `name`, one column per trait type) or from file names (`001_Background=Olive_Fur=Mud.png`).
 * Everything here is untrusted creator input; the media service cleans it again on publish
 * (02 §7: ≤ 64 characters, one value per trait type, ≤ 50 attributes).
 */
import { cleanText } from '@degen/ui';

export interface Attribute {
  trait_type: string;
  value: string;
}

export interface TraitRow {
  name: string | null;
  attributes: Attribute[];
}

const MAX_LEN = 64;
const MAX_ATTRS = 50;
const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

/** Natural order: `2.png` before `10.png` (the order of item ids 1…n). */
export const naturalCompare = (a: string, b: string): number => collator.compare(a, b);

/** File name without folders and extension. */
export function baseName(path: string): string {
  const file = path.split(/[\\/]/).pop() ?? path;
  const dot = file.lastIndexOf('.');
  return dot > 0 ? file.slice(0, dot) : file;
}

function attr(type: string, value: string): Attribute | null {
  const t = cleanText(type, MAX_LEN);
  const v = cleanText(value, MAX_LEN);
  return t && v ? { trait_type: t, value: v } : null;
}

function dedupe(list: Array<Attribute | null>): Attribute[] {
  const seen = new Set<string>();
  const out: Attribute[] = [];
  for (const a of list) {
    if (!a || seen.has(a.trait_type) || out.length >= MAX_ATTRS) continue;
    seen.add(a.trait_type);
    out.push(a);
  }
  return out;
}

/**
 * `001_Background=Olive_Fur=Mud` → Background: Olive, Fur: Mud. Segments are split by `_`; a
 * segment without `=` uses its first `-` (`Fur-Mud`); a bare number (the order) is skipped.
 */
export function traitsFromFileName(path: string): Attribute[] {
  const parts = baseName(path)
    .split('_')
    .map((s) => s.trim())
    .filter(Boolean);
  return dedupe(
    parts.map((seg) => {
      if (/^\d+$/.test(seg)) return null;
      const i = seg.includes('=') ? seg.indexOf('=') : seg.indexOf('-');
      if (i <= 0 || i === seg.length - 1) return null;
      return attr(seg.slice(0, i).replace(/[+]/g, ' '), seg.slice(i + 1).replace(/[+]/g, ' '));
    }),
  );
}

/** RFC 4180 CSV (quotes, escaped quotes, CRLF), also `;` or tab separated. */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^\uFEFF/, '');
  const firstLine = src.split(/\r?\n/, 1)[0] ?? '';
  const sep = [',', ';', '\t'].reduce(
    (best, s) => (firstLine.split(s).length > firstLine.split(best).length ? s : best),
    ',',
  );
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i] as string;
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
      continue;
    }
    if (ch === '"' && cell === '') quoted = true;
    else if (ch === sep) {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  if (cell !== '' || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
}

export interface TraitsCsv {
  /** by lowercased file base name */
  byFile: Map<string, TraitRow>;
  /** by 1-based item number */
  byId: Map<number, TraitRow>;
  rows: number;
  errors: string[];
}

/**
 * Header: `file` (or `filename`, `image`) and/or `id` (`token_id`, `n`), optional `name`, every
 * other column is a trait type. Empty cells mean "no such trait" for that item.
 */
export function parseTraitsCsv(text: string): TraitsCsv {
  const out: TraitsCsv = { byFile: new Map(), byId: new Map(), rows: 0, errors: [] };
  const rows = parseCsv(text);
  const header = rows.shift();
  if (!header) {
    out.errors.push('The CSV is empty');
    return out;
  }
  const h = header.map((c) => c.trim());
  const find = (...names: string[]) => h.findIndex((c) => names.includes(c.toLowerCase()));
  const fileCol = find('file', 'filename', 'image');
  const idCol = find('id', 'token_id', 'tokenid', 'n', 'number');
  const nameCol = find('name');
  if (fileCol < 0 && idCol < 0) {
    out.errors.push('Add a "file" or an "id" column');
    return out;
  }
  const traitCols = h
    .map((name, i) => ({ name, i }))
    .filter((c) => c.i !== fileCol && c.i !== idCol && c.i !== nameCol && c.name);
  rows.forEach((r, n) => {
    const name = nameCol >= 0 ? cleanText(r[nameCol] ?? '', MAX_LEN) || null : null;
    const attributes = dedupe(traitCols.map((c) => attr(c.name, r[c.i] ?? '')));
    const row: TraitRow = { name, attributes };
    let keyed = false;
    if (fileCol >= 0 && (r[fileCol] ?? '').trim()) {
      out.byFile.set(baseName((r[fileCol] as string).trim()).toLowerCase(), row);
      keyed = true;
    }
    if (idCol >= 0 && /^\d{1,6}$/.test((r[idCol] ?? '').trim())) {
      out.byId.set(Number((r[idCol] as string).trim()), row);
      keyed = true;
    }
    if (!keyed && out.errors.length < 20) out.errors.push(`Row ${n + 2}: no file or id`);
    out.rows++;
  });
  return out;
}

/** Traits of item `n` (1-based) whose art is `file`: CSV first, then the file name. */
export function traitsFor(
  csv: TraitsCsv | null,
  file: string,
  n: number,
): { name: string | null; attributes: Attribute[] } {
  const row = csv?.byFile.get(baseName(file).toLowerCase()) ?? csv?.byId.get(n) ?? null;
  if (row) return row;
  return { name: null, attributes: csv ? [] : traitsFromFileName(file) };
}

/** Share of items carrying each trait value (the wizard preview of rarity). */
export function traitSummary(
  items: ReadonlyArray<{ attributes: readonly Attribute[] }>,
): Array<{ type: string; values: Array<{ value: string; count: number }> }> {
  const m = new Map<string, Map<string, number>>();
  for (const it of items)
    for (const a of it.attributes) {
      const v = m.get(a.trait_type) ?? new Map<string, number>();
      v.set(a.value, (v.get(a.value) ?? 0) + 1);
      m.set(a.trait_type, v);
    }
  return [...m.entries()]
    .sort(([a], [b]) => naturalCompare(a, b))
    .map(([type, v]) => ({
      type,
      values: [...v.entries()]
        .map(([value, count]) => ({ value, count }))
        .sort((a, b) => a.count - b.count || naturalCompare(a.value, b.value)),
    }));
}
