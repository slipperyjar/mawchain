/**
 * Reads results out of the events of an included tx (`DegenClient.getTx`). Typed events carry
 * JSON-encoded attribute values (Cosmos SDK typed events), e.g. `ids = ["4","5"]`.
 */
import type { TxEvent } from '@degen/sdk';

function field(ev: TxEvent, key: string): unknown {
  const raw = ev.attributes.find((a) => a.key === key)?.value;
  if (raw === undefined) return undefined;
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return raw;
  }
}

/** NFT ids minted by `EventMinted` of `collection` (in order). */
export function mintedIds(events: readonly TxEvent[], collection: string): string[] {
  const out: string[] = [];
  for (const ev of events) {
    if (ev.type !== 'degen.nftlaunch.v1.EventMinted') continue;
    if (field(ev, 'collection') !== collection) continue;
    const ids = field(ev, 'ids');
    if (Array.isArray(ids))
      for (const id of ids) if (/^[1-9]\d{0,19}$/.test(String(id))) out.push(String(id));
  }
  return out;
}

/** The collection address from `EventCollectionCreated`, or null. */
export function createdCollection(events: readonly TxEvent[]): string | null {
  for (const ev of events) {
    if (ev.type !== 'degen.nftlaunch.v1.EventCollectionCreated') continue;
    const c = field(ev, 'collection');
    if (typeof c === 'string' && c) return c;
  }
  return null;
}

/** Proceeds paid out by `EventProceedsWithdrawn` (base units), or null. */
export function withdrawnAmount(events: readonly TxEvent[]): string | null {
  for (const ev of events) {
    if (ev.type !== 'degen.nftlaunch.v1.EventProceedsWithdrawn') continue;
    const a = field(ev, 'amount');
    if (typeof a === 'string' && /^\d+$/.test(a)) return a;
  }
  return null;
}
