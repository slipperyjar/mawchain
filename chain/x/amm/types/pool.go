package types

import (
	"strconv"
	"strings"

	sdkmath "cosmossdk.io/math"
	sdk "github.com/cosmos/cosmos-sdk/types"
	banktypes "github.com/cosmos/cosmos-sdk/x/bank/types"
)

// LPDenomPrefix prefixes the LP share denom of every pool: "amm/{id}" (01 §3).
const LPDenomPrefix = ModuleName + "/"

// LPDecimals is the display exponent of LP shares (01 §3).
const LPDecimals = 6

// LPDenom returns the LP share denom of a pool.
func LPDenom(poolID uint64) string {
	return LPDenomPrefix + strconv.FormatUint(poolID, 10)
}

// IsLPDenom reports whether denom is an x/amm LP share denom.
func IsLPDenom(denom string) bool {
	return strings.HasPrefix(denom, LPDenomPrefix)
}

// SortDenoms returns the denoms in pool order (denom0 < denom1, byte order).
func SortDenoms(a, b string) (string, string) {
	if a < b {
		return a, b
	}
	return b, a
}

// ValidatePoolDenom checks that denom may be a pool asset: a valid bank denom that is not an
// LP share (LP of LP is not supported).
func ValidatePoolDenom(denom string) error {
	if err := sdk.ValidateDenom(denom); err != nil {
		return ErrInvalidDenom.Wrapf("%q: %v", denom, err)
	}
	if IsLPDenom(denom) {
		return ErrInvalidDenom.Wrapf("%q is an LP share denom", denom)
	}
	return nil
}

// Has reports whether the pool trades denom.
func (p Pool) Has(denom string) bool {
	return denom == p.Denom0 || denom == p.Denom1
}

// Other returns the other denom of the pool, or ErrInvalidRoute when the pool does not trade denom.
func (p Pool) Other(denom string) (string, error) {
	switch denom {
	case p.Denom0:
		return p.Denom1, nil
	case p.Denom1:
		return p.Denom0, nil
	}
	return "", ErrInvalidRoute.Wrapf("pool %d trades %s and %s, not %s", p.Id, p.Denom0, p.Denom1, denom)
}

// Reserves returns (reserve of denomIn, reserve of the other denom).
func (p Pool) Reserves(denomIn string) (rIn, rOut sdkmath.Int, err error) {
	switch denomIn {
	case p.Denom0:
		return p.Reserve0, p.Reserve1, nil
	case p.Denom1:
		return p.Reserve1, p.Reserve0, nil
	}
	return rIn, rOut, ErrInvalidRoute.Wrapf("pool %d does not trade %s", p.Id, denomIn)
}

// ApplySwap adds toReserve of denomIn to the pool and removes out of the other denom.
func (p *Pool) ApplySwap(denomIn string, toReserve, out sdkmath.Int) {
	if denomIn == p.Denom0 {
		p.Reserve0 = p.Reserve0.Add(toReserve)
		p.Reserve1 = p.Reserve1.Sub(out)
		return
	}
	p.Reserve1 = p.Reserve1.Add(toReserve)
	p.Reserve0 = p.Reserve0.Sub(out)
}

// Validate checks a stored pool (genesis and invariants).
func (p Pool) Validate() error {
	if p.Id == 0 {
		return ErrInvalidParams.Wrap("pool id 0 is reserved")
	}
	if err := ValidatePoolDenom(p.Denom0); err != nil {
		return err
	}
	if err := ValidatePoolDenom(p.Denom1); err != nil {
		return err
	}
	if p.Denom0 >= p.Denom1 {
		return ErrInvalidDenom.Wrapf("pool %d: denom0 %q must sort before denom1 %q", p.Id, p.Denom0, p.Denom1)
	}
	if p.LpDenom != LPDenom(p.Id) {
		return ErrInvalidDenom.Wrapf("pool %d: lp_denom %q, want %q", p.Id, p.LpDenom, LPDenom(p.Id))
	}
	for _, f := range []struct {
		name  string
		value sdkmath.Int
	}{{"reserve0", p.Reserve0}, {"reserve1", p.Reserve1}, {"total_shares", p.TotalShares}} {
		name, v := f.name, f.value
		if v.IsNil() || !v.IsPositive() {
			return ErrInsufficientLiquidity.Wrapf("pool %d: %s must be positive", p.Id, name)
		}
	}
	if p.TotalShares.LT(MinimumLiquidity) {
		return ErrInsufficientLiquidity.Wrapf("pool %d: total_shares below MINIMUM_LIQUIDITY", p.Id)
	}
	if p.FeeBps == 0 || p.FeeBps >= BpsDenominator {
		return ErrInvalidFeeTier.Wrapf("pool %d: fee %d bps", p.Id, p.FeeBps)
	}
	if _, err := sdk.AccAddressFromBech32(p.Creator); err != nil {
		return ErrInvalidAddress.Wrapf("pool %d creator: %v", p.Id, err)
	}
	switch p.Source {
	case POOL_SOURCE_USER, POOL_SOURCE_GRADUATION:
	default:
		return ErrInvalidParams.Wrapf("pool %d: source %s", p.Id, p.Source)
	}
	return nil
}

// LPMetadata is the x/bank metadata of a pool's LP denom (6 decimals, 01 §3).
func LPMetadata(p Pool) banktypes.Metadata {
	id := strconv.FormatUint(p.Id, 10)
	display := p.LpDenom + "/LP"
	return banktypes.Metadata{
		Description: "LP shares of pool " + id + ": " + p.Denom0 + " / " + p.Denom1 + ", " + strconv.FormatUint(uint64(p.FeeBps), 10) + " bps",
		DenomUnits: []*banktypes.DenomUnit{
			{Denom: p.LpDenom, Exponent: 0},
			{Denom: display, Exponent: LPDecimals},
		},
		Base:    p.LpDenom,
		Display: display,
		Name:    "Pool " + id + " LP",
		Symbol:  "LP" + id,
	}
}
