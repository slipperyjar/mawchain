package types

import (
	"time"

	sdkmath "cosmossdk.io/math"

	tokentypes "github.com/slipperyjar/degen-chain/chain/x/token/types"
)

// Default parameter values and limits (01 §9, TUNE).
const (
	// Yearly prices in display units of the native coin.
	DefaultPrice3Display     = 5_000
	DefaultPrice4Display     = 1_000
	DefaultPrice5PlusDisplay = 100
	// DefaultMaxYears caps the years of one registration or renewal.
	DefaultMaxYears = 5
	// MaxYearsLimit is the upper bound governance may set for max_years.
	MaxYearsLimit = 100
	// DefaultGracePeriod follows expires_at.
	DefaultGracePeriod = 30 * 24 * time.Hour
	// MaxGracePeriod is the upper bound governance may set for grace_period.
	MaxGracePeriod = 365 * 24 * time.Hour
	// Year is the registration unit: 365 days (deterministic, no calendar arithmetic).
	Year = 365 * 24 * time.Hour
)

// DefaultParams returns the default x/names parameters.
func DefaultParams() Params {
	return Params{
		PriceLen3:     tokentypes.DisplayToBase(DefaultPrice3Display),
		PriceLen4:     tokentypes.DisplayToBase(DefaultPrice4Display),
		PriceLen5Plus: tokentypes.DisplayToBase(DefaultPrice5PlusDisplay),
		MaxYears:      DefaultMaxYears,
		GracePeriod:   DefaultGracePeriod,
	}
}

// Validate checks the parameters.
func (p Params) Validate() error {
	for _, f := range []struct {
		name  string
		value sdkmath.Int
	}{{"price_len3", p.PriceLen3}, {"price_len4", p.PriceLen4}, {"price_len5_plus", p.PriceLen5Plus}} {
		name, price := f.name, f.value
		if price.IsNil() || price.IsNegative() || price.GT(tokentypes.MaxSupply) {
			return ErrInvalidParams.Wrapf("%s: must be an integer in 0..%s", name, tokentypes.MaxSupply)
		}
	}
	if p.MaxYears < 1 || p.MaxYears > MaxYearsLimit {
		return ErrInvalidParams.Wrapf("max_years: %d, want 1..%d", p.MaxYears, MaxYearsLimit)
	}
	if p.GracePeriod < 0 || p.GracePeriod > MaxGracePeriod {
		return ErrInvalidParams.Wrapf("grace_period: %s, want 0..%s", p.GracePeriod, MaxGracePeriod)
	}
	return nil
}

// PricePerYear returns the yearly price of a valid name: by length 3, 4, 5+.
func (p Params) PricePerYear(name string) sdkmath.Int {
	switch len(name) {
	case 3:
		return p.PriceLen3
	case 4:
		return p.PriceLen4
	default:
		return p.PriceLen5Plus
	}
}
