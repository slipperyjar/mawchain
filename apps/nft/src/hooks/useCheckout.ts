/**
 * Atomic buy of 1–20 listings (P15 §2): every line is re-read from the chain right before the
 * signature. When anything changed (sold, cancelled, expired, repriced, own listing), the rebuilt
 * cart is returned for the buyer to confirm again and nothing is signed. Otherwise one
 * `MsgBuy{listing_ids, max_total}` goes out with `max_total` = the sum the buyer saw, so the chain
 * reverts the whole sweep if any price moved in between.
 */
import { useDegen, useWallet } from '@degen/react';
import { WalletError, msgs, type TxResult } from '@degen/sdk';
import { useCallback, useState } from 'react';
import { rebuildCart, type CartLine, type ChainListing, type RebuildResult } from '../lib/cart';
import { useUi } from '../state/ui';
import { chainNow } from './useChainClock';
import { useTxAction } from './useTxAction';

const tsMs = (t: { seconds: string | number | bigint; nanos: number } | undefined) =>
  t ? Number(t.seconds) * 1000 + Math.floor(t.nanos / 1_000_000) : null;

export type CheckoutResult =
  | { status: 'rebuilt'; rebuild: RebuildResult }
  | { status: 'bought'; result: TxResult; lines: CartLine[] };

export function useCheckout() {
  const { client } = useDegen();
  const wallet = useWallet();
  const openConnect = useUi((s) => s.openConnect);
  const { run, busy } = useTxAction();
  const [checking, setChecking] = useState(false);

  /** Fresh chain reads of every line (listing ids are unique per chain). */
  const verify = useCallback(
    async (lines: readonly CartLine[], buyer: string): Promise<RebuildResult> => {
      const map = new Map<number, ChainListing | null>();
      await Promise.all(
        lines.map(async (l) => {
          const c = await client.getListing(l.listingId);
          map.set(
            l.listingId,
            c
              ? {
                  id: Number(c.id),
                  collection: c.collection,
                  nftId: c.nftId,
                  seller: c.seller,
                  price: BigInt(c.price),
                  expiresAt: tsMs(c.expiresAt),
                }
              : null,
          );
        }),
      );
      return rebuildCart(lines, map, buyer, chainNow());
    },
    [client],
  );

  const checkout = useCallback(
    async (lines: readonly CartLine[]): Promise<CheckoutResult> => {
      const buyer = wallet.address;
      if (!buyer) {
        openConnect();
        throw new WalletError('NOT_CONNECTED', 'Connect a wallet first');
      }
      setChecking(true);
      let r: RebuildResult;
      try {
        r = await verify(lines, buyer);
      } finally {
        setChecking(false);
      }
      if (r.changed || r.lines.length === 0) return { status: 'rebuilt', rebuild: r };
      const collections = [...new Set(r.lines.map((l) => l.collection))];
      const result = await run(
        [
          msgs.nftmarket.buy({
            buyer,
            listingIds: r.lines.map((l) => String(l.listingId)),
            maxTotal: r.total,
          }),
        ],
        {
          description:
            r.lines.length === 1
              ? `Buying ${r.lines[0]?.name ?? 'NFT'}`
              : `Sweeping ${r.lines.length} NFTs`,
          collection: collections.length === 1 ? collections[0] : undefined,
          invalidate: collections.map((c) => ['nft', 'item', c]),
        },
      );
      return { status: 'bought', result, lines: r.lines };
    },
    [wallet.address, openConnect, verify, run],
  );

  return { checkout, verify, busy: busy || checking, checking };
}
