package types

import (
	"math/big"

	sdkmath "cosmossdk.io/math"
)

// Pure bonding-curve math of x/launchpad (01 §8). Price = v_quote / v_token with
// k = v_quote * v_token. Everything the trader pays is rounded up, everything the trader gets is
// rounded down, so k never decreases and the curve always holds the quote it owes.
// Intermediate products use big.Int; a result beyond 256 bits is ErrOverflow.

// BpsDenominator is 100% in basis points.
const BpsDenominator = 10_000

var (
	bigBps = big.NewInt(BpsDenominator)
	bigOne = big.NewInt(1)
)

// FeeParams are the parameters the curve math needs.
type FeeParams struct {
	TradeFeeBps      uint32
	ProtocolShareBps uint32
	CreatorShareBps  uint32
}

// FeeParams returns the curve math parameters.
func (p Params) FeeParams() FeeParams {
	return FeeParams{TradeFeeBps: p.TradeFeeBps, ProtocolShareBps: p.ProtocolShareBps, CreatorShareBps: p.CreatorShareBps}
}

// Fees is a trade fee split: Creator = floor(Total * creator_share_bps / 10000) accrues to the
// creator, Protocol = Total - Creator goes to the treasury (protocol share plus the remainder).
type Fees struct {
	Total    sdkmath.Int
	Protocol sdkmath.Int
	Creator  sdkmath.Int
}

// BuyResult is the outcome of Buy.
type BuyResult struct {
	State     CurveState
	TokensOut sdkmath.Int
	// QuoteNet goes into the curve (r_quote); QuoteSpent = QuoteNet + Fees.Total = quote_in - Refund.
	QuoteNet   sdkmath.Int
	QuoteSpent sdkmath.Int
	Fees       Fees
	Refund     sdkmath.Int
	// Completes is true when the buy took the last token (r_token = 0): graduation follows.
	Completes bool
}

// SellResult is the outcome of Sell.
type SellResult struct {
	State CurveState
	// QuoteGross leaves the curve; QuoteOut = QuoteGross - Fees.Total goes to the seller.
	QuoteGross sdkmath.Int
	QuoteOut   sdkmath.Int
	Fees       Fees
}

func mulDivFloor(a, b, c *big.Int) *big.Int {
	p := new(big.Int).Mul(a, b)
	return p.Quo(p, c)
}

func mulDivCeil(a, b, c *big.Int) *big.Int {
	p := new(big.Int).Mul(a, b)
	q, r := new(big.Int).QuoRem(p, c, new(big.Int))
	if r.Sign() > 0 {
		q.Add(q, bigOne)
	}
	return q
}

func toInt(x *big.Int) (sdkmath.Int, error) {
	if x.BitLen() > sdkmath.MaxBitLen {
		return sdkmath.Int{}, ErrOverflow.Wrapf("%d bits", x.BitLen())
	}
	return sdkmath.NewIntFromBigInt(x), nil
}

// SplitFee splits a trade fee between the creator and the treasury.
func SplitFee(fee sdkmath.Int, p FeeParams) Fees {
	creator := sdkmath.NewIntFromBigInt(mulDivFloor(fee.BigInt(), big.NewInt(int64(p.CreatorShareBps)), bigBps))
	return Fees{Total: fee, Protocol: fee.Sub(creator), Creator: creator}
}

func (s CurveState) validate() error {
	for _, f := range []struct {
		name  string
		value sdkmath.Int
	}{{"v_quote", s.VQuote}, {"v_token", s.VToken}, {"r_quote", s.RQuote}, {"r_token", s.RToken}} {
		name, v := f.name, f.value
		if v.IsNil() || v.IsNegative() {
			return ErrInvalidAmount.Wrapf("curve %s must be non-negative", name)
		}
	}
	if !s.VQuote.IsPositive() || !s.VToken.GT(s.RToken) || s.RQuote.GT(s.VQuote) {
		return ErrInvalidAmount.Wrap("curve needs v_quote > 0, v_token > r_token and r_quote ≤ v_quote")
	}
	return nil
}

func (p FeeParams) validate() error {
	if p.TradeFeeBps >= BpsDenominator || p.ProtocolShareBps+p.CreatorShareBps > BpsDenominator {
		return ErrInvalidParams.Wrapf("fee %d bps, shares %d + %d bps", p.TradeFeeBps, p.ProtocolShareBps, p.CreatorShareBps)
	}
	return nil
}

// Buy spends at most quoteIn (fee included) on the curve:
//
//	fee    = ceil(quote_in * fee_bps / 10000);  q = quote_in - fee
//	k      = v_quote * v_token
//	new_vt = ceil(k / (v_quote + q));           out = v_token - new_vt
//
// If out ≥ r_token, the buyer takes exactly the rest of the curve (the "last buy cut"):
//
//	out = r_token;  q = ceil(k / (v_token - r_token)) - v_quote
//	fee = ceil(q * fee_bps / (10000 - fee_bps)); refund = quote_in - q - fee
//
// Then v_quote += q, v_token -= out, r_quote += q, r_token -= out. out == 0 is ErrZeroOutput.
func Buy(state CurveState, quoteIn sdkmath.Int, p FeeParams) (BuyResult, error) {
	if err := p.validate(); err != nil {
		return BuyResult{}, err
	}
	if err := state.validate(); err != nil {
		return BuyResult{}, err
	}
	if !state.RToken.IsPositive() {
		return BuyResult{}, ErrCurveComplete.Wrap("no tokens left on the curve")
	}
	if quoteIn.IsNil() || !quoteIn.IsPositive() {
		return BuyResult{}, ErrInvalidAmount.Wrap("quote_in must be positive")
	}
	feeBps := big.NewInt(int64(p.TradeFeeBps))
	vq, vt, rt := state.VQuote.BigInt(), state.VToken.BigInt(), state.RToken.BigInt()
	in := quoteIn.BigInt()

	fee := mulDivCeil(in, feeBps, bigBps)
	q := new(big.Int).Sub(in, fee)
	if q.Sign() <= 0 {
		return BuyResult{}, ErrZeroOutput.Wrapf("quote_in %s does not cover the fee", quoteIn)
	}
	k := new(big.Int).Mul(vq, vt)
	newVt := mulDivCeil(k, bigOne, new(big.Int).Add(vq, q))
	out := new(big.Int).Sub(vt, newVt)
	refund := new(big.Int)
	completes := false
	if out.Cmp(rt) >= 0 {
		completes = true
		out.Set(rt)
		q = new(big.Int).Sub(mulDivCeil(k, bigOne, new(big.Int).Sub(vt, rt)), vq)
		fee = mulDivCeil(q, feeBps, new(big.Int).Sub(bigBps, feeBps))
		refund.Sub(in, q).Sub(refund, fee)
	}
	if out.Sign() <= 0 {
		return BuyResult{}, ErrZeroOutput.Wrapf("quote_in %s buys no tokens", quoteIn)
	}
	if refund.Sign() < 0 {
		// Unreachable by the algebra of the cut (q ≤ quote_in - fee(quote_in)); kept as a guard.
		return BuyResult{}, ErrInvalidAmount.Wrap("negative refund")
	}

	res := BuyResult{Completes: completes}
	var err error
	if res.TokensOut, err = toInt(out); err != nil {
		return BuyResult{}, err
	}
	if res.QuoteNet, err = toInt(q); err != nil {
		return BuyResult{}, err
	}
	feeInt, err := toInt(fee)
	if err != nil {
		return BuyResult{}, err
	}
	if res.Refund, err = toInt(refund); err != nil {
		return BuyResult{}, err
	}
	res.Fees = SplitFee(feeInt, p)
	res.QuoteSpent = res.QuoteNet.Add(feeInt)
	res.State = CurveState{
		VQuote: state.VQuote.Add(res.QuoteNet),
		VToken: state.VToken.Sub(res.TokensOut),
		RQuote: state.RQuote.Add(res.QuoteNet),
		RToken: state.RToken.Sub(res.TokensOut),
	}
	return res, nil
}

// Sell sells tokensIn back to the curve:
//
//	new_vq = ceil(k / (v_token + tokens_in));  gross = v_quote - new_vq   (≤ r_quote)
//	fee    = ceil(gross * fee_bps / 10000);    net = gross - fee
//
// Then v_token += tokens_in, v_quote -= gross, r_token += tokens_in, r_quote -= gross.
// net == 0 is ErrZeroOutput.
func Sell(state CurveState, tokensIn sdkmath.Int, p FeeParams) (SellResult, error) {
	if err := p.validate(); err != nil {
		return SellResult{}, err
	}
	if err := state.validate(); err != nil {
		return SellResult{}, err
	}
	if tokensIn.IsNil() || !tokensIn.IsPositive() {
		return SellResult{}, ErrInvalidAmount.Wrap("tokens_in must be positive")
	}
	vq, vt := state.VQuote.BigInt(), state.VToken.BigInt()
	k := new(big.Int).Mul(vq, vt)
	newVq := mulDivCeil(k, bigOne, new(big.Int).Add(vt, tokensIn.BigInt()))
	gross := new(big.Int).Sub(vq, newVq)
	if gross.Cmp(state.RQuote.BigInt()) > 0 {
		return SellResult{}, ErrInsufficientLiquidity.Wrapf("sell would take %s, the curve holds %s", gross, state.RQuote)
	}
	fee := mulDivCeil(gross, big.NewInt(int64(p.TradeFeeBps)), bigBps)
	net := new(big.Int).Sub(gross, fee)
	if net.Sign() <= 0 {
		return SellResult{}, ErrZeroOutput.Wrapf("tokens_in %s returns nothing after the fee", tokensIn)
	}
	res := SellResult{}
	var err error
	if res.QuoteGross, err = toInt(gross); err != nil {
		return SellResult{}, err
	}
	if res.QuoteOut, err = toInt(net); err != nil {
		return SellResult{}, err
	}
	res.Fees = SplitFee(sdkmath.NewIntFromBigInt(fee), p)
	if res.State.VToken, err = toInt(new(big.Int).Add(vt, tokensIn.BigInt())); err != nil {
		return SellResult{}, err
	}
	if res.State.RToken, err = toInt(new(big.Int).Add(state.RToken.BigInt(), tokensIn.BigInt())); err != nil {
		return SellResult{}, err
	}
	res.State.VQuote = state.VQuote.Sub(res.QuoteGross)
	res.State.RQuote = state.RQuote.Sub(res.QuoteGross)
	return res, nil
}

// ProgressBps returns (initial_real_token - r_token) * 10000 / initial_real_token, rounded down.
func ProgressBps(initialReal, rToken sdkmath.Int) uint32 {
	if !initialReal.IsPositive() || rToken.GTE(initialReal) {
		return 0
	}
	if !rToken.IsPositive() {
		return BpsDenominator
	}
	sold := initialReal.Sub(rToken).BigInt()
	return uint32(mulDivFloor(sold, bigBps, initialReal.BigInt()).Uint64()) //nolint:gosec // < 10000
}

// NewCurveState is the state of a fresh curve.
func NewCurveState(p Params) CurveState {
	return CurveState{
		VQuote: p.InitialVirtualQuote,
		VToken: p.InitialVirtualToken,
		RQuote: sdkmath.ZeroInt(),
		RToken: p.InitialRealToken,
	}
}

// State returns the trading state of a curve.
func (c Curve) State() CurveState {
	return CurveState{VQuote: c.VQuote, VToken: c.VToken, RQuote: c.RQuote, RToken: c.RToken}
}

// SetState writes a trading state back into the curve.
func (c *Curve) SetState(s CurveState) {
	c.VQuote, c.VToken, c.RQuote, c.RToken = s.VQuote, s.VToken, s.RQuote, s.RToken
}

// Progress returns the curve progress in basis points.
func (c Curve) Progress() uint32 {
	if c.Complete {
		return BpsDenominator
	}
	return ProgressBps(c.InitialRealToken, c.RToken)
}

// FinalQuote returns the least r_quote a fresh curve with params p holds when it completes:
// ceil(k / (v_token - r_token)) - v_quote. Rounding along the way only adds to it.
func FinalQuote(p Params) sdkmath.Int {
	vq, vt := p.InitialVirtualQuote.BigInt(), p.InitialVirtualToken.BigInt()
	k := new(big.Int).Mul(vq, vt)
	final := mulDivCeil(k, bigOne, new(big.Int).Sub(vt, p.InitialRealToken.BigInt()))
	return sdkmath.NewIntFromBigInt(final.Sub(final, vq))
}
