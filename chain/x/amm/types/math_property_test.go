package types_test

import (
	"math/big"
	"testing"

	sdkmath "cosmossdk.io/math"
	"pgregory.net/rapid"

	"github.com/slipperyjar/degen-chain/chain/x/amm/types"
	tokentypes "github.com/slipperyjar/degen-chain/chain/x/token/types"
)

// genAmount draws amounts across the whole range: from 1 base unit to the 2^128 - 1 supply cap,
// biased towards small and "round" values where rounding bugs live.
func genAmount(t *rapid.T, label string) sdkmath.Int {
	switch rapid.IntRange(0, 3).Draw(t, label+"_kind") {
	case 0:
		return sdkmath.NewInt(rapid.Int64Range(1, 1_000).Draw(t, label))
	case 1:
		return sdkmath.NewInt(rapid.Int64Range(1, 1<<53).Draw(t, label))
	case 2:
		bits := rapid.IntRange(1, 127).Draw(t, label+"_bits")
		v := new(big.Int).Lsh(big.NewInt(1), uint(bits))
		v.Add(v, big.NewInt(rapid.Int64Range(0, 1<<40).Draw(t, label+"_low")))
		return sdkmath.NewIntFromBigInt(v)
	default:
		return tokentypes.MaxSupply.Sub(sdkmath.NewInt(rapid.Int64Range(0, 1<<20).Draw(t, label)))
	}
}

func genFee(t *rapid.T) (uint32, uint32) {
	fee := rapid.SampledFrom([]uint32{1, 10, 30, 100, 1000, 9999}).Draw(t, "fee")
	share := rapid.Uint32Range(0, types.BpsDenominator).Draw(t, "share")
	return fee, share
}

// k never decreases on an exact-in swap, the protocol fee never exceeds the swap fee, and the
// pool never pays out its whole reserve.
func TestPropertySwapExactInKeepsK(t *testing.T) {
	rapid.Check(t, func(t *rapid.T) {
		rIn, rOut, in := genAmount(t, "rIn"), genAmount(t, "rOut"), genAmount(t, "in")
		fee, share := genFee(t)
		out, proto, err := types.SwapExactIn(rIn, rOut, in, fee, share)
		if err != nil {
			if !types.ErrZeroOutput.Is(err) {
				t.Fatalf("unexpected error: %v", err)
			}
			return
		}
		if !out.LT(rOut) {
			t.Fatalf("out %s ≥ reserve %s", out, rOut)
		}
		if proto.GT(types.SwapFee(in, fee)) {
			t.Fatalf("protocol fee %s > swap fee %s", proto, types.SwapFee(in, fee))
		}
		if !types.KNotDecreased(rIn, rOut, rIn.Add(in).Sub(proto), rOut.Sub(out)) {
			t.Fatalf("k decreased")
		}
	})
}

// Exact-out: k never decreases, and selling the quoted input exact-in yields at least the output.
func TestPropertySwapExactOutIsConsistent(t *testing.T) {
	rapid.Check(t, func(t *rapid.T) {
		rIn, rOut := genAmount(t, "rIn"), genAmount(t, "rOut")
		if rOut.LTE(sdkmath.OneInt()) {
			t.Skip("reserve too small to buy from")
		}
		// 1 ≤ out < rOut, spread over the whole range.
		frac := big.NewInt(int64(rapid.Uint32().Draw(t, "frac")))
		out := sdkmath.NewIntFromBigInt(types.MulDivFloor(new(big.Int).Sub(rOut.BigInt(), big.NewInt(2)), frac, big.NewInt(1<<32))).AddRaw(1)
		fee, share := genFee(t)
		in, proto, err := types.SwapExactOut(rIn, rOut, out, fee, share)
		if err != nil {
			if !types.ErrOverflow.Is(err) {
				t.Fatalf("unexpected error: %v", err)
			}
			return
		}
		if !types.KNotDecreased(rIn, rOut, rIn.Add(in).Sub(proto), rOut.Sub(out)) {
			t.Fatalf("k decreased")
		}
		got, _, err := types.SwapExactIn(rIn, rOut, in, fee, share)
		if err != nil || got.LT(out) {
			t.Fatalf("exact-in of %s gives %s (%v), want ≥ %s", in, got, err, out)
		}
		if in.GT(sdkmath.OneInt()) {
			// One unit less is never enough: exact-out charges the minimum input.
			less, _, err := types.SwapExactIn(rIn, rOut, in.SubRaw(1), fee, share)
			if err == nil && less.GTE(out) {
				t.Fatalf("%s in already buys %s ≥ %s", in.SubRaw(1), less, out)
			}
		}
	})
}

// A round trip A→B→A through the same pool never returns more than went in.
func TestPropertySwapRoundTripNoProfit(t *testing.T) {
	rapid.Check(t, func(t *rapid.T) {
		r0, r1, in := genAmount(t, "r0"), genAmount(t, "r1"), genAmount(t, "in")
		fee, share := genFee(t)
		mid, proto, err := types.SwapExactIn(r0, r1, in, fee, share)
		if err != nil {
			return
		}
		r0b, r1b := r0.Add(in).Sub(proto), r1.Sub(mid)
		back, _, err := types.SwapExactIn(r1b, r0b, mid, fee, share)
		if err != nil {
			return
		}
		if back.GT(in) {
			t.Fatalf("round trip: %s in, %s back", in, back)
		}
	})
}

// Adding and immediately removing liquidity never returns more than was deposited.
func TestPropertyLiquidityNoProfit(t *testing.T) {
	rapid.Check(t, func(t *rapid.T) {
		a, b := genAmount(t, "a"), genAmount(t, "b")
		first, err := types.InitialShares(a, b)
		if err != nil {
			return
		}
		total := first.Add(types.MinimumLiquidity)
		m0, m1 := genAmount(t, "m0"), genAmount(t, "m1")
		sh, d0, d1, err := types.AddLiquidityShares(a, b, total, m0, m1)
		if err != nil {
			return
		}
		if d0.GT(m0) || d1.GT(m1) {
			t.Fatalf("took %s/%s, max %s/%s", d0, d1, m0, m1)
		}
		r0, r1, s := a.Add(d0), b.Add(d1), total.Add(sh)
		w0, w1, err := types.RemoveLiquidityAmounts(r0, r1, s, sh)
		if err != nil {
			return
		}
		if w0.GT(d0) || w1.GT(d1) {
			t.Fatalf("deposited %s/%s, withdrew %s/%s", d0, d1, w0, w1)
		}
		// The share price (reserve per share) never decreases for the remaining LPs.
		left0, left1 := new(big.Int).Mul(r0.Sub(w0).BigInt(), total.BigInt()), new(big.Int).Mul(a.BigInt(), s.Sub(sh).BigInt())
		left2, left3 := new(big.Int).Mul(r1.Sub(w1).BigInt(), total.BigInt()), new(big.Int).Mul(b.BigInt(), s.Sub(sh).BigInt())
		if left0.Cmp(left1) < 0 || left2.Cmp(left3) < 0 {
			t.Fatalf("share price decreased")
		}
	})
}
