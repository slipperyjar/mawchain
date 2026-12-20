-- P15 · Degen Market: allowlists and collection folders published through POST /v1/media/collection,
-- collection banners, and indexes for the profile lists (02 §3, §7).

-- An allowlist is content-addressed by its merkle root (01 §10): the same root always names the same
-- address list, so a row is written once and never changed.
create table if not exists nft_allowlists (
  root text primary key,                     -- 64 lowercase hex characters
  addresses jsonb not null,                  -- sorted unique maw1… accounts
  count integer not null,
  owner text not null,                       -- the session address that published it first
  created_at timestamptz not null default now()
);

-- Published metadata folders `collections/{tmp_id}/` (write-once).
create table if not exists media_collections (
  tmp_id text primary key,                   -- 32 random hex characters
  owner text not null,
  count integer not null,                    -- item documents 1..count
  placeholder boolean not null,
  created_at timestamptz not null default now()
);
create index if not exists media_collections_owner on media_collections (owner, created_at desc);

-- Collection banners, set by the creator (PUT /v1/nft/collections/:addr/profile).
create table if not exists nft_collection_profiles (
  address text primary key,
  banner text,
  updated_at timestamptz not null default now()
);

create index if not exists nft_listings_seller on nft_listings (seller) where active;
create index if not exists nft_offers_bidder on nft_offers (bidder) where active;
create index if not exists nft_items_collection_owner on nft_items (collection, owner);

-- profile activity (GET /wallets/:addr/nft-activity) and the item history (activity ?nft=)
create index if not exists nft_activity_from_h on nft_activity (from_addr, height desc, tx_index desc, event_index desc);
create index if not exists nft_activity_to_h on nft_activity (to_addr, height desc, tx_index desc, event_index desc);
create index if not exists nft_activity_item on nft_activity (collection, nft_id, height desc);
