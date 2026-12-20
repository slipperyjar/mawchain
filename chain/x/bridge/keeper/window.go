package keeper

import (
	"context"
	"errors"
	"time"

	"cosmossdk.io/collections"
	sdkmath "cosmossdk.io/math"

	"github.com/slipperyjar/degen-chain/chain/x/bridge/types"
)

// The rolling limit window of an asset holds one entry per mint and burn of the last 24 h. Its
// sum is kept in WindowUsed, and expired entries are pruned from the oldest end, so each update
// costs O(expired entries) instead of a walk over the whole day.

func expired(entry types.WindowEntry, now time.Time) bool {
	return !now.Before(entry.Time.Add(LimitWindow))
}

func (k Keeper) windowUsed(ctx context.Context, ta []byte) (sdkmath.Int, error) {
	used, err := k.WindowUsed.Get(ctx, ta)
	if errors.Is(err, collections.ErrNotFound) {
		return sdkmath.ZeroInt(), nil
	}
	return used, err
}

// pruneWindow removes the expired entries of ta and returns the sum of the rest.
func (k Keeper) pruneWindow(ctx context.Context, ta []byte) (sdkmath.Int, error) {
	used, err := k.windowUsed(ctx, ta)
	if err != nil {
		return used, err
	}
	now := blockTime(ctx)
	rng := collections.NewPrefixedPairRange[[]byte, uint64](ta)
	var drop []collections.Pair[[]byte, uint64]
	err = k.Window.Walk(ctx, rng, func(key collections.Pair[[]byte, uint64], e types.WindowEntry) (bool, error) {
		if !expired(e, now) {
			return true, nil
		}
		drop = append(drop, key)
		used = used.Sub(e.Amount)
		return false, nil
	})
	if err != nil {
		return used, err
	}
	for _, key := range drop {
		if err := k.Window.Remove(ctx, key); err != nil {
			return used, err
		}
	}
	if len(drop) > 0 {
		if used.IsZero() {
			err = k.WindowUsed.Remove(ctx, ta)
		} else {
			err = k.WindowUsed.Set(ctx, ta, used)
		}
	}
	return used, err
}

// addWindow records a mint or burn of amount at the block time.
func (k Keeper) addWindow(ctx context.Context, ta []byte, amount sdkmath.Int) error {
	used, err := k.windowUsed(ctx, ta)
	if err != nil {
		return err
	}
	seq, err := k.WindowSeq.Next(ctx)
	if err != nil {
		return err
	}
	if err := k.Window.Set(ctx, collections.Join(ta, seq), types.WindowEntry{Time: blockTime(ctx), Amount: amount}); err != nil {
		return err
	}
	return k.WindowUsed.Set(ctx, ta, used.Add(amount))
}

// WindowState is the read-only view of an asset's window at the block time: the sum of live
// entries and when the oldest one expires (zero time when the window is empty).
func (k Keeper) WindowState(ctx context.Context, ta []byte) (sdkmath.Int, time.Time, error) {
	used, err := k.windowUsed(ctx, ta)
	if err != nil {
		return used, time.Time{}, err
	}
	now := blockTime(ctx)
	var next time.Time
	rng := collections.NewPrefixedPairRange[[]byte, uint64](ta)
	err = k.Window.Walk(ctx, rng, func(_ collections.Pair[[]byte, uint64], e types.WindowEntry) (bool, error) {
		if expired(e, now) {
			used = used.Sub(e.Amount)
			return false, nil
		}
		next = e.Time.Add(LimitWindow).UTC()
		return true, nil
	})
	return used, next, err
}

// fitsOutbound: a burn must fit the remaining daily limit.
func fitsOutbound(used, amount, limit sdkmath.Int) bool {
	return used.Add(amount).LTE(limit)
}

// fitsInbound: a mint must fit the remaining daily limit, except that a deposit larger than the
// whole limit mints alone once the window is empty. Deposits are already locked on the origin
// network, so they must always mint eventually; the limit only spreads them over time.
func fitsInbound(used, amount, limit sdkmath.Int) bool {
	return used.Add(amount).LTE(limit) || (used.IsZero() && amount.GT(limit))
}
