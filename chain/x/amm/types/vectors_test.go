package types_test

import (
	"bytes"
	"encoding/json"
	"errors"
	"flag"
	"math/big"
	"math/rand"
	"os"
	"path/filepath"
	"testing"

	sdkmath "cosmossdk.io/math"
	"github.com/stretchr/testify/require"

	"github.com/slipperyjar/degen-chain/chain/x/amm/types"
	tokentypes "github.com/slipperyjar/degen-chain/chain/x/token/types"
)

// updateVectors regenerates packages/config/vectors/amm.json (02 §9). Without the flag the test
// compares against the committed file: `make -C chain vectors` passes it.
var updateVectors = flag.Bool("update-vectors", false, "rewrite packages/config/vectors/amm.json")

var ammVectorPath = filepath.Join("..", "..", "..", "..", "packages", "config", "vectors", "amm.json")

// SwapVector is one exact-in or exact-out case: reserves are [reserve in, reserve out].
type SwapVector struct {
	Name             string    `json:"name"`
	Reserves         [2]string `json:"reserves"`
	FeeBps           uint32    `json:"feeBps"`
	ProtocolShareBps uint32    `json:"protocolShareBps"`
	AmountIn         string    `json:"amountIn,omitempty"`
	AmountOut        string    `json:"amountOut,omitempty"`
	ProtocolFee      string    `json:"protocolFee,omitempty"`
	FeeAmount        string    `json:"feeAmount,omitempty"`
	// Error is the x/amm error name when the swap must fail (then the result fields are empty
	// except the given input).
	Error string `json:"error,omitempty"`
}

// HopVector is one hop of a multi-hop case.
type HopVector struct {
	Reserves    [2]string `json:"reserves"`
	FeeBps      uint32    `json:"feeBps"`
	AmountIn    string    `json:"amountIn"`
	AmountOut   string    `json:"amountOut"`
	ProtocolFee string    `json:"protocolFee"`
	FeeAmount   string    `json:"feeAmount"`
}

// MultihopVector is a route through distinct pools; side is "exactIn" or "exactOut".
type MultihopVector struct {
	Name             string      `json:"name"`
	Side             string      `json:"side"`
	ProtocolShareBps uint32      `json:"protocolShareBps"`
	AmountIn         string      `json:"amountIn"`
	AmountOut        string      `json:"amountOut"`
	Hops             []HopVector `json:"hops"`
}

// InitialVector: first deposit (a, b) → shares to the creator (total = shares + 1000).
type InitialVector struct {
	A      string `json:"a"`
	B      string `json:"b"`
	Shares string `json:"shares,omitempty"`
	Error  string `json:"error,omitempty"`
}

// AddVector: deposit of at most max into (reserves, totalShares) → shares and amounts taken.
type AddVector struct {
	Reserves    [2]string `json:"reserves"`
	TotalShares string    `json:"totalShares"`
	Max         [2]string `json:"max"`
	Shares      string    `json:"shares,omitempty"`
	Amounts     [2]string `json:"amounts,omitempty"`
	Error       string    `json:"error,omitempty"`
}

// RemoveVector: shares out of (reserves, totalShares) → amounts paid.
type RemoveVector struct {
	Reserves    [2]string `json:"reserves"`
	TotalShares string    `json:"totalShares"`
	Shares      string    `json:"shares"`
	Amounts     [2]string `json:"amounts,omitempty"`
	Error       string    `json:"error,omitempty"`
}

// AMMVectors is the whole amm.json file.
type AMMVectors struct {
	MinimumLiquidity string           `json:"minimumLiquidity"`
	ExactIn          []SwapVector     `json:"exactIn"`
	ExactOut         []SwapVector     `json:"exactOut"`
	Multihop         []MultihopVector `json:"multihop"`
	Liquidity        struct {
		Initial []InitialVector `json:"initial"`
		Add     []AddVector     `json:"add"`
		Remove  []RemoveVector  `json:"remove"`
	} `json:"liquidity"`
}

func errName(err error) string {
	for name, e := range map[string]error{
		"ErrZeroOutput": types.ErrZeroOutput, "ErrInsufficientLiquidity": types.ErrInsufficientLiquidity,
		"ErrInvalidAmount": types.ErrInvalidAmount, "ErrOverflow": types.ErrOverflow,
	} {
		if errors.Is(err, e) {
			return name
		}
	}
	panic("unmapped error: " + err.Error())
}

func pow10(n int) sdkmath.Int { return sdkmath.NewIntWithDecimal(1, n) }

// randAmount returns a pseudo-random amount with 1..maxDigits digits.
func randAmount(r *rand.Rand, maxDigits int) sdkmath.Int {
	digits := 1 + r.Intn(maxDigits)
	v := new(big.Int).Rand(r, pow10(digits).BigInt())
	if v.Sign() == 0 {
		v.SetInt64(1)
	}
	return sdkmath.NewIntFromBigInt(v)
}

func exactIn(name string, rIn, rOut, in sdkmath.Int, fee, share uint32) SwapVector {
	v := SwapVector{Name: name, Reserves: [2]string{rIn.String(), rOut.String()}, FeeBps: fee, ProtocolShareBps: share, AmountIn: in.String()}
	out, proto, err := types.SwapExactIn(rIn, rOut, in, fee, share)
	if err != nil {
		v.Error = errName(err)
		return v
	}
	v.AmountOut, v.ProtocolFee, v.FeeAmount = out.String(), proto.String(), types.SwapFee(in, fee).String()
	return v
}

func exactOut(name string, rIn, rOut, out sdkmath.Int, fee, share uint32) SwapVector {
	v := SwapVector{Name: name, Reserves: [2]string{rIn.String(), rOut.String()}, FeeBps: fee, ProtocolShareBps: share, AmountOut: out.String()}
	in, proto, err := types.SwapExactOut(rIn, rOut, out, fee, share)
	if err != nil {
		v.Error = errName(err)
		return v
	}
	v.AmountIn, v.ProtocolFee, v.FeeAmount = in.String(), proto.String(), types.SwapFee(in, fee).String()
	return v
}

type hopSpec struct {
	rIn, rOut sdkmath.Int
	fee       uint32
}

func multihop(name, side string, share uint32, amount sdkmath.Int, hops []hopSpec) MultihopVector {
	v := MultihopVector{Name: name, Side: side, ProtocolShareBps: share}
	hv := make([]HopVector, len(hops))
	if side == "exactIn" {
		cur := amount
		for i, h := range hops {
			out, proto, err := types.SwapExactIn(h.rIn, h.rOut, cur, h.fee, share)
			if err != nil {
				panic(name + ": " + err.Error())
			}
			hv[i] = HopVector{[2]string{h.rIn.String(), h.rOut.String()}, h.fee, cur.String(), out.String(), proto.String(), types.SwapFee(cur, h.fee).String()}
			cur = out
		}
		v.AmountIn, v.AmountOut = amount.String(), cur.String()
	} else {
		need := amount
		for i := len(hops) - 1; i >= 0; i-- {
			h := hops[i]
			in, proto, err := types.SwapExactOut(h.rIn, h.rOut, need, h.fee, share)
			if err != nil {
				panic(name + ": " + err.Error())
			}
			hv[i] = HopVector{[2]string{h.rIn.String(), h.rOut.String()}, h.fee, in.String(), need.String(), proto.String(), types.SwapFee(in, h.fee).String()}
			need = in
		}
		v.AmountIn, v.AmountOut = need.String(), amount.String()
	}
	v.Hops = hv
	return v
}

func buildAMMVectors() AMMVectors {
	r := rand.New(rand.NewSource(20261208)) //nolint:gosec // deterministic vectors
	maxSupply := tokentypes.MaxSupply
	d6 := pow10(6)
	var v AMMVectors
	v.MinimumLiquidity = types.MinimumLiquidity.String()

	// exact-in: hand-picked edge cases, then pseudo-random ones.
	v.ExactIn = append(v.ExactIn,
		exactIn("spec example", sdkmath.NewInt(1_000_000), sdkmath.NewInt(2_000_000), sdkmath.NewInt(10_000), 30, 1667),
		exactIn("1 unit in: zero out", sdkmath.NewInt(1_000_000), sdkmath.NewInt(1_000_000), sdkmath.NewInt(1), 30, 1667),
		exactIn("2 units in: zero out", sdkmath.NewInt(1_000_000), sdkmath.NewInt(1_000_000), sdkmath.NewInt(2), 30, 1667),
		exactIn("tiny reserve in", sdkmath.NewInt(1), sdkmath.NewInt(1_000_000), sdkmath.NewInt(2), 30, 1667),
		exactIn("fee 10, share 0", sdkmath.NewInt(5_000_000_000), sdkmath.NewInt(7_000_000_000), sdkmath.NewInt(123_456_789), 10, 0),
		exactIn("fee 100, share 10000", sdkmath.NewInt(5_000_000_000), sdkmath.NewInt(7_000_000_000), sdkmath.NewInt(123_456_789), 100, 10_000),
		exactIn("fee 9999", sdkmath.NewInt(1_000_000), sdkmath.NewInt(1_000_000), sdkmath.NewInt(1_000_000), 9999, 1667),
		exactIn("in = reserve", sdkmath.NewInt(1_000_000), sdkmath.NewInt(3_000_000), sdkmath.NewInt(1_000_000), 30, 1667),
		exactIn("in ≫ reserve", sdkmath.NewInt(1_000), sdkmath.NewInt(3_000_000), sdkmath.NewInt(1_000_000_000_000), 30, 1667),
		exactIn("graduation pool, sell 1M tokens", sdkmath.NewInt(206_900_000).Mul(d6), sdkmath.NewInt(8_200_535_906), sdkmath.NewInt(1_000_000).Mul(d6), 30, 1667),
		exactIn("graduation pool, buy for 100 DEGEN", sdkmath.NewInt(8_200_535_906), sdkmath.NewInt(206_900_000).Mul(d6), sdkmath.NewInt(100).Mul(d6), 30, 1667),
		exactIn("maxSupply supply reserves", maxSupply, maxSupply, maxSupply.QuoRaw(3), 30, 1667),
		exactIn("maxSupply supply in, tiny out reserve", sdkmath.NewInt(1000), sdkmath.NewInt(1000), maxSupply, 100, 1667),
		exactIn("protocol fee rounds to 0", sdkmath.NewInt(1_000_000), sdkmath.NewInt(1_000_000), sdkmath.NewInt(199), 30, 1667),
		exactIn("protocol fee just 1", sdkmath.NewInt(1_000_000), sdkmath.NewInt(1_000_000), sdkmath.NewInt(2000), 30, 1667),
	)
	fees := []uint32{10, 30, 100}
	for n := 0; n < 25; n++ {
		v.ExactIn = append(v.ExactIn, exactIn("random", randAmount(r, 24), randAmount(r, 24), randAmount(r, 20), fees[n%3], 1667))
	}

	v.ExactOut = append(v.ExactOut,
		exactOut("inverse of spec example", sdkmath.NewInt(1_000_000), sdkmath.NewInt(2_000_000), sdkmath.NewInt(19_743), 30, 1667),
		exactOut("buy 1 unit", sdkmath.NewInt(1_000_000), sdkmath.NewInt(1_000_000), sdkmath.NewInt(1), 30, 1667),
		exactOut("buy all but 1", sdkmath.NewInt(1_000_000), sdkmath.NewInt(1_000_000), sdkmath.NewInt(999_999), 30, 1667),
		exactOut("buy the whole reserve", sdkmath.NewInt(1_000_000), sdkmath.NewInt(1_000_000), sdkmath.NewInt(1_000_000), 30, 1667),
		exactOut("buy more than the reserve", sdkmath.NewInt(1_000_000), sdkmath.NewInt(1_000_000), sdkmath.NewInt(2_000_000), 30, 1667),
		exactOut("fee 10, share 0", sdkmath.NewInt(5_000_000_000), sdkmath.NewInt(7_000_000_000), sdkmath.NewInt(123_456_789), 10, 0),
		exactOut("fee 100, share 10000", sdkmath.NewInt(5_000_000_000), sdkmath.NewInt(7_000_000_000), sdkmath.NewInt(123_456_789), 100, 10_000),
		exactOut("graduation pool, buy 1M tokens", sdkmath.NewInt(8_200_535_906), sdkmath.NewInt(206_900_000).Mul(d6), sdkmath.NewInt(1_000_000).Mul(d6), 30, 1667),
		exactOut("maxSupply supply reserves", maxSupply, maxSupply, maxSupply.QuoRaw(2), 30, 1667),
		exactOut("overflow", maxSupply, maxSupply, maxSupply.SubRaw(1), 30, 1667),
	)
	for n := 0; n < 15; n++ {
		rOut := randAmount(r, 24).AddRaw(2)
		out := sdkmath.NewIntFromBigInt(new(big.Int).Rand(r, rOut.SubRaw(1).BigInt())).AddRaw(1)
		v.ExactOut = append(v.ExactOut, exactOut("random", randAmount(r, 24), rOut, out, fees[n%3], 1667))
	}

	big1 := sdkmath.NewInt(1_000_000).Mul(d6)
	v.Multihop = append(v.Multihop,
		multihop("2 hops exact-in", "exactIn", 1667, sdkmath.NewInt(50).Mul(d6), []hopSpec{{big1, big1.MulRaw(2), 30}, {big1.MulRaw(3), big1, 100}}),
		multihop("3 hops exact-in", "exactIn", 1667, sdkmath.NewInt(1234).Mul(d6), []hopSpec{{big1, big1, 10}, {big1.MulRaw(5), big1.MulRaw(2), 30}, {big1, big1.MulRaw(7), 100}}),
		multihop("3 hops exact-in, share 0", "exactIn", 0, sdkmath.NewInt(777_777), []hopSpec{{big1, big1, 30}, {big1, big1, 30}, {big1, big1, 30}}),
		multihop("2 hops exact-out", "exactOut", 1667, sdkmath.NewInt(50).Mul(d6), []hopSpec{{big1, big1.MulRaw(2), 30}, {big1.MulRaw(3), big1, 100}}),
		multihop("3 hops exact-out", "exactOut", 1667, sdkmath.NewInt(1234).Mul(d6), []hopSpec{{big1, big1, 10}, {big1.MulRaw(5), big1.MulRaw(2), 30}, {big1, big1.MulRaw(7), 100}}),
		multihop("3 hops exact-out, 1 unit", "exactOut", 1667, sdkmath.NewInt(1), []hopSpec{{big1, big1, 30}, {big1, big1, 30}, {big1, big1, 30}}),
	)
	for n := 0; n < 6; n++ {
		hops := make([]hopSpec, 2+n%2)
		for h := range hops {
			hops[h] = hopSpec{randAmount(r, 18).Add(big1), randAmount(r, 18).Add(big1), fees[(n+h)%3]}
		}
		side := "exactIn"
		if n%2 == 1 {
			side = "exactOut"
		}
		v.Multihop = append(v.Multihop, multihop("random", side, 1667, randAmount(r, 9), hops))
	}

	initial := func(a, b sdkmath.Int) InitialVector {
		iv := InitialVector{A: a.String(), B: b.String()}
		s, err := types.InitialShares(a, b)
		if err != nil {
			iv.Error = errName(err)
		} else {
			iv.Shares = s.String()
		}
		return iv
	}
	v.Liquidity.Initial = []InitialVector{
		initial(sdkmath.NewInt(1_000_000), sdkmath.NewInt(4_000_000)),
		initial(sdkmath.NewInt(1000), sdkmath.NewInt(1000)),
		initial(sdkmath.NewInt(1001), sdkmath.NewInt(1001)),
		initial(sdkmath.NewInt(2), sdkmath.NewInt(1_000_000)),
		initial(sdkmath.NewInt(8_200_535_906), sdkmath.NewInt(206_900_000).Mul(d6)),
		initial(maxSupply, maxSupply),
		initial(randAmount(r, 30), randAmount(r, 30)),
	}
	add := func(r0, r1, s, m0, m1 sdkmath.Int) AddVector {
		av := AddVector{Reserves: [2]string{r0.String(), r1.String()}, TotalShares: s.String(), Max: [2]string{m0.String(), m1.String()}}
		sh, a0, a1, err := types.AddLiquidityShares(r0, r1, s, m0, m1)
		if err != nil {
			av.Error = errName(err)
		} else {
			av.Shares, av.Amounts = sh.String(), [2]string{a0.String(), a1.String()}
		}
		return av
	}
	v.Liquidity.Add = []AddVector{
		add(sdkmath.NewInt(1000), sdkmath.NewInt(4000), sdkmath.NewInt(2000), sdkmath.NewInt(100), sdkmath.NewInt(1000)),
		add(sdkmath.NewInt(3), sdkmath.NewInt(7), sdkmath.NewInt(4), sdkmath.NewInt(1), sdkmath.NewInt(3)),
		add(sdkmath.NewInt(1_000_000), sdkmath.NewInt(1_000_000), sdkmath.NewInt(1000), sdkmath.NewInt(1), sdkmath.NewInt(1)),
		add(randAmount(r, 20).Add(big1), randAmount(r, 20).Add(big1), randAmount(r, 20).Add(big1), randAmount(r, 20), randAmount(r, 20)),
		add(randAmount(r, 20).Add(big1), randAmount(r, 20).Add(big1), randAmount(r, 20).Add(big1), randAmount(r, 20), randAmount(r, 20)),
	}
	remove := func(r0, r1, s, sh sdkmath.Int) RemoveVector {
		rv := RemoveVector{Reserves: [2]string{r0.String(), r1.String()}, TotalShares: s.String(), Shares: sh.String()}
		a0, a1, err := types.RemoveLiquidityAmounts(r0, r1, s, sh)
		if err != nil {
			rv.Error = errName(err)
		} else {
			rv.Amounts = [2]string{a0.String(), a1.String()}
		}
		return rv
	}
	v.Liquidity.Remove = []RemoveVector{
		remove(sdkmath.NewInt(1000), sdkmath.NewInt(4000), sdkmath.NewInt(2000), sdkmath.NewInt(500)),
		remove(sdkmath.NewInt(10), sdkmath.NewInt(10), sdkmath.NewInt(3), sdkmath.NewInt(1)),
		remove(sdkmath.NewInt(10), sdkmath.NewInt(10_000), sdkmath.NewInt(10_000), sdkmath.NewInt(1)),
		remove(sdkmath.NewInt(10), sdkmath.NewInt(10), sdkmath.NewInt(10), sdkmath.NewInt(10)),
		remove(randAmount(r, 20).Add(big1), randAmount(r, 20).Add(big1), sdkmath.NewInt(1_000_000_000), randAmount(r, 8)),
	}
	return v
}

func marshalVectors(t *testing.T, v any) []byte {
	t.Helper()
	var buf bytes.Buffer
	enc := json.NewEncoder(&buf)
	enc.SetEscapeHTML(false)
	enc.SetIndent("", "  ")
	require.NoError(t, enc.Encode(v))
	return buf.Bytes()
}

func TestAMMVectors(t *testing.T) {
	v := buildAMMVectors()
	total := len(v.ExactIn) + len(v.ExactOut) + len(v.Multihop) +
		len(v.Liquidity.Initial) + len(v.Liquidity.Add) + len(v.Liquidity.Remove)
	require.GreaterOrEqual(t, total, 50, "P02 §4: at least 50 cases")
	require.NotEmpty(t, v.ExactOut)
	require.NotEmpty(t, v.Multihop)

	got := marshalVectors(t, v)
	if *updateVectors {
		require.NoError(t, os.WriteFile(ammVectorPath, got, 0o600))
		t.Logf("wrote %s (%d cases)", ammVectorPath, total)
		return
	}
	want, err := os.ReadFile(ammVectorPath)
	require.NoError(t, err, "missing vectors: run make -C chain vectors")
	require.Equal(t, string(want), string(got), "amm.json is stale: run make -C chain vectors")
}
