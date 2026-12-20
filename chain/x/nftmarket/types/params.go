package types

import "time"

// Default parameter values and limits (01 §11).
const (
	// DefaultMarketFeeBps is the treasury share of every sale: 200 = 2%.
	DefaultMarketFeeBps = 200
	// MaxMarketFeeBps is the upper bound governance may set for market_fee_bps (10%).
	MaxMarketFeeBps = 1000
	// DefaultCleanupPerBlock caps the expired entries removed per block.
	DefaultCleanupPerBlock = 50
	// MaxCleanupPerBlock bounds cleanup_per_block so the EndBlocker stays cheap.
	MaxCleanupPerBlock = 1000

	// MaxSweep is the maximum number of listings in one MsgBuy.
	MaxSweep = 20
	// MaxOfferQuantity caps the quantity of a collection offer (the largest collection size).
	MaxOfferQuantity = 100_000
	// MaxExpiryDuration caps expires_at at one year after the block time (TUNE). It also keeps
	// expires_at well inside the int64-nanosecond range of the expiry queue keys.
	MaxExpiryDuration = 365 * 24 * time.Hour
)

// DefaultParams returns the default x/nftmarket parameters.
func DefaultParams() Params {
	return Params{MarketFeeBps: DefaultMarketFeeBps, CleanupPerBlock: DefaultCleanupPerBlock}
}

// Validate checks the parameters.
func (p Params) Validate() error {
	if p.MarketFeeBps > MaxMarketFeeBps {
		return ErrInvalidParams.Wrapf("market_fee_bps: %d, max %d", p.MarketFeeBps, MaxMarketFeeBps)
	}
	if p.CleanupPerBlock < 1 || p.CleanupPerBlock > MaxCleanupPerBlock {
		return ErrInvalidParams.Wrapf("cleanup_per_block: %d, want 1..%d", p.CleanupPerBlock, MaxCleanupPerBlock)
	}
	return nil
}
