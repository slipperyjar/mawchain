package types

import (
	"context"

	"cosmossdk.io/core/address"
	sdkmath "cosmossdk.io/math"
	sdk "github.com/cosmos/cosmos-sdk/types"

	ammtypes "github.com/slipperyjar/degen-chain/chain/x/amm/types"
	tokentypes "github.com/slipperyjar/degen-chain/chain/x/token/types"
)

// AccountKeeper is what x/launchpad needs from x/auth.
type AccountKeeper interface {
	AddressCodec() address.Codec
	GetModuleAddress(moduleName string) sdk.AccAddress
}

// BankKeeper is what x/launchpad needs from x/bank.
type BankKeeper interface {
	SendCoinsFromModuleToAccount(ctx context.Context, senderModule string, recipientAddr sdk.AccAddress, amt sdk.Coins) error
	SendCoinsFromAccountToModule(ctx context.Context, senderAddr sdk.AccAddress, recipientModule string, amt sdk.Coins) error
	SendCoinsFromModuleToModule(ctx context.Context, senderModule, recipientModule string, amt sdk.Coins) error
	GetBalance(ctx context.Context, addr sdk.AccAddress, denom string) sdk.Coin
}

// TokenKeeper is what x/launchpad needs from x/token.
type TokenKeeper interface {
	CreateTokenFor(ctx context.Context, req tokentypes.CreateTokenRequest) (tokentypes.Token, error)
}

// AMMKeeper is what x/launchpad needs from x/amm: the graduation pool.
type AMMKeeper interface {
	CreatePoolFrom(ctx context.Context, creatorModule string, coinA, coinB sdk.Coin, feeBps uint32, source ammtypes.PoolSource) (uint64, sdkmath.Int, error)
	GetParams(ctx context.Context) (ammtypes.Params, error)
}
