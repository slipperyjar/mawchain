package types

import "cosmossdk.io/errors"

// x/nftmarket errors (01 §14): codespace "nftmarket", codes start at 2.
var (
	ErrListingNotFound   = errors.Register(ModuleName, 2, "listing not found")
	ErrListingExpired    = errors.Register(ModuleName, 3, "listing expired")
	ErrOfferNotFound     = errors.Register(ModuleName, 4, "offer not found")
	ErrOfferExpired      = errors.Register(ModuleName, 5, "offer expired")
	ErrNftNotFound       = errors.Register(ModuleName, 6, "nft not found")
	ErrNotOwner          = errors.Register(ModuleName, 7, "signer does not own the nft")
	ErrAlreadyListed     = errors.Register(ModuleName, 8, "nft is already listed")
	ErrInvalidPrice      = errors.Register(ModuleName, 9, "invalid price")
	ErrInvalidExpiry     = errors.Register(ModuleName, 10, "invalid expiry")
	ErrInvalidQuantity   = errors.Register(ModuleName, 11, "invalid quantity")
	ErrMaxTotalExceeded  = errors.Register(ModuleName, 12, "total price exceeds max_total")
	ErrUnauthorized      = errors.Register(ModuleName, 13, "unauthorized")
	ErrSelfTrade         = errors.Register(ModuleName, 14, "buyer and seller are the same address")
	ErrNotTransferable   = errors.Register(ModuleName, 15, "nft is not transferable")
	ErrWrongOfferKind    = errors.Register(ModuleName, 16, "wrong offer kind")
	ErrInvalidAddress    = errors.Register(ModuleName, 17, "invalid address")
	ErrInvalidParams     = errors.Register(ModuleName, 18, "invalid params")
	ErrDuplicateListing  = errors.Register(ModuleName, 19, "duplicate listing id")
	ErrCollectionUnknown = errors.Register(ModuleName, 20, "collection not found")
)
