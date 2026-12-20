package types_test

import (
	"math/big"
	"testing"

	sdkmath "cosmossdk.io/math"
	"github.com/stretchr/testify/require"

	ammtypes "github.com/slipperyjar/degen-chain/chain/x/amm/types"
	"github.com/slipperyjar/degen-chain/chain/x/launchpad/types"
	tokentypes "github.com/slipperyjar/degen-chain/chain/x/token/types"
)

func i(n int64) sdkmath.Int { return sdkmath.NewInt(n) }

var defaults = types.DefaultParams()

func fresh() types.CurveState { return types.NewCurveState(defaults) }

func TestDefaultParamsMatchSpec(t *testing.T) {
	p := defaults
	require.NoError(t, p.Validate())
	require.Equal(t, types.Tokens(1_000_000_000), p.TotalSupply)
	require.Equal(t, types.Tokens(1_073_000_000), p.InitialVirtualToken)
	require.Equal(t, types.Tokens(793_100_000), p.InitialRealToken)
	require.Equal(t, tokentypes.DisplayToBase(3000), p.InitialVirtualQuote)
	require.Equal(t, uint32(100), p.TradeFeeBps)
	require.Equal(t, uint32(7000), p.ProtocolShareBps)
	require.Equal(t, uint32(3000), p.CreatorShareBps)
	require.Equal(t, tokentypes.DisplayToBase(10), p.CreateFee.Amount)
	require.Equal(t, tokentypes.DisplayToBase(300), p.GraduationFee.Amount)
	require.Equal(t, "dgn", p.RequiredTaSuffix)
	require.Equal(t, uint32(1000), p.MaxDevBuyBps)
	require.Equal(t, types.Tokens(206_900_000), p.ReservedToken())
	require.Equal(t, types.Tokens(79_310_000), p.MaxDevBuyTokens())
}

func TestBuyFormula(t *testing.T) {
	// 100 DEGEN on a fresh curve: fee = 1 DEGEN, q = 99 DEGEN,
	// new_vt = ceil(3000e6 * 1073e12 / 3099e6) = 1038722168441433 (…432.07 rounded up),
	// out = 1073e12 - new_vt = 34277831558567.
	res, err := types.Buy(fresh(), i(100_000_000), defaults.FeeParams())
	require.NoError(t, err)
	require.Equal(t, i(34_277_831_558_567), res.TokensOut)
	require.Equal(t, i(99_000_000), res.QuoteNet)
	require.Equal(t, i(1_000_000), res.Fees.Total)
	require.Equal(t, i(300_000), res.Fees.Creator)
	require.Equal(t, i(700_000), res.Fees.Protocol)
	require.True(t, res.Refund.IsZero())
	require.Equal(t, i(100_000_000), res.QuoteSpent)
	require.False(t, res.Completes)
	require.Equal(t, i(3_099_000_000), res.State.VQuote)
	require.Equal(t, i(1_038_722_168_441_433), res.State.VToken)
	require.Equal(t, i(99_000_000), res.State.RQuote)
	require.Equal(t, defaults.InitialRealToken.Sub(res.TokensOut), res.State.RToken)
}

func TestBuyFeeRoundsUp(t *testing.T) {
	// 1 base unit: fee = ceil(0.01) = 1 → nothing left to buy with.
	_, err := types.Buy(fresh(), i(1), defaults.FeeParams())
	require.ErrorIs(t, err, types.ErrZeroOutput)
	// 2 units: fee 1, q = 1 → out = vt - ceil(k/(vq+1)) = 357666 tokens base units.
	res, err := types.Buy(fresh(), i(2), defaults.FeeParams())
	require.NoError(t, err)
	require.Equal(t, i(1), res.Fees.Total)
	require.Equal(t, i(0), res.Fees.Creator) // floor(1 * 3000 / 10000)
	require.Equal(t, i(1), res.Fees.Protocol)
	require.True(t, res.TokensOut.IsPositive())
}

func TestBuyLastCut(t *testing.T) {
	// Spend far more than the curve needs: the buyer gets exactly r_token, pays only for it.
	s := fresh()
	res, err := types.Buy(s, tokentypes.DisplayToBase(1_000_000), defaults.FeeParams())
	require.NoError(t, err)
	require.True(t, res.Completes)
	require.Equal(t, s.RToken, res.TokensOut)
	require.True(t, res.State.RToken.IsZero())

	// q = ceil(k / (v_token - r_token)) - v_quote = ceil(3000e6*1073e12 / 279.9e12) - 3000e6.
	k := new(big.Int).Mul(s.VQuote.BigInt(), s.VToken.BigInt())
	den := s.VToken.Sub(s.RToken).BigInt()
	q := new(big.Int).Quo(new(big.Int).Add(k, new(big.Int).Sub(den, big.NewInt(1))), den)
	q.Sub(q, s.VQuote.BigInt())
	require.Equal(t, q.String(), res.QuoteNet.String())
	// fee = ceil(q * 100 / 9900).
	fee := new(big.Int).Mul(q, big.NewInt(100))
	fee.Add(fee, big.NewInt(9899)).Quo(fee, big.NewInt(9900))
	require.Equal(t, fee.String(), res.Fees.Total.String())
	require.Equal(t, tokentypes.DisplayToBase(1_000_000).Sub(res.QuoteNet).Sub(res.Fees.Total), res.Refund)
	require.Equal(t, res.QuoteSpent.Add(res.Refund), tokentypes.DisplayToBase(1_000_000))
	// The fee on the cut is at least the normal rate of what was spent.
	require.True(t, res.Fees.Total.MulRaw(10_000).GTE(res.QuoteSpent.MulRaw(100)))

	// Buying on an empty curve is refused.
	_, err = types.Buy(res.State, i(1_000_000), defaults.FeeParams())
	require.ErrorIs(t, err, types.ErrCurveComplete)
}

func TestBuyExactlyToTheEnd(t *testing.T) {
	// Spend exactly what the cut would charge: no refund, completes.
	s := fresh()
	cut, err := types.Buy(s, tokentypes.DisplayToBase(1_000_000), defaults.FeeParams())
	require.NoError(t, err)
	exact, err := types.Buy(s, cut.QuoteSpent, defaults.FeeParams())
	require.NoError(t, err)
	require.True(t, exact.Completes)
	require.Equal(t, s.RToken, exact.TokensOut)
	require.True(t, exact.QuoteSpent.LTE(cut.QuoteSpent))
	// One unit less does not complete.
	short, err := types.Buy(s, exact.QuoteSpent.SubRaw(1), defaults.FeeParams())
	require.NoError(t, err)
	require.False(t, short.Completes)
	require.True(t, short.TokensOut.LT(s.RToken))
}

func TestSellFormula(t *testing.T) {
	bought, err := types.Buy(fresh(), i(100_000_000), defaults.FeeParams())
	require.NoError(t, err)
	res, err := types.Sell(bought.State, bought.TokensOut, defaults.FeeParams())
	require.NoError(t, err)
	// k grew by rounding, so selling everything back returns at most what went in.
	require.True(t, res.QuoteGross.LTE(bought.QuoteNet))
	require.Equal(t, res.QuoteGross.Sub(res.Fees.Total), res.QuoteOut)
	require.Equal(t, res.Fees.Total, res.QuoteGross.MulRaw(100).AddRaw(9999).QuoRaw(10_000))
	require.Equal(t, fresh().RToken, res.State.RToken)
	require.True(t, res.State.RQuote.GTE(sdkmath.ZeroInt()))

	_, err = types.Sell(fresh(), i(0), defaults.FeeParams())
	require.ErrorIs(t, err, types.ErrInvalidAmount)
	// Dust: one token base unit is worth less than one quote unit.
	_, err = types.Sell(bought.State, i(1), defaults.FeeParams())
	require.ErrorIs(t, err, types.ErrZeroOutput)
	// Selling more than the curve ever sold would take more quote than it holds.
	_, err = types.Sell(bought.State, bought.TokensOut.MulRaw(10), defaults.FeeParams())
	require.ErrorIs(t, err, types.ErrInsufficientLiquidity)
}

func TestSplitFeeRemainderGoesToTreasury(t *testing.T) {
	p := types.FeeParams{TradeFeeBps: 100, ProtocolShareBps: 5000, CreatorShareBps: 3333}
	f := types.SplitFee(i(1000), p)
	require.Equal(t, i(333), f.Creator)
	require.Equal(t, i(667), f.Protocol) // 500 protocol share + 167 remainder
	require.Equal(t, i(1000), f.Protocol.Add(f.Creator))
}

func TestProgressBps(t *testing.T) {
	r := defaults.InitialRealToken
	require.Equal(t, uint32(0), types.ProgressBps(r, r))
	require.Equal(t, uint32(10_000), types.ProgressBps(r, i(0)))
	require.Equal(t, uint32(5000), types.ProgressBps(r, r.QuoRaw(2)))
	require.Equal(t, uint32(9999), types.ProgressBps(r, i(1)), "rounds down")
	require.Equal(t, uint32(0), types.ProgressBps(r, r.SubRaw(1)))
}

// Graduation price continuity (01 §8, P02 §3): with default params the pool price
// (r_quote - graduation_fee) / reserved_token is within 5% of the last curve price v_quote / v_token.
func TestGraduationPriceContinuity(t *testing.T) {
	end, err := types.Buy(fresh(), tokentypes.DisplayToBase(1_000_000), defaults.FeeParams())
	require.NoError(t, err)
	require.True(t, end.Completes)
	poolQuote := end.State.RQuote.Sub(defaults.GraduationFee.Amount)
	reserved := defaults.ReservedToken()

	// |pool/curve - 1| ≤ 5%  ⇔  |poolQuote·vT − vQ·reserved| ≤ 0.05 · vQ·reserved
	lhs := new(big.Int).Mul(poolQuote.BigInt(), end.State.VToken.BigInt())
	rhs := new(big.Int).Mul(end.State.VQuote.BigInt(), reserved.BigInt())
	diff := new(big.Int).Abs(new(big.Int).Sub(lhs, rhs))
	limit := new(big.Int).Quo(new(big.Int).Mul(rhs, big.NewInt(5)), big.NewInt(100))
	require.True(t, diff.Cmp(limit) <= 0, "pool %s/%s vs curve %s/%s", poolQuote, reserved, end.State.VQuote, end.State.VToken)

	// About 8 500 DEGEN are collected (01 §8).
	require.True(t, end.State.RQuote.GT(tokentypes.DisplayToBase(8_400)) && end.State.RQuote.LT(tokentypes.DisplayToBase(8_600)))
	require.Equal(t, types.FinalQuote(defaults), end.State.RQuote, "one-shot completion hits the theoretical minimum")

	// The pool the graduation creates is valid.
	shares, err := ammtypes.InitialShares(poolQuote, reserved)
	require.NoError(t, err)
	require.True(t, shares.IsPositive())
}

func TestParamsValidate(t *testing.T) {
	cases := map[string]func(*types.Params){
		"zero supply":        func(p *types.Params) { p.TotalSupply = i(0) },
		"supply over cap":    func(p *types.Params) { p.TotalSupply = tokentypes.MaxSupply.AddRaw(1) },
		"real = supply":      func(p *types.Params) { p.InitialRealToken = p.TotalSupply },
		"virtual ≤ real":     func(p *types.Params) { p.InitialVirtualToken = p.InitialRealToken },
		"zero virtual quote": func(p *types.Params) { p.InitialVirtualQuote = i(0) },
		"fee 100%":           func(p *types.Params) { p.TradeFeeBps = 10_000 },
		"shares > 100%":      func(p *types.Params) { p.ProtocolShareBps, p.CreatorShareBps = 7000, 3001 },
		"grad fee in token":  func(p *types.Params) { p.GraduationFee.Denom = "other" },
		"grad fee ≥ final":   func(p *types.Params) { p.GraduationFee.Amount = types.FinalQuote(*p) },
		"suffix too long":    func(p *types.Params) { p.RequiredTaSuffix = "dgnxx" },
		"suffix not bech32":  func(p *types.Params) { p.RequiredTaSuffix = "b1o" },
		"suffix uppercase":   func(p *types.Params) { p.RequiredTaSuffix = "DGN" },
		"dev buy above 100%": func(p *types.Params) { p.MaxDevBuyBps = 10_001 },
		"graduation pool tiny": func(p *types.Params) {
			p.TotalSupply = p.InitialRealToken.AddRaw(1)
			p.GraduationFee.Amount = types.FinalQuote(*p).SubRaw(1)
		},
		"negative create fee":   func(p *types.Params) { p.CreateFee.Amount = i(-1) },
		"virtual quote too big": func(p *types.Params) { p.InitialVirtualQuote = tokentypes.MaxSupply.AddRaw(1) },
	}
	for name, mutate := range cases {
		t.Run(name, func(t *testing.T) {
			p := types.DefaultParams()
			mutate(&p)
			require.ErrorIs(t, p.Validate(), types.ErrInvalidParams)
		})
	}
	p := types.DefaultParams()
	p.RequiredTaSuffix = ""
	p.TradeFeeBps = 0
	require.NoError(t, p.Validate(), "no suffix and no fee are allowed")
}

func TestGrindSalt(t *testing.T) {
	creator := make([]byte, 20)
	creator[19] = 7
	seed := make([]byte, 32)
	salt, ta, err := types.GrindSalt(creator, "dgn", fixedReader(seed), 1<<22)
	require.NoError(t, err)
	require.Equal(t, tokentypes.DeriveTA(creator, salt), ta)
	require.True(t, types.HasTASuffix(tokentypes.TAString(ta), "dgn"))

	_, _, err = types.GrindSalt(creator, "dgn", fixedReader(seed), 1)
	require.ErrorIs(t, err, types.ErrTaSuffix)
	_, _, err = types.GrindSalt(creator, "BAD", fixedReader(seed), 1)
	require.ErrorIs(t, err, types.ErrInvalidParams)
	salt, _, err = types.GrindSalt(creator, "", fixedReader(seed), 1)
	require.NoError(t, err)
	require.Equal(t, [32]byte{}, salt)
}

type fixedReader []byte

func (r fixedReader) Read(p []byte) (int, error) { return copy(p, r), nil }
