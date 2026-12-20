package types

import (
	"context"

	"cosmossdk.io/core/address"
	"cosmossdk.io/x/nft"
	sdk "github.com/cosmos/cosmos-sdk/types"
)

// AccountKeeper is what x/nftlaunch needs from x/auth.
type AccountKeeper interface {
	AddressCodec() address.Codec
	GetModuleAddress(moduleName string) sdk.AccAddress
	GetAccount(ctx context.Context, addr sdk.AccAddress) sdk.AccountI
}

// BankKeeper is what x/nftlaunch needs from x/bank.
type BankKeeper interface {
	SendCoinsFromAccountToModule(ctx context.Context, senderAddr sdk.AccAddress, recipientModule string, amt sdk.Coins) error
	SendCoinsFromModuleToAccount(ctx context.Context, senderModule string, recipientAddr sdk.AccAddress, amt sdk.Coins) error
	BlockedAddr(addr sdk.AccAddress) bool
	GetBalance(ctx context.Context, addr sdk.AccAddress, denom string) sdk.Coin
}

// NFTKeeper is what x/nftlaunch needs from x/nft (cosmossdk.io/x/nft): classes and minting.
type NFTKeeper interface {
	SaveClass(ctx context.Context, class nft.Class) error
	HasClass(ctx context.Context, classID string) bool
	Mint(ctx context.Context, token nft.NFT, receiver sdk.AccAddress) error
	HasNFT(ctx context.Context, classID, nftID string) bool
	GetTotalSupply(ctx context.Context, classID string) uint64
}
