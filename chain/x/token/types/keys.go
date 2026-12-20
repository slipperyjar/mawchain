package types

import "cosmossdk.io/collections"

const (
	// ModuleName is the name of x/token, also its module account and error codespace.
	ModuleName = "token"

	// StoreKey is the KV store key of x/token.
	StoreKey = ModuleName

	// GovModuleName is the default authority of MsgUpdateParams and MsgRegisterExternal.
	GovModuleName = "gov"
)

// Store prefixes (collections).
var (
	// ParamsKey stores Params.
	ParamsKey = collections.NewPrefix(0)
	// TokensKey maps TA bytes → Token.
	TokensKey = collections.NewPrefix(1)
	// TokensByDenomKey maps denom → TA bytes (unique index).
	TokensByDenomKey = collections.NewPrefix(2)
	// TokensByCreatorKey is the set of (creator bytes, TA bytes) pairs (multi index).
	TokensByCreatorKey = collections.NewPrefix(3)
)
