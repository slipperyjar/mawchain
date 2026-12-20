import { describe, expect, it, vi } from 'vitest';
import type { Activity } from '@degen/types';
import {
  CSV_HEADER,
  activityCsv,
  activityRow,
  collectActivity,
  csvCell,
  csvFileName,
  type ActivityPager,
} from '../src/lib/csv';

const row = (i: number, over: Partial<Activity> = {}): Activity => ({
  id: `a${i}`,
  height: 10 + i,
  txHash: 'AB'.repeat(32),
  ts: Date.UTC(2026, 0, 2, 3, 4, 5),
  kind: 'curve_buy',
  summary: `Bought ${i}`,
  amounts: [
    { denom: 'udegen', amount: '1500000', dir: 'out' },
    { denom: 't/maw1xyz', amount: '123456789012345678901234567890', dir: 'in' },
  ],
  counterparty: null,
  app: 'pump',
  success: true,
  ...over,
});

function pager(total: number) {
  const calls: Array<{ cursor: string | null | undefined; limit: number | undefined }> = [];
  const page: ActivityPager = async (_address, p) => {
    calls.push({ cursor: p.cursor, limit: p.limit });
    const start = Number(p.cursor ?? 0);
    const end = Math.min(total, start + (p.limit ?? 50));
    const items = Array.from({ length: end - start }, (_, k) => row(start + k));
    return { items, next: end < total ? String(end) : null };
  };
  return { page, calls };
}

describe('csvCell', () => {
  it('quotes every cell and doubles quotes', () => {
    expect(csvCell('plain')).toBe('"plain"');
    expect(csvCell('say "gm", ok')).toBe('"say ""gm"", ok"');
    expect(csvCell(null)).toBe('""');
    expect(csvCell(12)).toBe('"12"');
    expect(csvCell(false)).toBe('"false"');
  });

  it('neutralizes spreadsheet formulas', () => {
    for (const lead of ['=', '+', '-', '@', '\t', '\r']) {
      expect(csvCell(`${lead}1+1`)).toBe(`"'${lead}1+1"`);
    }
    expect(csvCell('=HYPERLINK("http://x")')).toBe(`"'=HYPERLINK(""http://x"")"`);
  });
});

describe('activityRow / activityCsv', () => {
  it('keeps exact integer amounts with denoms, split by direction', () => {
    const line = activityRow(row(1));
    expect(line).toBe(
      [
        '"2026-01-02T03:04:05.000Z"',
        '"11"',
        `"${'AB'.repeat(32)}"`,
        '"curve_buy"',
        '"Bought 1"',
        '"123456789012345678901234567890 t/maw1xyz"',
        '"1500000 udegen"',
        '""',
        '"pump"',
        '"true"',
      ].join(','),
    );
  });

  it('cleans untrusted summaries of bidi and control characters', () => {
    const line = activityRow(row(1, { summary: 'gm\u202Eevil\u200B\u0007 ser\n=x' }));
    expect(line).toContain('"gmevil ser =x"');
    for (const bad of ['\u202E', '\u200B', '\u0007', '\n']) expect(line).not.toContain(bad);
  });

  it('starts with the header and ends lines with CRLF', () => {
    const csv = activityCsv([row(0), row(1)]);
    const lines = csv.split('\r\n');
    expect(lines[0]).toBe(CSV_HEADER.join(','));
    expect(lines).toHaveLength(4);
    expect(lines[3]).toBe('');
  });
});

describe('collectActivity', () => {
  it('walks every page until the end', async () => {
    const { page, calls } = pager(450);
    const progress = vi.fn();
    const out = await collectActivity(page, 'maw1x', { onProgress: progress });
    expect(out.rows).toHaveLength(450);
    expect(out.truncated).toBe(false);
    expect(calls.map((c) => c.cursor)).toEqual([null, '200', '400']);
    expect(calls.every((c) => (c.limit ?? 0) <= 200)).toBe(true);
    expect(progress).toHaveBeenLastCalledWith(450);
  });

  it('stops at the cap and reports truncation', async () => {
    const { page, calls } = pager(1000);
    const out = await collectActivity(page, 'maw1x', { max: 250 });
    expect(out.rows).toHaveLength(250);
    expect(out.truncated).toBe(true);
    expect(calls.map((c) => c.limit)).toEqual([200, 50]);
  });

  it('is not truncated when the history ends exactly at the cap', async () => {
    const { page } = pager(200);
    const out = await collectActivity(page, 'maw1x', { max: 200 });
    expect(out).toMatchObject({ truncated: false });
    expect(out.rows).toHaveLength(200);
  });

  it('passes the kind filter and the abort signal through', async () => {
    const page = vi.fn<ActivityPager>(async () => ({ items: [], next: null }));
    const ctrl = new AbortController();
    await collectActivity(page, 'maw1x', { kind: 'receive', signal: ctrl.signal });
    expect(page).toHaveBeenCalledWith(
      'maw1x',
      { kind: 'receive', cursor: null, limit: 200 },
      ctrl.signal,
    );
  });
});

describe('csvFileName', () => {
  it('names the file by address and filter', () => {
    expect(csvFileName('maw1x')).toBe('maw1x-all-activity.csv');
    expect(csvFileName('maw1x', 'curve_buy')).toBe('maw1x-curve_buy-activity.csv');
  });
});
