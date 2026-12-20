package types

import "cosmossdk.io/collections"

const (
	// ModuleName is the name of x/launchpad, also its module account and error codespace.
	ModuleName = "launchpad"

	// StoreKey is the KV store key of x/launchpad.
	StoreKey = ModuleName

	// GovModuleName is the default authority of MsgUpdateParams.
	GovModuleName = "gov"

	// TokenDecimals of every launchpad token (01 §8).
	TokenDecimals = 6
)

// Store prefixes (collections).
var (
	// ParamsKey stores Params.
	ParamsKey = collections.NewPrefix(0)
	// CurvesKey maps TA bytes → Curve.
	CurvesKey = collections.NewPrefix(1)
	// CurvesByCreatorKey is the set of (creator bytes, TA bytes).
	CurvesByCreatorKey = collections.NewPrefix(2)
	// CurvesByStatusKey is the set of (complete, TA bytes).
	CurvesByStatusKey = collections.NewPrefix(3)
)
