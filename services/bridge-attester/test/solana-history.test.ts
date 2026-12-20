import { describe, expect, it } from 'vitest';
import { successfulSignaturesAtSlot, type SignatureEntry } from '../src/solana-history.ts';

/** A fake account history, newest first, served the way `getSignaturesForAddress` pages it. */
function history(entries: SignatureEntry[]) {
  const calls: Array<string | undefined> = [];
  const page = async (before: string | undefined, limit: number) => {
    calls.push(before);
    const start = before === undefined ? 0 : entries.findIndex((e) => e.signature === before) + 1;
    return entries.slice(start, start + limit);
  };
  return { page, calls };
}

function entry(signature: string, slot: number, err: unknown = null): SignatureEntry {
  return { signature, slot: BigInt(slot), err };
}

describe('creating transaction of a receipt (P19 finding 002)', () => {
  it('finds the creating signature behind more spam than one page holds', async () => {
    const spam = Array.from({ length: 2_500 }, (_, i) => entry(`spam${i}`, 9_000 - i));
    const h = history([...spam, entry('create', 100), entry('older', 99)]);
    const sigs = await successfulSignaturesAtSlot(h.page, 100n, { pageSize: 1000 });
    expect(sigs).toEqual(['create']);
    expect(h.calls).toEqual([undefined, 'spam999', 'spam1999']);
  });

  it('the old fixed window of 50 would have missed it', async () => {
    const spam = Array.from({ length: 60 }, (_, i) => entry(`spam${i}`, 500 - i));
    const h = history([...spam, entry('create', 100)]);
    const window = await h.page(undefined, 50);
    expect(window.some((s) => s.signature === 'create')).toBe(false);
    expect(await successfulSignaturesAtSlot(h.page, 100n, { pageSize: 50 })).toEqual(['create']);
  });

  it('keeps every successful signature of the slot, oldest first, and skips failed ones', async () => {
    const h = history([
      entry('later', 101),
      entry('b', 100),
      entry('failed', 100, { InstructionError: [0, 'Custom'] }),
      entry('a', 100),
      entry('before', 99),
    ]);
    expect(await successfulSignaturesAtSlot(h.page, 100n)).toEqual(['a', 'b']);
  });

  it('stops at the first older slot without reading further pages', async () => {
    const h = history([entry('x', 102), entry('y', 98), entry('z', 97), entry('w', 96)]);
    expect(await successfulSignaturesAtSlot(h.page, 100n, { pageSize: 2 })).toEqual([]);
    expect(h.calls).toEqual([undefined]);
  });

  it('returns nothing on an empty or not yet finalized history', async () => {
    expect(await successfulSignaturesAtSlot(history([]).page, 100n)).toEqual([]);
  });

  it('fails loudly instead of scanning forever', async () => {
    const spam = Array.from({ length: 30 }, (_, i) => entry(`s${i}`, 1_000 - i));
    const h = history([...spam, entry('create', 100)]);
    await expect(
      successfulSignaturesAtSlot(h.page, 100n, { pageSize: 10, maxPages: 2 }),
    ).rejects.toThrow(/more than 20 signatures/);
  });
});
