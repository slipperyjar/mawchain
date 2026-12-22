package types

import (
	"strings"

	sdkmath "cosmossdk.io/math"
	sdk "github.com/cosmos/cosmos-sdk/types"

	"github.com/slipperyjar/degen-chain/chain/app/params"
	ammtypes "github.com/slipperyjar/degen-chain/chain/x/amm/types"
	tokentypes "github.com/slipperyjar/degen-chain/chain/x/token/types"
)

// Default parameter values (01 §8, TUNE). Token amounts are whole tokens of 6 decimals,
// quote amounts whole display units of the native coin.
const (
	DefaultTotalSupplyTokens         = 1_000_000_000
	DefaultInitialVirtualTokenTokens = 1_073_000_000
	DefaultInitialRealTokenTokens    = 793_100_000
	DefaultInitialVirtualQuote       = 3_000
	DefaultTradeFeeBps               = 100
	DefaultProtocolShareBps          = 7_000
	DefaultCreatorShareBps           = 3_000
	DefaultCreateFee                 = 10
	DefaultGraduationFee             = 300
	DefaultMaxDevBuyBps              = 1_000

	// MaxTASuffixLen caps required_ta_suffix: each bech32 character multiplies the client's salt
	// search by 32 (3 characters ≈ 32 768 tries, 4 ≈ 1M).
	MaxTASuffixLen = 4
)

// bech32Charset is the data alphabet of bech32: a TA suffix can only use these characters.
const bech32Charset = "qpzry9x8gf2tvdw0s3jn54khce6mua7l"

// Tokens converts whole launchpad tokens (6 decimals) into base units.
func Tokens(whole int64) sdkmath.Int {
	return sdkmath.NewInt(whole).Mul(sdkmath.NewIntWithDecimal(1, TokenDecimals))
}

// DefaultParams returns the default x/launchpad parameters.
func DefaultParams() Params {
	return Params{
		TotalSupply:         Tokens(DefaultTotalSupplyTokens),
		InitialVirtualToken: Tokens(DefaultInitialVirtualTokenTokens),
		InitialRealToken:    Tokens(DefaultInitialRealTokenTokens),
		InitialVirtualQuote: tokentypes.DisplayToBase(DefaultInitialVirtualQuote),
		TradeFeeBps:         DefaultTradeFeeBps,
		ProtocolShareBps:    DefaultProtocolShareBps,
		CreatorShareBps:     DefaultCreatorShareBps,
		CreateFee:           sdk.NewCoin(params.BaseDenom, tokentypes.DisplayToBase(DefaultCreateFee)),
		GraduationFee:       sdk.NewCoin(params.BaseDenom, tokentypes.DisplayToBase(DefaultGraduationFee)),
		RequiredTaSuffix:    params.TAVanitySuffix,
		MaxDevBuyBps:        DefaultMaxDevBuyBps,
	}
}

// ReservedToken returns total_supply - initial_real_token: the tokens kept for the pool.
func (p Params) ReservedToken() sdkmath.Int {
	return p.TotalSupply.Sub(p.InitialRealToken)
}

// MaxDevBuyTokens returns the most tokens the dev buy of MsgCreate may take.
func (p Params) MaxDevBuyTokens() sdkmath.Int {
	return p.InitialRealToken.MulRaw(int64(p.MaxDevBuyBps)).QuoRaw(BpsDenominator)
}

// Validate checks the parameters, including that a fresh curve can graduate into a pool.
func (p Params) Validate() error {
	for _, f := range []struct {
		name  string
		value sdkmath.Int
	}{{"total_supply", p.TotalSupply}, {"initial_virtual_token", p.InitialVirtualToken}, {"initial_real_token", p.InitialRealToken}, {"initial_virtual_quote", p.InitialVirtualQuote}} {
		name, v := f.name, f.value
		if v.IsNil() || !v.IsPositive() {
			return ErrInvalidParams.Wrapf("%s must be positive", name)
		}
	}
	if p.TotalSupply.GT(tokentypes.MaxSupply) {
		return ErrInvalidParams.Wrapf("total_supply %s exceeds the token supply cap %s", p.TotalSupply, tokentypes.MaxSupply)
	}
	if !p.InitialRealToken.LT(p.TotalSupply) {
		return ErrInvalidParams.Wrap("initial_real_token must be below total_supply (the rest seeds the pool)")
	}
	if !p.InitialVirtualToken.GT(p.InitialRealToken) {
		return ErrInvalidParams.Wrap("initial_virtual_token must exceed initial_real_token")
	}
	if p.InitialVirtualToken.GT(tokentypes.MaxSupply) || p.InitialVirtualQuote.GT(tokentypes.MaxSupply) {
		return ErrInvalidParams.Wrap("virtual reserves must stay below the token supply cap")
	}
	if p.TradeFeeBps >= BpsDenominator {
		return ErrInvalidParams.Wrapf("trade_fee_bps %d, want < %d", p.TradeFeeBps, BpsDenominator)
	}
	if p.ProtocolShareBps+p.CreatorShareBps > BpsDenominator {
		return ErrInvalidParams.Wrapf("protocol_share_bps + creator_share_bps = %d > %d", p.ProtocolShareBps+p.CreatorShareBps, BpsDenominator)
	}
	if err := p.CreateFee.Validate(); err != nil {
		return ErrInvalidParams.Wrapf("create_fee: %v", err)
	}
	if err := p.GraduationFee.Validate(); err != nil {
		return ErrInvalidParams.Wrapf("graduation_fee: %v", err)
	}
	if p.GraduationFee.Denom != params.BaseDenom {
		return ErrInvalidParams.Wrapf("graduation_fee must be in %s (it is taken from r_quote)", params.BaseDenom)
	}
	if err := ValidateTASuffix(p.RequiredTaSuffix); err != nil {
		return err
	}
	if p.MaxDevBuyBps > BpsDenominator {
		return ErrInvalidParams.Wrapf("max_dev_buy_bps %d > %d", p.MaxDevBuyBps, BpsDenominator)
	}
	final := FinalQuote(p)
	if !final.GT(p.GraduationFee.Amount) {
		return ErrInvalidParams.Wrapf("a complete curve holds %s, not more than graduation_fee %s", final, p.GraduationFee.Amount)
	}
	if _, err := ammtypes.InitialShares(final.Sub(p.GraduationFee.Amount), p.ReservedToken()); err != nil {
		return ErrInvalidParams.Wrapf("graduation pool: %v", err)
	}
	return nil
}

// ValidateTASuffix checks required_ta_suffix: empty, or up to MaxTASuffixLen bech32 characters.
func ValidateTASuffix(s string) error {
	if len(s) > MaxTASuffixLen {
		return ErrInvalidParams.Wrapf("required_ta_suffix %q: at most %d characters", s, MaxTASuffixLen)
	}
	for _, r := range s {
		if !strings.ContainsRune(bech32Charset, r) {
			return ErrInvalidParams.Wrapf("required_ta_suffix %q: %q is not a bech32 character", s, r)
		}
	}
	return nil
}

// HasTASuffix reports whether a bech32 TA ends with the required suffix (always true when empty).
func HasTASuffix(ta, suffix string) bool {
	return strings.HasSuffix(ta, suffix)
}
