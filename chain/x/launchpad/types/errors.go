package types

import "cosmossdk.io/errors"

// x/launchpad errors (01 §14): codespace "launchpad", codes start at 2.
var (
	ErrSlippage              = errors.Register(ModuleName, 2, "slippage limit exceeded")
	ErrCurveComplete         = errors.Register(ModuleName, 3, "curve is complete, the token trades in its AMM pool")
	ErrCurveNotFound         = errors.Register(ModuleName, 4, "curve not found")
	ErrTaSuffix              = errors.Register(ModuleName, 5, "token address does not end with the required suffix")
	ErrZeroOutput            = errors.Register(ModuleName, 6, "amount out is zero")
	ErrInsufficientLiquidity = errors.Register(ModuleName, 7, "insufficient liquidity on the curve")
	ErrDevBuyTooLarge        = errors.Register(ModuleName, 8, "dev buy exceeds max_dev_buy_bps of the curve")
	ErrNothingToClaim        = errors.Register(ModuleName, 9, "no creator fees to claim")
	ErrUnauthorized          = errors.Register(ModuleName, 10, "unauthorized")
	ErrInvalidAmount         = errors.Register(ModuleName, 11, "invalid amount")
	ErrInvalidParams         = errors.Register(ModuleName, 12, "invalid params")
	ErrInvalidAddress        = errors.Register(ModuleName, 13, "invalid address")
	ErrInvalidSalt           = errors.Register(ModuleName, 14, "invalid salt")
	ErrOverflow              = errors.Register(ModuleName, 15, "amount overflows 256 bits")
)
