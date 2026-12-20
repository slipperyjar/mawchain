package keeper

import (
	"context"
	"math"
	"time"

	"cosmossdk.io/collections"
	sdk "github.com/cosmos/cosmos-sdk/types"

	"github.com/slipperyjar/degen-chain/chain/x/nftmarket/types"
)

// EndBlocker removes expired listings and offers, at most cleanup_per_block entries per block
// (listings first), returning NFTs to sellers and escrow to bidders (01 §11). Expired entries
// are already unusable before the cleanup: Buy and Accept check expires_at themselves.
//
// Each entry is closed in its own cache context. If closing fails (it cannot with consistent
// state), the entry only leaves the expiry queue and the error is logged: an EndBlocker error
// would halt the chain, and the owner can still cancel the entry by hand.
func (k Keeper) EndBlocker(ctx context.Context) error {
	p, err := k.Params.Get(ctx)
	if err != nil {
		return err
	}
	sdkCtx := sdk.UnwrapSDKContext(ctx)
	budget := int(p.CleanupPerBlock)
	now := sdkCtx.BlockTime()

	listingIDs, err := dueIDs(ctx, k.ListingExpiry, now, budget)
	if err != nil {
		return err
	}
	for _, key := range listingIDs {
		cacheCtx, write := sdkCtx.CacheContext()
		err := func() error {
			l, err := k.GetListing(cacheCtx, key.K2())
			if err != nil {
				return err
			}
			return k.closeListing(cacheCtx, l, types.CLOSE_REASON_EXPIRED)
		}()
		if err != nil {
			sdkCtx.Logger().Error("nftmarket: cannot close expired listing", "id", key.K2(), "err", err)
			if err := k.ListingExpiry.Remove(ctx, key); err != nil {
				return err
			}
			continue
		}
		write()
	}

	offerIDs, err := dueIDs(ctx, k.OfferExpiry, now, budget-len(listingIDs))
	if err != nil {
		return err
	}
	for _, key := range offerIDs {
		cacheCtx, write := sdkCtx.CacheContext()
		err := func() error {
			o, err := k.GetOffer(cacheCtx, key.K2())
			if err != nil {
				return err
			}
			return k.closeOffer(cacheCtx, o, types.CLOSE_REASON_EXPIRED)
		}()
		if err != nil {
			sdkCtx.Logger().Error("nftmarket: cannot close expired offer", "id", key.K2(), "err", err)
			if err := k.OfferExpiry.Remove(ctx, key); err != nil {
				return err
			}
			continue
		}
		write()
	}
	return nil
}

// dueIDs returns up to limit keys of an expiry queue with expires_at <= now, oldest first.
func dueIDs(ctx context.Context, queue collections.KeySet[collections.Pair[int64, uint64]], now time.Time, limit int) ([]collections.Pair[int64, uint64], error) {
	if limit <= 0 {
		return nil, nil
	}
	rng := new(collections.Range[collections.Pair[int64, uint64]]).EndInclusive(collections.Join(types.ExpiryKey(now), uint64(math.MaxUint64)))
	iter, err := queue.Iterate(ctx, rng)
	if err != nil {
		return nil, err
	}
	defer iter.Close()
	var out []collections.Pair[int64, uint64]
	for ; iter.Valid() && len(out) < limit; iter.Next() {
		key, err := iter.Key()
		if err != nil {
			return nil, err
		}
		out = append(out, key)
	}
	return out, nil
}
