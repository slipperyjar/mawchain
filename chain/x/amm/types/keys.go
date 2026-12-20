package types

import "cosmossdk.io/collections"

const (
	// ModuleName is the name of x/amm, also its module account and error codespace.
	ModuleName = "amm"

	// StoreKey is the KV store key of x/amm.
	StoreKey = ModuleName

	// GovModuleName is the default authority of MsgUpdateParams.
	GovModuleName = "gov"
)

// Store prefixes (collections).
var (
	// ParamsKey stores Params.
	ParamsKey = collections.NewPrefix(0)
	// PoolsKey maps pool id → Pool.
	PoolsKey = collections.NewPrefix(1)
	// PoolsByPairKey maps (denom0, denom1, fee_bps) → pool id (unique index).
	PoolsByPairKey = collections.NewPrefix(2)
	// PoolsByDenomKey is the set of (denom, pool id) pairs; every pool is indexed under both denoms.
	PoolsByDenomKey = collections.NewPrefix(3)
	// NextPoolIDKey is the sequence of pool ids.
	NextPoolIDKey = collections.NewPrefix(4)
)
