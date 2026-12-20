package types

import (
	"context"

	"cosmossdk.io/core/address"
	"cosmossdk.io/x/nft"
	sdk "github.com/cosmos/cosmos-sdk/types"
)

// AccountKeeper is what x/nftmarket needs from x/auth.
type AccountKeeper interface {
	AddressCodec() address.Codec
	GetModuleAddress(moduleName string) sdk.AccAddress
	GetAccount(ctx context.Context, addr sdk.AccAddress) sdk.AccountI
}

// BankKeeper is what x/nftmarket needs from x/bank.
type BankKeeper interface {
	SendCoins(ctx context.Context, fromAddr, toAddr sdk.AccAddress, amt sdk.Coins) error
	SendCoinsFromAccountToModule(ctx context.Context, senderAddr sdk.AccAddress, recipientModule string, amt sdk.Coins) error
	SendCoinsFromModuleToAccount(ctx context.Context, senderModule string, recipientAddr sdk.AccAddress, amt sdk.Coins) error
	SendCoinsFromModuleToModule(ctx context.Context, senderModule, recipientModule string, amt sdk.Coins) error
	BlockedAddr(addr sdk.AccAddress) bool
	GetBalance(ctx context.Context, addr sdk.AccAddress, denom string) sdk.Coin
}

// NFTKeeper is what x/nftmarket needs from x/nft: ownership and escrow transfers.
type NFTKeeper interface {
	HasClass(ctx context.Context, classID string) bool
	HasNFT(ctx context.Context, classID, nftID string) bool
	GetOwner(ctx context.Context, classID, nftID string) sdk.AccAddress
	Transfer(ctx context.Context, classID, nftID string, receiver sdk.AccAddress) error
	GetBalance(ctx context.Context, classID string, owner sdk.AccAddress) uint64
	GetClasses(ctx context.Context) []*nft.Class
}

// NFTLaunchKeeper is what x/nftmarket needs from x/nftlaunch: royalties and the soulbound flag.
type NFTLaunchKeeper interface {
	Royalty(ctx context.Context, classID string) (bps uint32, recipient sdk.AccAddress, err error)
	IsTransferable(ctx context.Context, classID string) (bool, error)
}
