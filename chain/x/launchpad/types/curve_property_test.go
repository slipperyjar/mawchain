package types_test

import (
	"math/big"
	"testing"

	sdkmath "cosmossdk.io/math"
	"pgregory.net/rapid"

	"github.com/slipperyjar/degen-chain/chain/x/launchpad/types"
)

// genParams draws curve parameters around the defaults: virtual reserves from tiny to large, any
// fee below 100% and any share split.
func genParams(t *rapid.T) types.Params {
	p := types.DefaultParams()
	p.InitialVirtualQuote = sdkmath.NewInt(rapid.Int64Range(1_000, 1<<50).Draw(t, "vq"))
	p.InitialVirtualToken = sdkmath.NewInt(rapid.Int64Range(10_000, 1<<55).Draw(t, "vt"))
	frac := rapid.Int64Range(1, 9_999).Draw(t, "realFrac")
	p.InitialRealToken = sdkmath.NewIntFromBigInt(new(big.Int).Quo(
		new(big.Int).Mul(p.InitialVirtualToken.BigInt(), big.NewInt(frac)), big.NewInt(10_000)))
	if !p.InitialRealToken.IsPositive() {
		p.InitialRealToken = sdkmath.OneInt()
	}
	p.TradeFeeBps = rapid.SampledFrom([]uint32{0, 1, 30, 100, 500, 9_999}).Draw(t, "fee")
	p.CreatorShareBps = rapid.Uint32Range(0, types.BpsDenominator).Draw(t, "creatorShare")
	p.ProtocolShareBps = types.BpsDenominator - p.CreatorShareBps
	return p
}

func genQuote(t *rapid.T, label string, s types.CurveState) sdkmath.Int {
	switch rapid.IntRange(0, 2).Draw(t, label+"_kind") {
	case 0:
		return sdkmath.NewInt(rapid.Int64Range(1, 10_000).Draw(t, label))
	case 1:
		return sdkmath.NewInt(rapid.Int64Range(1, s.VQuote.Int64()+1).Draw(t, label))
	default:
		// Enough to overshoot the end of the curve.
		return s.VQuote.MulRaw(rapid.Int64Range(1, 1_000).Draw(t, label))
	}
}

func k(s types.CurveState) *big.Int { return new(big.Int).Mul(s.VQuote.BigInt(), s.VToken.BigInt()) }

// checkStep asserts the per-trade invariants: k never decreases, the virtual-minus-real offsets
// stay constant, reserves stay non-negative and the curve completes exactly at r_token == 0.
func checkStep(t *rapid.T, before, after types.CurveState) {
	if k(after).Cmp(k(before)) < 0 {
		t.Fatalf("k decreased: %s → %s", k(before), k(after))
	}
	if !before.VQuote.Sub(before.RQuote).Equal(after.VQuote.Sub(after.RQuote)) {
		t.Fatalf("v_quote - r_quote changed")
	}
	if !before.VToken.Sub(before.RToken).Equal(after.VToken.Sub(after.RToken)) {
		t.Fatalf("v_token - r_token changed")
	}
	if after.RQuote.IsNegative() || after.RToken.IsNegative() {
		t.Fatalf("negative reserve: %+v", after)
	}
}

func checkFees(t *rapid.T, f types.Fees) {
	if !f.Protocol.Add(f.Creator).Equal(f.Total) || f.Protocol.IsNegative() || f.Creator.IsNegative() {
		t.Fatalf("bad fee split %+v", f)
	}
}

// A buy accounts for every unit of quote_in, and completes exactly when it takes the last token.
func TestPropertyBuyAccounting(t *testing.T) {
	rapid.Check(t, func(t *rapid.T) {
		p := genParams(t)
		s := types.NewCurveState(p)
		in := genQuote(t, "in", s)
		res, err := types.Buy(s, in, p.FeeParams())
		if err != nil {
			if !types.ErrZeroOutput.Is(err) {
				t.Fatalf("unexpected error: %v", err)
			}
			return
		}
		checkStep(t, s, res.State)
		checkFees(t, res.Fees)
		if !res.QuoteSpent.Add(res.Refund).Equal(in) {
			t.Fatalf("spent %s + refund %s != in %s", res.QuoteSpent, res.Refund, in)
		}
		if !res.QuoteSpent.Equal(res.QuoteNet.Add(res.Fees.Total)) {
			t.Fatalf("spent != net + fee")
		}
		if res.Completes != res.State.RToken.IsZero() {
			t.Fatalf("completes=%v with r_token %s", res.Completes, res.State.RToken)
		}
		if !res.Completes && !res.Refund.IsZero() {
			t.Fatalf("refund %s on a buy that does not complete", res.Refund)
		}
		if !res.TokensOut.IsPositive() {
			t.Fatalf("buy returned no tokens")
		}
	})
}

// Buying and selling the same tokens straight back never returns more quote than was spent.
func TestPropertyBuySellNeverProfits(t *testing.T) {
	rapid.Check(t, func(t *rapid.T) {
		p := genParams(t)
		s := types.NewCurveState(p)
		// Move the curve somewhere first.
		if rapid.Bool().Draw(t, "pre") {
			if pre, err := types.Buy(s, genQuote(t, "pre", s), p.FeeParams()); err == nil && !pre.Completes {
				s = pre.State
			}
		}
		buy, err := types.Buy(s, genQuote(t, "in", s), p.FeeParams())
		if err != nil {
			return
		}
		sell, err := types.Sell(buy.State, buy.TokensOut, p.FeeParams())
		if err != nil {
			if !types.ErrZeroOutput.Is(err) {
				t.Fatalf("selling what was just bought failed: %v", err)
			}
			return
		}
		checkStep(t, buy.State, sell.State)
		checkFees(t, sell.Fees)
		if sell.QuoteOut.GT(buy.QuoteSpent) {
			t.Fatalf("round trip profit: spent %s, got %s", buy.QuoteSpent, sell.QuoteOut)
		}
		if sell.QuoteGross.GT(buy.QuoteNet) {
			t.Fatalf("curve paid back more than it took: %s > %s", sell.QuoteGross, buy.QuoteNet)
		}
	})
}

// Over any sequence of trades the curve stays solvent: the quote it holds always covers selling
// every outstanding token back, and r_quote equals the net quote that went in.
func TestPropertyRandomSequencesStaySolvent(t *testing.T) {
	rapid.Check(t, func(t *rapid.T) {
		p := genParams(t)
		s := types.NewCurveState(p)
		netIn := sdkmath.ZeroInt()
		steps := rapid.IntRange(1, 40).Draw(t, "steps")
		for n := 0; n < steps && s.RToken.IsPositive(); n++ {
			outstanding := p.InitialRealToken.Sub(s.RToken)
			if outstanding.IsPositive() && rapid.Bool().Draw(t, "sell") {
				amt := fraction(t, "sellAmt", outstanding)
				res, err := types.Sell(s, amt, p.FeeParams())
				if err != nil {
					if !types.ErrZeroOutput.Is(err) {
						t.Fatalf("sell of %s outstanding failed: %v", amt, err)
					}
					continue
				}
				checkStep(t, s, res.State)
				checkFees(t, res.Fees)
				netIn = netIn.Sub(res.QuoteGross)
				s = res.State
				continue
			}
			res, err := types.Buy(s, genQuote(t, "in", s), p.FeeParams())
			if err != nil {
				if !types.ErrZeroOutput.Is(err) {
					t.Fatalf("unexpected buy error: %v", err)
				}
				continue
			}
			checkStep(t, s, res.State)
			checkFees(t, res.Fees)
			netIn = netIn.Add(res.QuoteNet)
			s = res.State
		}
		if !s.RQuote.Equal(netIn) {
			t.Fatalf("r_quote %s != net quote in %s", s.RQuote, netIn)
		}
		outstanding := p.InitialRealToken.Sub(s.RToken)
		if !outstanding.IsPositive() {
			return
		}
		all, err := types.Sell(s, outstanding, p.FeeParams())
		if err != nil {
			if !types.ErrZeroOutput.Is(err) {
				t.Fatalf("selling all outstanding tokens failed: %v", err)
			}
			return
		}
		if all.QuoteGross.GT(s.RQuote) {
			t.Fatalf("curve owes %s but holds %s", all.QuoteGross, s.RQuote)
		}
	})
}

// A buy that covers FinalQuote plus its fee completes a fresh curve at exactly FinalQuote, and the
// overshoot comes back as the refund.
func TestPropertyCompletionReachesFinalQuote(t *testing.T) {
	rapid.Check(t, func(t *rapid.T) {
		p := genParams(t)
		s := types.NewCurveState(p)
		final := types.FinalQuote(p)
		// ceil(final / (1 - fee)) is enough to reach the end; draw an overshoot on top of it.
		need := final.MulRaw(types.BpsDenominator).QuoRaw(int64(types.BpsDenominator - p.TradeFeeBps)).AddRaw(1)
		in := need.Add(sdkmath.NewInt(rapid.Int64Range(0, 1<<40).Draw(t, "extra")))
		res, err := types.Buy(s, in, p.FeeParams())
		if err != nil {
			t.Fatalf("buy: %v", err)
		}
		if !res.Completes || !res.State.RToken.IsZero() || !res.TokensOut.Equal(p.InitialRealToken) {
			t.Fatalf("overshooting buy did not complete: %+v", res)
		}
		if !res.State.RQuote.Equal(final) || !res.QuoteNet.Equal(final) {
			t.Fatalf("r_quote %s != FinalQuote %s", res.State.RQuote, final)
		}
		if !res.Refund.Equal(in.Sub(res.QuoteSpent)) || res.Refund.IsNegative() {
			t.Fatalf("refund %s for in %s, spent %s", res.Refund, in, res.QuoteSpent)
		}
		if _, err := types.Buy(res.State, in, p.FeeParams()); !types.ErrCurveComplete.Is(err) {
			t.Fatalf("buy on a complete curve: %v", err)
		}
	})
}

// fraction draws an amount in [1, max] uniformly.
func fraction(t *rapid.T, label string, maxAmt sdkmath.Int) sdkmath.Int {
	f := rapid.Uint32().Draw(t, label)
	v := new(big.Int).Mul(maxAmt.BigInt(), big.NewInt(int64(f)))
	v.Rsh(v, 32)
	return sdkmath.NewIntFromBigInt(v).AddRaw(1)
}
