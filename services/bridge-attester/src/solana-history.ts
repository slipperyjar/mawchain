/**
 * Finding the transaction that created a Solana deposit receipt (P19, finding 002).
 *
 * `getSignaturesForAddress` lists every transaction that mentions an account, newest first. Anyone
 * can add a transaction that merely references a receipt PDA, so a fixed window of the newest
 * signatures can be pushed past the creating transaction, and the deposit scan would stall on that
 * nonce forever. The receipt stores the slot it was created in, so the scan pages back through the
 * history and keeps only signatures of that slot; it stops at the first older slot.
 */

/** One entry of `getSignaturesForAddress`. */
export interface SignatureEntry {
  signature: string;
  slot: bigint;
  err: unknown;
}

/** One page of the history, newest first, strictly older than `before` when it is set. */
export type SignaturePage = (
  before: string | undefined,
  limit: number,
) => Promise<readonly SignatureEntry[]>;

export interface HistoryScanOptions {
  /** Signatures per request (the RPC maximum is 1000). */
  pageSize?: number;
  /** Requests before giving up with an error (bounds the work of one scan). */
  maxPages?: number;
}

/**
 * Successful signatures of `slot` in the history of an account, oldest first. Throws when the
 * history above `slot` is deeper than `pageSize × maxPages` signatures, so an attack shows up as
 * an error in the logs and metrics instead of a silent stall.
 */
export async function successfulSignaturesAtSlot(
  page: SignaturePage,
  slot: bigint,
  opts: HistoryScanOptions = {},
): Promise<string[]> {
  const pageSize = opts.pageSize ?? 1000;
  const maxPages = opts.maxPages ?? 100;
  const found: string[] = [];
  let before: string | undefined;
  for (let n = 0; n < maxPages; n++) {
    const list = await page(before, pageSize);
    for (const s of list) {
      if (s.slot < slot) return found.reverse();
      if (s.slot === slot && s.err === null) found.push(s.signature);
    }
    const last = list[list.length - 1];
    if (!last || list.length < pageSize) return found.reverse();
    before = last.signature;
  }
  throw new Error(
    `more than ${pageSize * maxPages} signatures reference the account after slot ${slot}`,
  );
}
