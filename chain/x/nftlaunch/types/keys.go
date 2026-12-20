package types

import "cosmossdk.io/collections"

const (
	// ModuleName is the name of x/nftlaunch, also its module account and error codespace.
	ModuleName = "nftlaunch"

	// StoreKey is the KV store key of x/nftlaunch.
	StoreKey = ModuleName

	// GovModuleName is the default authority of MsgUpdateParams.
	GovModuleName = "gov"
)

// Store prefixes (collections).
var (
	// ParamsKey stores Params.
	ParamsKey = collections.NewPrefix(0)
	// CollectionsKey maps collection address (x/nft class_id) → Collection.
	CollectionsKey = collections.NewPrefix(1)
	// CollectionsByCreatorKey is the set of (creator bytes, collection address) pairs.
	CollectionsByCreatorKey = collections.NewPrefix(2)
	// MintedByKey maps (collection, phase index, minter bytes) → NFTs minted (per_wallet_limit).
	MintedByKey = collections.NewPrefix(3)
)
