package types

import "cosmossdk.io/errors"

// x/token errors (01 §14): codespace "token", codes start at 2.
var (
	ErrTaExists        = errors.Register(ModuleName, 2, "token address already exists")
	ErrInvalidSymbol   = errors.Register(ModuleName, 3, "invalid symbol")
	ErrInvalidName     = errors.Register(ModuleName, 4, "invalid name")
	ErrInvalidMetadata = errors.Register(ModuleName, 5, "invalid metadata")
	ErrTokenNotFound   = errors.Register(ModuleName, 6, "token not found")
	ErrUnauthorized    = errors.Register(ModuleName, 7, "unauthorized")
	ErrNotMintable     = errors.Register(ModuleName, 8, "token is not mintable")
	ErrInvalidAmount   = errors.Register(ModuleName, 9, "invalid amount")
	ErrInvalidSalt     = errors.Register(ModuleName, 10, "invalid salt")
	ErrInvalidDecimals = errors.Register(ModuleName, 11, "invalid decimals")
	ErrSupplyCap       = errors.Register(ModuleName, 12, "total supply cap exceeded")
	ErrDenomExists     = errors.Register(ModuleName, 13, "denom already registered")
	ErrSendToTA        = errors.Register(ModuleName, 14, "cannot send funds to a token address")
	ErrInvalidDenom    = errors.Register(ModuleName, 15, "invalid denom")
	ErrInvalidTA       = errors.Register(ModuleName, 16, "invalid token address")
	ErrInvalidOrigin   = errors.Register(ModuleName, 17, "invalid origin")
	ErrInvalidAdmin    = errors.Register(ModuleName, 18, "invalid admin kind")
	ErrInvalidParams   = errors.Register(ModuleName, 19, "invalid params")
	ErrInvalidAddress  = errors.Register(ModuleName, 20, "invalid address")
)
