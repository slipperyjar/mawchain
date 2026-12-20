package types

import "cosmossdk.io/collections"

const (
	// ModuleName is the name of x/names, also its module account and error codespace.
	ModuleName = "names"

	// StoreKey is the KV store key of x/names.
	StoreKey = ModuleName

	// GovModuleName is the default authority of MsgUpdateParams.
	GovModuleName = "gov"
)

// Store prefixes (collections).
var (
	// ParamsKey stores Params.
	ParamsKey = collections.NewPrefix(0)
	// NamesKey maps name → NameRecord.
	NamesKey = collections.NewPrefix(1)
	// NamesByOwnerKey is the set of (owner bytes, name).
	NamesByOwnerKey = collections.NewPrefix(2)
	// PrimaryKey maps address bytes → primary name (reverse resolution).
	PrimaryKey = collections.NewPrefix(3)
)
