package types

import "cosmossdk.io/errors"

// x/amm errors (01 §14): codespace "amm", codes start at 2.
var (
	ErrSlippage              = errors.Register(ModuleName, 2, "slippage limit exceeded")
	ErrPoolNotFound          = errors.Register(ModuleName, 3, "pool not found")
	ErrInsufficientLiquidity = errors.Register(ModuleName, 4, "insufficient liquidity")
	ErrPoolExists            = errors.Register(ModuleName, 5, "pool already exists for this pair and fee tier")
	ErrInvalidFeeTier        = errors.Register(ModuleName, 6, "fee tier is not allowed")
	ErrInvalidRoute          = errors.Register(ModuleName, 7, "invalid swap route")
	ErrZeroOutput            = errors.Register(ModuleName, 8, "amount out is zero")
	ErrInvalidAmount         = errors.Register(ModuleName, 9, "invalid amount")
	ErrInvalidDenom          = errors.Register(ModuleName, 10, "invalid denom")
	ErrDenomOnCurve          = errors.Register(ModuleName, 11, "token is still on its launchpad curve")
	ErrInvalidParams         = errors.Register(ModuleName, 12, "invalid params")
	ErrInvalidAddress        = errors.Register(ModuleName, 13, "invalid address")
	ErrUnauthorized          = errors.Register(ModuleName, 14, "unauthorized")
	ErrOverflow              = errors.Register(ModuleName, 15, "amount overflows 256 bits")
	ErrInvariant             = errors.Register(ModuleName, 16, "pool invariant violated")
)
