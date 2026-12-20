package types

import (
	"context"

	"cosmossdk.io/core/address"
	sdkmath "cosmossdk.io/math"
	sdk "github.com/cosmos/cosmos-sdk/types"

	tokentypes "github.com/slipperyjar/degen-chain/chain/x/token/types"
)

// AccountKeeper is what x/bridge needs from x/auth.
type AccountKeeper interface {
	AddressCodec() address.Codec
	GetModuleAddress(moduleName string) sdk.AccAddress
	GetAccount(ctx context.Context, addr sdk.AccAddress) sdk.AccountI
}

// BankKeeper is what x/bridge needs from x/bank.
type BankKeeper interface {
	BlockedAddr(addr sdk.AccAddress) bool
	GetSupply(ctx context.Context, denom string) sdk.Coin
}

// TokenKeeper is what x/bridge needs from x/token: wrapped tokens are x/token tokens with
// origin = ORIGIN_BRIDGE and the bridge module account as mint admin.
type TokenKeeper interface {
	CreateTokenFor(ctx context.Context, req tokentypes.CreateTokenRequest) (tokentypes.Token, error)
	GetToken(ctx context.Context, ta []byte) (tokentypes.Token, error)
	MintTo(ctx context.Context, ta []byte, amount sdkmath.Int, recipient sdk.AccAddress) error
	BurnFrom(ctx context.Context, ta []byte, amount sdkmath.Int, owner sdk.AccAddress) error
}
