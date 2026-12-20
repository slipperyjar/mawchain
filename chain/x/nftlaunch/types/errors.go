package types

import "cosmossdk.io/errors"

// x/nftlaunch errors (01 §14): codespace "nftlaunch", codes start at 2.
var (
	ErrCollectionExists   = errors.Register(ModuleName, 2, "collection already exists")
	ErrCollectionNotFound = errors.Register(ModuleName, 3, "collection not found")
	ErrInvalidCollection  = errors.Register(ModuleName, 4, "invalid collection")
	ErrInvalidPhases      = errors.Register(ModuleName, 5, "invalid phases")
	ErrPhaseNotActive     = errors.Register(ModuleName, 6, "mint phase is not active")
	ErrNotAllowlisted     = errors.Register(ModuleName, 7, "address is not on the allowlist")
	ErrWalletLimit        = errors.Register(ModuleName, 8, "per-wallet mint limit reached")
	ErrSoldOut            = errors.Register(ModuleName, 9, "collection sold out")
	ErrInvalidQuantity    = errors.Register(ModuleName, 10, "invalid quantity")
	ErrUnauthorized       = errors.Register(ModuleName, 11, "unauthorized")
	ErrAdminMintDisabled  = errors.Register(ModuleName, 12, "admin mint is disabled for this collection")
	ErrMetadataFrozen     = errors.Register(ModuleName, 13, "collection metadata is frozen")
	ErrPhasesLocked       = errors.Register(ModuleName, 14, "phases cannot change after the first phase started")
	ErrNoProceeds         = errors.Register(ModuleName, 15, "no proceeds to withdraw")
	ErrInvalidSalt        = errors.Register(ModuleName, 16, "invalid salt")
	ErrInvalidAddress     = errors.Register(ModuleName, 17, "invalid address")
	ErrInvalidParams      = errors.Register(ModuleName, 18, "invalid params")
	ErrNotTransferable    = errors.Register(ModuleName, 19, "nft is not transferable")
	ErrNftNotFound        = errors.Register(ModuleName, 20, "nft not found")
)
