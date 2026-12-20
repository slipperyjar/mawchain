package types

import (
	"context"

	"cosmossdk.io/core/address"
	sdkmath "cosmossdk.io/math"
	sdk "github.com/cosmos/cosmos-sdk/types"
	banktypes "github.com/cosmos/cosmos-sdk/x/bank/types"

	tokentypes "github.com/slipperyjar/degen-chain/chain/x/token/types"
)

// AccountKeeper is what x/amm needs from x/auth.
type AccountKeeper interface {
	AddressCodec() address.Codec
	GetModuleAddress(moduleName string) sdk.AccAddress
}

// BankKeeper is what x/amm needs from x/bank.
type BankKeeper interface {
	MintCoins(ctx context.Context, moduleName string, amt sdk.Coins) error
	BurnCoins(ctx context.Context, moduleName string, amt sdk.Coins) error
	SendCoinsFromModuleToAccount(ctx context.Context, senderModule string, recipientAddr sdk.AccAddress, amt sdk.Coins) error
	SendCoinsFromAccountToModule(ctx context.Context, senderAddr sdk.AccAddress, recipientModule string, amt sdk.Coins) error
	SendCoinsFromModuleToModule(ctx context.Context, senderModule, recipientModule string, amt sdk.Coins) error
	GetAllBalances(ctx context.Context, addr sdk.AccAddress) sdk.Coins
	GetSupply(ctx context.Context, denom string) sdk.Coin
	SetDenomMetaData(ctx context.Context, denomMetaData banktypes.Metadata)
}

// TokenKeeper is what x/amm needs from x/token: the origin of a token decides whether users may
// open a pool with it (launchpad tokens only after graduation).
type TokenKeeper interface {
	GetTokenByDenom(ctx context.Context, denom string) (tokentypes.Token, error)
}

// AMMKeeper is the API x/amm offers to other modules (x/launchpad graduation, quotes).
type AMMKeeper interface {
	// CreatePoolFrom creates a pool funded by the module account creatorModule, which also
	// receives the LP shares (isqrt(a*b) - MINIMUM_LIQUIDITY). No pool creation fee is charged.
	CreatePoolFrom(ctx context.Context, creatorModule string, coinA, coinB sdk.Coin, feeBps uint32, source PoolSource) (poolID uint64, shares sdkmath.Int, err error)
	// GetPool returns a pool or ErrPoolNotFound.
	GetPool(ctx context.Context, poolID uint64) (Pool, error)
	// GetParams returns the module parameters.
	GetParams(ctx context.Context) (Params, error)
}
