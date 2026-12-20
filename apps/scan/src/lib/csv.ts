/**
 * Address activity → CSV, built in the browser (P09 §1: up to 10,000 rows). Amounts stay in integer
 * base units with their denom (exact, no float). Every cell is quoted and cells that a spreadsheet
 * would run as a formula (`=`, `+`, `-`, `@`, tab, CR) get a leading apostrophe; summaries are
 * untrusted text and are cleaned of control, bidi and zero-width characters.
 */
import type { Activity, ActivityKind, Address, Page } from '@degen/types';
import { cleanText } from '@degen/sdk';

export const CSV_MAX_ROWS = 10_000;
const PAGE_SIZE = 200;

export const CSV_HEADER = [
  'time_utc',
  'height',
  'tx_hash',
  'kind',
  'summary',
  'amounts_in',
  'amounts_out',
  'counterparty',
  'app',
  'success',
] as const;

export function csvCell(value: string | number | boolean | null | undefined): string {
  let s = value === null || value === undefined ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}

const amounts = (a: Activity, dir: 'in' | 'out') =>
  a.amounts
    .filter((x) => x.dir === dir)
    .map((x) => `${x.amount} ${x.denom}`)
    .join('; ');

export function activityRow(a: Activity): string {
  return [
    new Date(a.ts).toISOString(),
    a.height,
    a.txHash,
    a.kind,
    cleanText(a.summary, 300),
    amounts(a, 'in'),
    amounts(a, 'out'),
    a.counterparty ?? '',
    a.app ?? '',
    a.success,
  ]
    .map(csvCell)
    .join(',');
}

export function activityCsv(rows: readonly Activity[]): string {
  return [CSV_HEADER.join(','), ...rows.map(activityRow)].join('\r\n') + '\r\n';
}

export type ActivityPager = (
  address: Address,
  p: { kind?: ActivityKind; cursor?: string | null; limit?: number },
  signal?: AbortSignal,
) => Promise<Page<Activity>>;

/** Walks the activity pages (newest first) until `max` rows or the end. */
export async function collectActivity(
  page: ActivityPager,
  address: Address,
  opts: {
    kind?: ActivityKind;
    max?: number;
    signal?: AbortSignal;
    onProgress?: (n: number) => void;
  } = {},
): Promise<{ rows: Activity[]; truncated: boolean }> {
  const max = opts.max ?? CSV_MAX_ROWS;
  const rows: Activity[] = [];
  let cursor: string | null = null;
  for (;;) {
    const res: Page<Activity> = await page(
      address,
      { kind: opts.kind, cursor, limit: Math.min(PAGE_SIZE, max - rows.length) },
      opts.signal,
    );
    rows.push(...res.items);
    opts.onProgress?.(rows.length);
    if (rows.length >= max) return { rows: rows.slice(0, max), truncated: res.next !== null };
    if (!res.next || res.items.length === 0) return { rows, truncated: false };
    cursor = res.next;
  }
}

export function csvFileName(address: string, kind?: ActivityKind): string {
  return `${address}-${kind ?? 'all'}-activity.csv`;
}
