/**
 * "In the trench right now" (P16 §1.5): a client-side aggregator of live events from the indexer WS
 * (02 §4) — new coins (`tokens:new`), graduations (`pulse:migrated`), large trades (`trades:{ta}` of
 * the hottest tokens) and NFT mints (`nft:{collection}` of live drops). Pure reducer + one hook; WS
 * messages are batched every 250 ms (00 §9.7). Every row links to the app that owns the entity.
 */
import { useQuery } from '@tanstack/react-query';
import { DENOM } from '@degen/sdk/core';
import type { NftActivity, NftCollection, TokenWithStats, Trade, WsChannel } from '@degen/types';
import { links } from '@degen/ui';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useHub } from './hub-context.tsx';

export type FeedKind = 'launch' | 'graduation' | 'trade' | 'mint';

export interface FeedItem {
  /** stable de-duplication key */
  id: string;
  kind: FeedKind;
  ts: number;
  /** untrusted symbol / collection name — rendered as text through cleanText by the UI */
  subject: string;
  /** token TA or collection address, for the avatar seed */
  seed: string;
  image: string | null;
  /** udegen amount for trades and mints */
  amount: string | null;
  side: 'buy' | 'sell' | null;
  actor: string | null;
  actorName: string | null;
  href: string;
}

export const FEED_MAX = 30;
/** A curve or pool trade at least this big (base units of DEGEN) is a "large trade". */
export const LARGE_TRADE_UDEGEN = 100n * 10n ** BigInt(DENOM.exponent);
/** How many trending tokens are watched for large trades (each is one WS channel). */
export const WATCHED_TOKENS = 20;
export const WATCHED_DROPS = 10;
export const FLUSH_MS = 250;

export function fromToken(t: TokenWithStats, kind: 'launch' | 'graduation'): FeedItem {
  const ta = t.ta ?? t.denom;
  const graduatedAt = t.stats.curve?.graduatedAt ?? null;
  return {
    id: `${kind}:${ta}`,
    kind,
    ts: kind === 'graduation' ? (graduatedAt ?? t.stats.updatedAt) : t.createdAt,
    subject: t.symbol,
    seed: ta,
    image: t.image,
    amount: null,
    side: null,
    actor: kind === 'launch' ? t.creator : null,
    actorName: kind === 'launch' ? t.creatorName : null,
    href:
      kind === 'graduation'
        ? t.stats.topPoolId !== null
          ? links().swap.pool(t.stats.topPoolId)
          : links().screener.token(ta)
        : links().pump.token(ta),
  };
}

export function fromTrade(tr: Trade, symbol: string, image: string | null): FeedItem {
  return {
    id: `trade:${tr.id}`,
    kind: 'trade',
    ts: tr.ts,
    subject: symbol,
    seed: tr.ta,
    image,
    amount: tr.quoteAmount,
    side: tr.side,
    actor: tr.trader,
    actorName: tr.traderName,
    href: tr.venue === 'curve' ? links().pump.token(tr.ta) : links().trade.token(tr.ta),
  };
}

export function fromMint(a: NftActivity, c: Pick<NftCollection, 'name' | 'image'>): FeedItem {
  return {
    id: `mint:${a.id}`,
    kind: 'mint',
    ts: a.ts,
    subject: c.name,
    seed: a.collection,
    image: c.image,
    amount: a.price,
    side: null,
    actor: a.to,
    actorName: null,
    href: a.nftId ? links().nft.item(a.collection, a.nftId) : links().nft.collection(a.collection),
  };
}

export function isLargeTrade(tr: Trade, min: bigint = LARGE_TRADE_UDEGEN): boolean {
  return /^\d+$/.test(tr.quoteAmount) && BigInt(tr.quoteAmount) >= min;
}

/** Merges new items: de-duplicated by id (newest wins), newest first, capped. */
export function mergeFeed(
  prev: readonly FeedItem[],
  incoming: readonly FeedItem[],
  max = FEED_MAX,
): FeedItem[] {
  if (incoming.length === 0) return prev as FeedItem[];
  const byId = new Map<string, FeedItem>();
  for (const it of prev) byId.set(it.id, it);
  for (const it of incoming) byId.set(it.id, it);
  return [...byId.values()].sort((a, b) => b.ts - a.ts || a.id.localeCompare(b.id)).slice(0, max);
}

/**
 * The feed hook: REST seed (latest launches and graduations), then live WS events. Nothing is
 * fetched or subscribed until `enabled` (the section is near the viewport).
 */
export function useLiveFeed(enabled = true): { items: FeedItem[]; ready: boolean } {
  const { api, ws } = useHub();
  const [items, setItems] = useState<FeedItem[]>([]);
  const pending = useRef<FeedItem[]>([]);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const push = useMemo(() => {
    return (it: FeedItem) => {
      pending.current.push(it);
      if (timer.current) return;
      timer.current = setTimeout(() => {
        timer.current = null;
        const batch = pending.current;
        pending.current = [];
        setItems((prev) => mergeFeed(prev, batch));
      }, FLUSH_MS);
    };
  }, []);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  const seed = useQuery({
    queryKey: ['hub', 'feed-seed'],
    queryFn: async ({ signal }) => {
      const [fresh, migrated] = await Promise.all([
        api.tokens({ sort: 'new', status: 'all', limit: 12 }, signal),
        api.pulse('migrated', {}, signal),
      ]);
      return [
        ...fresh.items.map((t) => fromToken(t, 'launch')),
        ...migrated.slice(0, 12).map((t) => fromToken(t, 'graduation')),
      ];
    },
    staleTime: Infinity,
    enabled,
  });
  useEffect(() => {
    if (seed.data) setItems((prev) => mergeFeed(prev, seed.data));
  }, [seed.data]);

  // Hot tokens and live drops decide which per-entity channels to watch; refreshed every minute.
  const watch = useQuery({
    queryKey: ['hub', 'feed-watch'],
    queryFn: async ({ signal }) => {
      const [trending, drops] = await Promise.all([
        api.trending('h1', WATCHED_TOKENS, signal),
        api.nftDrops('live', signal).catch(() => [] as NftCollection[]),
      ]);
      return { trending: trending.slice(0, WATCHED_TOKENS), drops: drops.slice(0, WATCHED_DROPS) };
    },
    refetchInterval: 60_000,
    enabled,
  });

  useEffect(() => {
    if (!enabled) return;
    const offs = [
      ws.subscribe('tokens:new', (t) => push(fromToken(t, 'launch'))),
      ws.subscribe('pulse:migrated', (u) => {
        if (u.op === 'upsert' && u.item.stats.curve?.complete)
          push(fromToken(u.item, 'graduation'));
      }),
    ];
    return () => offs.forEach((off) => off());
  }, [ws, push, enabled]);

  useEffect(() => {
    const w = watch.data;
    if (!w) return;
    const offs: Array<() => void> = [];
    for (const t of w.trending) {
      if (!t.ta) continue;
      const ch: WsChannel = `trades:${t.ta}`;
      offs.push(
        ws.subscribe(ch, (tr) => {
          if (isLargeTrade(tr)) push(fromTrade(tr, t.symbol, t.image));
        }),
      );
    }
    for (const c of w.drops) {
      offs.push(
        ws.subscribe(`nft:${c.address}`, (a) => {
          if (a.kind === 'mint') push(fromMint(a, c));
        }),
      );
    }
    return () => offs.forEach((off) => off());
  }, [ws, push, watch.data]);

  return { items, ready: seed.isSuccess || seed.isError };
}
