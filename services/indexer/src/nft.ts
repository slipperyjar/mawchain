/**
 * x/names, x/nftlaunch, x/nftmarket and cosmos x/nft handlers (P06 §1, 01 §9–§11, §13).
 *
 * NFT ownership comes from one event type: `cosmos.nft.v1beta1.EventMint` creates the item and
 * `EventSend` moves it. Moves into the `nftmarket` module account are escrow (the seller stays the
 * owner, `escrow = true`), moves out of it clear escrow. Market events add listings, offers, sales
 * and the collection activity feed; launch events keep collections, phases and mint counters.
 */
import type { TxSql } from '@degen/service-shared';
import { MODULE_ADDRESS } from '@degen/service-shared';
import { shorten } from '@degen/sdk/address';
import type { ActivityKind } from '@degen/types';
import type { Ev, ParsedTx } from './block.ts';
import { displayUrl } from './safe-fetch.ts';

type F = Record<string, unknown>;
const S = (v: unknown): string => (v === null || v === undefined ? '' : String(v));
const B = (v: unknown): bigint => {
  const s = S(v);
  return /^\d+$/.test(s) ? BigInt(s) : 0n;
};
const N = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
const time = (v: unknown): Date | null => {
  const s = S(v);
  if (!s || s === 'null') return null;
  const t = Date.parse(s);
  return Number.isFinite(t) ? new Date(t) : null;
};

const ESCROW = MODULE_ADDRESS.nftmarket;
const TOKEN_URI_SUFFIX = '.json';

/** What the NFT and names handlers need from the block state. */
export interface NftOutput {
  readonly tx: TxSql;
  readonly height: number;
  readonly time: Date;
  /** `${txIndex}|${collection}|${nftId}` → id of the transfer activity row of that tx */
  readonly nftTransfers: Map<string, string>;
  touch(address: string, t: ParsedTx): void;
  markCollection(collection: string): void;
  addNftActivity(id: string): void;
  dropNftActivity(id: string): void;
  queueMetadata(): void;
}

export interface NftRole {
  address: string;
  kind: ActivityKind;
  counterparty: string | null;
  summary?: string;
}

interface PhaseIn {
  name?: unknown;
  start_time?: unknown;
  end_time?: unknown;
  price?: unknown;
  per_wallet_limit?: unknown;
  merkle_root?: unknown;
}

/** Event phases (RFC3339 times, base64 merkle root) → stored `PhaseJson` (Unix ms, allowlist flag). */
export function phasesFromEvent(v: unknown): Array<{
  name: string;
  start_time: number;
  end_time: number | null;
  price: string;
  per_wallet_limit: number;
  allowlist: boolean;
}> {
  if (!Array.isArray(v)) return [];
  return (v as PhaseIn[]).map((p) => ({
    name: S(p.name),
    start_time: time(p.start_time)?.getTime() ?? 0,
    end_time: time(p.end_time)?.getTime() ?? null,
    price: B(p.price).toString(),
    per_wallet_limit: N(p.per_wallet_limit),
    allowlist: typeof p.merkle_root === 'string' && p.merkle_root !== '',
  }));
}

/** `token_uri` of 01 §10: placeholder before the reveal, `base_uri + id + ".json"` after. */
export function tokenUri(baseUri: string, placeholderUri: string, id: string): string | null {
  if (baseUri) return `${baseUri}${id}${TOKEN_URI_SUFFIX}`;
  return placeholderUri || null;
}

const SALE_KIND: Record<string, string> = {
  SALE_KIND_LISTING: 'listing',
  SALE_KIND_OFFER: 'offer',
  SALE_KIND_COLLECTION_OFFER: 'collection_offer',
};
const CLOSE_REASON: Record<string, string> = {
  CLOSE_REASON_CANCELLED: 'cancelled',
  CLOSE_REASON_EXPIRED: 'expired',
  CLOSE_REASON_SOLD_VIA_OFFER: 'sold_via_offer',
};

const evId = (st: NftOutput, t: ParsedTx, ev: Ev, sub = -1) =>
  sub < 0 ? `${st.height}:${t.idx}:${ev.index}` : `${st.height}:${t.idx}:${ev.index}:${sub}`;

async function addActivity(
  st: NftOutput,
  t: ParsedTx,
  id: string,
  ev: Ev,
  a: {
    kind: string;
    collection: string;
    nftId: string | null;
    from: string | null;
    to: string | null;
    price: bigint | null;
  },
): Promise<void> {
  await st.tx`
    insert into nft_activity (id, height, tx_index, event_index, ts, tx_hash, kind, collection, nft_id, from_addr, to_addr, price)
    values (${id}, ${st.height}, ${t.idx}, ${ev.index}, ${st.time}, ${t.hash}, ${a.kind}, ${a.collection}, ${a.nftId},
      ${a.from}, ${a.to}, ${a.price === null ? null : a.price.toString()})
    on conflict (id) do nothing`;
  st.addNftActivity(id);
  st.markCollection(a.collection);
}

// ------------------------------------------------------------------ x/names

export async function handleNamesEvent(st: NftOutput, ev: Ev, f: F, t: ParsedTx): Promise<void> {
  const name = S(f.name);
  switch (ev.type) {
    case 'degen.names.v1.EventNameRegistered': {
      const owner = S(f.owner);
      const expires = time(f.expires_at) ?? st.time;
      // Re-registration after grace drops the old record and the previous owner's primary.
      await st.tx`delete from name_primary where name = ${name} and address <> ${owner}`;
      await st.tx`
        insert into names (name, owner, expires_at, records, registered_height, updated_height)
        values (${name}, ${owner}, ${expires}, '{}'::jsonb, ${st.height}, ${st.height})
        on conflict (name) do update set owner = excluded.owner, expires_at = excluded.expires_at, records = '{}'::jsonb,
          registered_height = excluded.registered_height, updated_height = excluded.updated_height`;
      // Lazy cleanup of the owner's stale primary, like the chain does on MsgRegister.
      await st.tx`
        delete from name_primary p where p.address = ${owner}
          and not exists (select 1 from names n where n.name = p.name and n.owner = p.address and n.expires_at > ${st.time})`;
      await st.tx`
        insert into name_registrations (id, name, owner, years, paid, height, ts, tx_hash)
        values (${evId(st, t, ev)}, ${name}, ${owner}, ${N(f.years)}, ${B(f.paid).toString()}, ${st.height}, ${st.time}, ${t.hash})
        on conflict (id) do nothing`;
      st.touch(owner, t);
      return;
    }
    case 'degen.names.v1.EventNameRenewed': {
      const expires = time(f.expires_at);
      if (expires)
        await st.tx`update names set expires_at = ${expires}, updated_height = ${st.height} where name = ${name}`;
      return;
    }
    case 'degen.names.v1.EventNameTransferred': {
      const owner = S(f.owner);
      const to = S(f.to);
      await st.tx`update names set owner = ${to}, records = '{}'::jsonb, updated_height = ${st.height} where name = ${name}`;
      await st.tx`delete from name_primary where name = ${name}`;
      st.touch(to, t);
      st.touch(owner, t);
      return;
    }
    case 'degen.names.v1.EventPrimarySet': {
      const owner = S(f.owner);
      if (!name) {
        await st.tx`delete from name_primary where address = ${owner}`;
        return;
      }
      await st.tx`delete from name_primary where name = ${name} and address <> ${owner}`;
      await st.tx`insert into name_primary (address, name) values (${owner}, ${name})
        on conflict (address) do update set name = excluded.name`;
      return;
    }
    case 'degen.names.v1.EventRecordsSet': {
      const raw = (f.records ?? {}) as F;
      const records: Record<string, string> = {};
      for (const k of ['avatar', 'x', 'telegram', 'website', 'text'])
        if (S(raw[k])) records[k] = S(raw[k]);
      await st.tx`update names set records = ${JSON.stringify(records)}::text::jsonb, updated_height = ${st.height} where name = ${name}`;
      return;
    }
  }
}

// ------------------------------------------------------------------ NFT

interface CollectionInfo {
  name: string;
  base_uri: string;
  placeholder_uri: string;
}

async function collection(st: NftOutput, address: string): Promise<CollectionInfo | null> {
  const [row] = await st.tx<
    CollectionInfo[]
  >`select name, base_uri, placeholder_uri from nft_collections where address = ${address}`;
  return row ?? null;
}

/** Handles one NFT event and returns extra activity roles for the wallet feed. */
export async function handleNftEvent(st: NftOutput, ev: Ev, f: F, t: ParsedTx): Promise<NftRole[]> {
  switch (ev.type) {
    // ---------------------------------------------------------------- x/nftlaunch
    case 'degen.nftlaunch.v1.EventCollectionCreated': {
      const address = S(f.collection);
      const phases = phasesFromEvent(f.phases);
      const baseUri = S(f.base_uri);
      await st.tx`
        insert into nft_collections (address, creator, symbol, name, description, image, base_uri, placeholder_uri, max_supply,
          royalty_bps, royalty_recipient, transferable, admin_mint, revealed, phases, phase_minted, created_height, created_at)
        values (${address}, ${S(f.creator)}, ${S(f.symbol)}, ${S(f.name)}, ${S(f.description)}, ${displayUrl(S(f.image_uri))},
          ${baseUri}, ${S(f.placeholder_uri)}, ${N(f.max_supply)}, ${N(f.royalty_bps)}, ${S(f.royalty_recipient) || S(f.creator)},
          ${f.transferable === true}, ${f.admin_mint === true}, ${baseUri !== ''}, ${JSON.stringify(phases)}::text::jsonb,
          ${JSON.stringify(phases.map(() => 0))}::text::jsonb, ${st.height}, ${st.time})
        on conflict (address) do nothing`;
      st.markCollection(address);
      return [];
    }
    case 'degen.nftlaunch.v1.EventPhasesUpdated': {
      const phases = phasesFromEvent(f.phases);
      await st.tx`update nft_collections set phases = ${JSON.stringify(phases)}::text::jsonb,
        phase_minted = ${JSON.stringify(phases.map(() => 0))}::text::jsonb where address = ${S(f.collection)}`;
      st.markCollection(S(f.collection));
      return [];
    }
    case 'cosmos.nft.v1beta1.EventMint': {
      const c = S(f.class_id);
      const id = S(f.id);
      const owner = S(f.owner);
      const info = await collection(st, c);
      const uri = info ? tokenUri(info.base_uri, info.placeholder_uri, id) : null;
      await st.tx`
        insert into nft_items (collection, nft_id, num, owner, metadata_uri, metadata_status, minted_height, minted_at)
        values (${c}, ${id}, ${N(id)}, ${owner}, ${uri}, ${uri ? 'pending' : 'error'}, ${st.height}, ${st.time})
        on conflict (collection, nft_id) do nothing`;
      if (uri) st.queueMetadata();
      st.touch(owner, t);
      return [];
    }
    case 'degen.nftlaunch.v1.EventMinted': {
      const c = S(f.collection);
      const ids = Array.isArray(f.ids) ? (f.ids as unknown[]).map(S) : [];
      const minter = S(f.minter);
      const paid = B(f.paid);
      const fee = B(f.fee);
      const phase = N(f.phase_index);
      const each = ids.length ? paid / BigInt(ids.length) : 0n; // exact: paid = price × quantity
      await st.tx`
        update nft_collections set minted = minted + ${ids.length}, proceeds = proceeds + ${(paid - fee).toString()}::numeric,
          phase_minted = jsonb_set(phase_minted, array[${String(phase)}::text],
            to_jsonb(coalesce((phase_minted ->> ${phase}::int)::int, 0) + ${ids.length}::int), true)
        where address = ${c}`;
      for (const [i, id] of ids.entries())
        await addActivity(st, t, evId(st, t, ev, i), ev, {
          kind: 'mint',
          collection: c,
          nftId: id,
          from: null,
          to: minter,
          price: each,
        });
      return [];
    }
    case 'degen.nftlaunch.v1.EventAdminMinted': {
      const c = S(f.collection);
      const ids = Array.isArray(f.ids) ? (f.ids as unknown[]).map(S) : [];
      const recipients = Array.isArray(f.recipients) ? (f.recipients as unknown[]).map(S) : [];
      const creator = S(f.creator);
      await st.tx`update nft_collections set minted = minted + ${ids.length} where address = ${c}`;
      const roles: NftRole[] = [];
      for (const [i, id] of ids.entries()) {
        const to = recipients[i] ?? null;
        await addActivity(st, t, evId(st, t, ev, i), ev, {
          kind: 'mint',
          collection: c,
          nftId: id,
          from: null,
          to,
          price: null,
        });
        if (to && to !== creator)
          roles.push({
            address: to,
            kind: 'nft_mint',
            counterparty: creator,
            summary: `Received NFT #${id} from ${shorten(creator)}`,
          });
      }
      return roles;
    }
    case 'degen.nftlaunch.v1.EventRevealed': {
      const c = S(f.collection);
      const base = S(f.base_uri);
      await st.tx`update nft_collections set base_uri = ${base}, revealed = ${base !== ''} where address = ${c}`;
      // Every item gets its final URI and is fetched again by the metadata worker.
      await st.tx`update nft_items set metadata_uri = ${base} || nft_id || ${TOKEN_URI_SUFFIX}, metadata_status = 'pending',
        metadata_error = null, metadata_attempts = 0, metadata_next_at = now() where collection = ${c}`;
      st.markCollection(c);
      st.queueMetadata();
      return [];
    }
    case 'degen.nftlaunch.v1.EventMetadataFrozen':
      await st.tx`update nft_collections set metadata_frozen = true where address = ${S(f.collection)}`;
      return [];
    case 'degen.nftlaunch.v1.EventProceedsWithdrawn':
      await st.tx`update nft_collections set proceeds = 0 where address = ${S(f.collection)}`;
      return [];

    // ---------------------------------------------------------------- x/nft moves
    case 'cosmos.nft.v1beta1.EventSend': {
      const c = S(f.class_id);
      const id = S(f.id);
      const from = S(f.sender);
      const to = S(f.receiver);
      if (to === ESCROW) {
        await st.tx`update nft_items set escrow = true where collection = ${c} and nft_id = ${id}`;
        return [];
      }
      await st.tx`update nft_items set owner = ${to}, escrow = false where collection = ${c} and nft_id = ${id}`;
      st.touch(to, t);
      if (from === ESCROW) return []; // returned or sold out of escrow: the market event explains it
      const aid = evId(st, t, ev);
      await addActivity(st, t, aid, ev, {
        kind: 'transfer',
        collection: c,
        nftId: id,
        from,
        to,
        price: null,
      });
      st.nftTransfers.set(`${t.idx}|${c}|${id}`, aid);
      return [
        {
          address: to,
          kind: 'receive',
          counterparty: from,
          summary: `Received NFT #${id} from ${shorten(from)}`,
        },
      ];
    }

    // ---------------------------------------------------------------- x/nftmarket
    case 'degen.nftmarket.v1.EventListed': {
      const c = S(f.collection);
      const seller = S(f.seller);
      const price = B(f.price);
      await st.tx`
        insert into nft_listings (id, collection, nft_id, seller, price, expires_at, created_height, created_at)
        values (${N(f.listing_id)}, ${c}, ${S(f.nft_id)}, ${seller}, ${price.toString()}, ${time(f.expires_at)}, ${st.height}, ${st.time})
        on conflict (id) do nothing`;
      await addActivity(st, t, evId(st, t, ev), ev, {
        kind: 'list',
        collection: c,
        nftId: S(f.nft_id),
        from: seller,
        to: null,
        price,
      });
      return [];
    }
    case 'degen.nftmarket.v1.EventListingCancelled': {
      const c = S(f.collection);
      const reason = CLOSE_REASON[S(f.reason)] ?? 'cancelled';
      await st.tx`update nft_listings set active = false, closed_reason = ${reason}, closed_height = ${st.height}
        where id = ${N(f.listing_id)}`;
      if (reason !== 'sold_via_offer')
        await addActivity(st, t, evId(st, t, ev), ev, {
          kind: 'cancel',
          collection: c,
          nftId: S(f.nft_id),
          from: S(f.seller),
          to: null,
          price: null,
        });
      else st.markCollection(c);
      return [];
    }
    case 'degen.nftmarket.v1.EventSale': {
      const c = S(f.collection);
      const id = S(f.nft_id);
      const seller = S(f.seller);
      const buyer = S(f.buyer);
      const price = B(f.price);
      const kind = SALE_KIND[S(f.kind)] ?? 'listing';
      await st.tx`
        insert into nft_sales (id, collection, nft_id, seller, buyer, price, royalty, fee, kind, height, ts, tx_hash)
        values (${evId(st, t, ev)}, ${c}, ${id}, ${seller}, ${buyer}, ${price.toString()}, ${B(f.royalty).toString()},
          ${B(f.fee).toString()}, ${kind}, ${st.height}, ${st.time}, ${t.hash})
        on conflict (id) do nothing`;
      const listingId = N(f.listing_id);
      if (listingId > 0)
        await st.tx`update nft_listings set active = false, closed_reason = 'sold', closed_height = ${st.height} where id = ${listingId}`;
      const offerId = N(f.offer_id);
      if (offerId > 0) {
        const remaining = N(f.offer_remaining);
        await st.tx`update nft_offers set remaining = ${remaining}, active = ${remaining > 0} where id = ${offerId}`;
      }
      await st.tx`update nft_items set last_sale = ${price.toString()} where collection = ${c} and nft_id = ${id}`;
      // A direct seller → bidder move of an accepted offer is part of the sale, not a transfer.
      const k = `${t.idx}|${c}|${id}`;
      const transfer = st.nftTransfers.get(k);
      if (transfer) {
        await st.tx`delete from nft_activity where id = ${transfer}`;
        st.dropNftActivity(transfer);
        st.nftTransfers.delete(k);
      }
      await addActivity(st, t, evId(st, t, ev), ev, {
        kind: 'sale',
        collection: c,
        nftId: id,
        from: seller,
        to: buyer,
        price,
      });
      st.touch(seller, t);
      st.touch(buyer, t);
      return [
        {
          address: seller,
          kind: 'nft_sell',
          counterparty: buyer,
          summary: `Sold NFT #${id} to ${shorten(buyer)}`,
        },
        {
          address: buyer,
          kind: 'nft_buy',
          counterparty: seller,
          summary: `Bought NFT #${id} from ${shorten(seller)}`,
        },
      ];
    }
    case 'degen.nftmarket.v1.EventOfferMade': {
      const c = S(f.collection);
      const bidder = S(f.bidder);
      const ppi = B(f.price_per_item);
      const qty = N(f.quantity) || 1;
      const kind = S(f.kind) === 'OFFER_KIND_COLLECTION' ? 'collection' : 'item';
      const nftId = S(f.nft_id) || null;
      await st.tx`
        insert into nft_offers (id, kind, collection, nft_id, bidder, price_per_item, quantity, remaining, expires_at, created_height, created_at)
        values (${N(f.offer_id)}, ${kind}, ${c}, ${nftId}, ${bidder}, ${ppi.toString()}, ${qty}, ${qty}, ${time(f.expires_at)},
          ${st.height}, ${st.time})
        on conflict (id) do nothing`;
      await addActivity(st, t, evId(st, t, ev), ev, {
        kind: 'offer',
        collection: c,
        nftId,
        from: bidder,
        to: null,
        price: ppi,
      });
      return [];
    }
    case 'degen.nftmarket.v1.EventOfferCancelled': {
      await st.tx`update nft_offers set active = false where id = ${N(f.offer_id)}`;
      st.markCollection(S(f.collection));
      return [];
    }
  }
  return [];
}
