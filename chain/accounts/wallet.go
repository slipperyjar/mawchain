package accounts

import (
	"context"
	"fmt"

	sdk "github.com/cosmos/cosmos-sdk/types"
)

// WalletAddressLength is the length of account addresses that have a key (secp256k1). Token and
// Collection Addresses have 32 bytes and no key.
const WalletAddressLength = 20

// AccountGetter is the part of x/auth that CheckWallet needs.
type AccountGetter interface {
	GetAccount(ctx context.Context, addr sdk.AccAddress) sdk.AccountI
}

// BlockedChecker is the part of x/bank that CheckWallet needs.
type BlockedChecker interface {
	BlockedAddr(addr sdk.AccAddress) bool
}

// CheckWallet refuses addresses that must not own NFTs or names, receive royalties or end up as
// counterparties: anything that is not a 20-byte account, blocked module accounts and every
// other module account (gov included). Modules wrap the error in their own codespace.
func CheckWallet(ctx context.Context, ak AccountGetter, bk BlockedChecker, addr sdk.AccAddress) error {
	if len(addr) != WalletAddressLength {
		return fmt.Errorf("%s is not a wallet address (%d bytes)", addr, len(addr))
	}
	if bk.BlockedAddr(addr) {
		return fmt.Errorf("%s is a blocked module account", addr)
	}
	if acc := ak.GetAccount(ctx, addr); acc != nil {
		if _, isModule := acc.(sdk.ModuleAccountI); isModule {
			return fmt.Errorf("%s is a module account", addr)
		}
	}
	return nil
}
