// Package keeper implements x/amm: constant-product pools, multi-hop swaps and LP shares (01 §7).
package keeper

import (
	"context"
	"errors"
	"fmt"

	"cosmossdk.io/collections"
	"cosmossdk.io/core/address"
	corestore "cosmossdk.io/core/store"
	"github.com/cosmos/cosmos-sdk/codec"

	"github.com/slipperyjar/degen-chain/chain/x/amm/types"
)

// Keeper of x/amm. It implements types.AMMKeeper.
type Keeper struct {
	cdc          codec.BinaryCodec
	storeService corestore.KVStoreService
	addressCodec address.Codec
	authority    []byte

	authKeeper  types.AccountKeeper
	bankKeeper  types.BankKeeper
	tokenKeeper types.TokenKeeper

	Schema collections.Schema
	Params collections.Item[types.Params]
	// Pools maps pool id → Pool.
	Pools collections.Map[uint64, types.Pool]
	// PoolsByPair maps (denom0, denom1, fee_bps) → pool id.
	PoolsByPair collections.Map[collections.Triple[string, string, uint32], uint64]
	// PoolsByDenom is the set of (denom, pool id); every pool is listed under both denoms.
	PoolsByDenom collections.KeySet[collections.Pair[string, uint64]]
	// NextPoolID is the id of the next pool.
	NextPoolID collections.Sequence
}

var _ types.AMMKeeper = Keeper{}

// NewKeeper creates the x/amm keeper. authority may send MsgUpdateParams (gov by default).
func NewKeeper(
	cdc codec.BinaryCodec,
	storeService corestore.KVStoreService,
	addressCodec address.Codec,
	authority []byte,
	authKeeper types.AccountKeeper,
	bankKeeper types.BankKeeper,
	tokenKeeper types.TokenKeeper,
) Keeper {
	if _, err := addressCodec.BytesToString(authority); err != nil {
		panic(fmt.Sprintf("invalid x/amm authority: %v", err))
	}
	if authKeeper.GetModuleAddress(types.ModuleName) == nil {
		panic("the x/amm module account is not registered")
	}

	sb := collections.NewSchemaBuilder(storeService)
	k := Keeper{
		cdc:          cdc,
		storeService: storeService,
		addressCodec: addressCodec,
		authority:    authority,
		authKeeper:   authKeeper,
		bankKeeper:   bankKeeper,
		tokenKeeper:  tokenKeeper,

		Params: collections.NewItem(sb, types.ParamsKey, "params", codec.CollValue[types.Params](cdc)),
		Pools:  collections.NewMap(sb, types.PoolsKey, "pools", collections.Uint64Key, codec.CollValue[types.Pool](cdc)),
		PoolsByPair: collections.NewMap(sb, types.PoolsByPairKey, "pools_by_pair",
			collections.TripleKeyCodec(collections.StringKey, collections.StringKey, collections.Uint32Key), collections.Uint64Value),
		PoolsByDenom: collections.NewKeySet(sb, types.PoolsByDenomKey, "pools_by_denom",
			collections.PairKeyCodec(collections.StringKey, collections.Uint64Key)),
		NextPoolID: collections.NewSequence(sb, types.NextPoolIDKey, "next_pool_id"),
	}
	schema, err := sb.Build()
	if err != nil {
		panic(err)
	}
	k.Schema = schema
	return k
}

// GetAuthority returns the bech32 authority address.
func (k Keeper) GetAuthority() string {
	s, _ := k.addressCodec.BytesToString(k.authority)
	return s
}

// GetParams implements types.AMMKeeper.
func (k Keeper) GetParams(ctx context.Context) (types.Params, error) {
	return k.Params.Get(ctx)
}

// GetPool implements types.AMMKeeper.
func (k Keeper) GetPool(ctx context.Context, poolID uint64) (types.Pool, error) {
	p, err := k.Pools.Get(ctx, poolID)
	if errors.Is(err, collections.ErrNotFound) {
		return types.Pool{}, types.ErrPoolNotFound.Wrapf("pool %d", poolID)
	}
	return p, err
}

// GetPoolByPair returns the pool of (denomA, denomB, feeBps) in any denom order.
func (k Keeper) GetPoolByPair(ctx context.Context, denomA, denomB string, feeBps uint32) (types.Pool, error) {
	d0, d1 := types.SortDenoms(denomA, denomB)
	id, err := k.PoolsByPair.Get(ctx, collections.Join3(d0, d1, feeBps))
	if errors.Is(err, collections.ErrNotFound) {
		return types.Pool{}, types.ErrPoolNotFound.Wrapf("%s / %s at %d bps", d0, d1, feeBps)
	}
	if err != nil {
		return types.Pool{}, err
	}
	return k.GetPool(ctx, id)
}

// PoolsByDenomList returns every pool that trades denom, by id.
func (k Keeper) PoolsByDenomList(ctx context.Context, denom string) ([]types.Pool, error) {
	var out []types.Pool
	rng := collections.NewPrefixedPairRange[string, uint64](denom)
	err := k.PoolsByDenom.Walk(ctx, rng, func(key collections.Pair[string, uint64]) (bool, error) {
		p, err := k.GetPool(ctx, key.K2())
		if err != nil {
			return true, err
		}
		out = append(out, p)
		return false, nil
	})
	return out, err
}

// HasGraduationPool reports whether a graduation pool for denom exists, i.e. its launchpad curve
// has completed.
func (k Keeper) HasGraduationPool(ctx context.Context, denom string) (bool, error) {
	found := false
	rng := collections.NewPrefixedPairRange[string, uint64](denom)
	err := k.PoolsByDenom.Walk(ctx, rng, func(key collections.Pair[string, uint64]) (bool, error) {
		p, err := k.GetPool(ctx, key.K2())
		if err != nil {
			return true, err
		}
		found = p.Source == types.POOL_SOURCE_GRADUATION
		return found, nil
	})
	return found, err
}

// setPool stores a pool (the indexes never change after creation).
func (k Keeper) setPool(ctx context.Context, p types.Pool) error {
	return k.Pools.Set(ctx, p.Id, p)
}

// addPool stores a new pool with its indexes.
func (k Keeper) addPool(ctx context.Context, p types.Pool) error {
	if err := k.Pools.Set(ctx, p.Id, p); err != nil {
		return err
	}
	if err := k.PoolsByPair.Set(ctx, collections.Join3(p.Denom0, p.Denom1, p.FeeBps), p.Id); err != nil {
		return err
	}
	if err := k.PoolsByDenom.Set(ctx, collections.Join(p.Denom0, p.Id)); err != nil {
		return err
	}
	if err := k.PoolsByDenom.Set(ctx, collections.Join(p.Denom1, p.Id)); err != nil {
		return err
	}
	k.bankKeeper.SetDenomMetaData(ctx, types.LPMetadata(p))
	return nil
}
