package types_test

import (
	"bytes"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"math/big"
	"math/rand"
	"os"
	"path/filepath"
	"testing"

	sdkmath "cosmossdk.io/math"
	"github.com/stretchr/testify/require"

	ammtypes "github.com/slipperyjar/degen-chain/chain/x/amm/types"
	"github.com/slipperyjar/degen-chain/chain/x/launchpad/types"
)

// updateVectors regenerates packages/config/vectors/launchpad.json (02 §9). Without the flag the
// test compares against the committed file: `make -C chain vectors` passes it.
var updateVectors = flag.Bool("update-vectors", false, "rewrite packages/config/vectors/launchpad.json")

var launchpadVectorPath = filepath.Join("..", "..", "..", "..", "packages", "config", "vectors", "launchpad.json")

// StateVector is a CurveState with string amounts.
type StateVector struct {
	VQuote string `json:"vQuote"`
	VToken string `json:"vToken"`
	RQuote string `json:"rQuote"`
	RToken string `json:"rToken"`
}

// ParamsVector holds the x/launchpad parameters the curve math reads.
type ParamsVector struct {
	TotalSupply         string `json:"totalSupply"`
	InitialVirtualToken string `json:"initialVirtualToken"`
	InitialRealToken    string `json:"initialRealToken"`
	InitialVirtualQuote string `json:"initialVirtualQuote"`
	TradeFeeBps         uint32 `json:"tradeFeeBps"`
	ProtocolShareBps    uint32 `json:"protocolShareBps"`
	CreatorShareBps     uint32 `json:"creatorShareBps"`
	GraduationFee       string `json:"graduationFee"`
}

// GraduationVector is what the completing step moves into the AMM (01 §8): graduation_fee to the
// treasury, (r_quote - fee, reserved_token) into a new pool, all LP shares burned.
type GraduationVector struct {
	GraduationFee string `json:"graduationFee"`
	PoolQuote     string `json:"poolQuote"`
	PoolToken     string `json:"poolToken"`
	LPBurned      string `json:"lpBurned"`
}

// StepVector is one trade. Buy: amountIn = quote_in (fee included), amountOut = tokens,
// curveQuote = quote added to r_quote. Sell: amountIn = tokens, amountOut = quote to the seller,
// curveQuote = quote taken from r_quote (gross). A failing step has error and no results; the
// state does not change.
type StepVector struct {
	Side        string            `json:"side"`
	AmountIn    string            `json:"amountIn"`
	AmountOut   string            `json:"amountOut,omitempty"`
	Fee         string            `json:"fee,omitempty"`
	FeeProtocol string            `json:"feeProtocol,omitempty"`
	FeeCreator  string            `json:"feeCreator,omitempty"`
	CurveQuote  string            `json:"curveQuote,omitempty"`
	Refund      string            `json:"refund,omitempty"`
	Completes   bool              `json:"completes,omitempty"`
	ProgressBps uint32            `json:"progressBps"`
	After       *StateVector      `json:"after,omitempty"`
	Graduation  *GraduationVector `json:"graduation,omitempty"`
	Error       string            `json:"error,omitempty"`
}

// SequenceVector is a run of trades on one fresh curve.
type SequenceVector struct {
	Name           string       `json:"name"`
	Params         ParamsVector `json:"params"`
	ReservedToken  string       `json:"reservedToken"`
	FinalQuote     string       `json:"finalQuote"`
	MaxDevBuyToken string       `json:"maxDevBuyToken"`
	Before         StateVector  `json:"before"`
	Steps          []StepVector `json:"steps"`
}

func stateVector(s types.CurveState) StateVector {
	return StateVector{s.VQuote.String(), s.VToken.String(), s.RQuote.String(), s.RToken.String()}
}

func lpErrName(err error) string {
	for name, e := range map[string]error{
		"ErrZeroOutput": types.ErrZeroOutput, "ErrCurveComplete": types.ErrCurveComplete,
		"ErrInsufficientLiquidity": types.ErrInsufficientLiquidity, "ErrInvalidAmount": types.ErrInvalidAmount,
		"ErrOverflow": types.ErrOverflow,
	} {
		if errors.Is(err, e) {
			return name
		}
	}
	panic("unmapped error: " + err.Error())
}

// trade is a step to run: a buy of quote or a sell of tokens. A sell amount of 0 means "all
// outstanding tokens" and a buy amount of 0 means "exactly enough to complete the curve".
type trade struct {
	buy    bool
	amount sdkmath.Int
}

func buy(n sdkmath.Int) trade  { return trade{true, n} }
func sell(n sdkmath.Int) trade { return trade{false, n} }

var (
	completeExactly = trade{true, sdkmath.ZeroInt()}
	sellAll         = trade{false, sdkmath.ZeroInt()}
)

// costToComplete is the least quote_in that completes the curve from s.
func costToComplete(s types.CurveState, p types.Params) sdkmath.Int {
	k := new(big.Int).Mul(s.VQuote.BigInt(), s.VToken.BigInt())
	den := new(big.Int).Sub(s.VToken.BigInt(), s.RToken.BigInt())
	q := new(big.Int).Quo(k, den)
	if new(big.Int).Mul(q, den).Cmp(k) < 0 {
		q.Add(q, big.NewInt(1))
	}
	q.Sub(q, s.VQuote.BigInt())
	fb := big.NewInt(int64(p.TradeFeeBps))
	fee := new(big.Int).Mul(q, fb)
	d := new(big.Int).Sub(big.NewInt(types.BpsDenominator), fb)
	feeQ, rem := new(big.Int).QuoRem(fee, d, new(big.Int))
	if rem.Sign() > 0 {
		feeQ.Add(feeQ, big.NewInt(1))
	}
	// Search upwards from q + fee for the first quote_in whose fee-reduced part reaches q.
	in := new(big.Int).Add(q, feeQ)
	for {
		if res, err := types.Buy(s, sdkmath.NewIntFromBigInt(in), p.FeeParams()); err == nil && res.Completes {
			return sdkmath.NewIntFromBigInt(in)
		}
		in.Add(in, big.NewInt(1))
	}
}

func sequence(name string, p types.Params, trades ...trade) SequenceVector {
	if err := p.Validate(); err != nil {
		panic(fmt.Sprintf("%s: %v", name, err))
	}
	s := types.NewCurveState(p)
	seq := SequenceVector{
		Name: name,
		Params: ParamsVector{
			TotalSupply: p.TotalSupply.String(), InitialVirtualToken: p.InitialVirtualToken.String(),
			InitialRealToken: p.InitialRealToken.String(), InitialVirtualQuote: p.InitialVirtualQuote.String(),
			TradeFeeBps: p.TradeFeeBps, ProtocolShareBps: p.ProtocolShareBps, CreatorShareBps: p.CreatorShareBps,
			GraduationFee: p.GraduationFee.Amount.String(),
		},
		ReservedToken:  p.ReservedToken().String(),
		FinalQuote:     types.FinalQuote(p).String(),
		MaxDevBuyToken: p.MaxDevBuyTokens().String(),
		Before:         stateVector(s),
	}
	complete := false
	for _, tr := range trades {
		amount := tr.amount
		if tr.buy && amount.IsZero() {
			amount = costToComplete(s, p)
		}
		if !tr.buy && amount.IsZero() {
			amount = p.InitialRealToken.Sub(s.RToken)
		}
		step := StepVector{AmountIn: amount.String()}
		if tr.buy {
			step.Side = "buy"
			var res types.BuyResult
			var err error
			if complete {
				err = types.ErrCurveComplete
			} else {
				res, err = types.Buy(s, amount, p.FeeParams())
			}
			if err != nil {
				step.Error = lpErrName(err)
				step.ProgressBps = progress(p, s, complete)
				seq.Steps = append(seq.Steps, step)
				continue
			}
			s = res.State
			step.AmountOut, step.CurveQuote, step.Refund = res.TokensOut.String(), res.QuoteNet.String(), res.Refund.String()
			step.Fee, step.FeeProtocol, step.FeeCreator = res.Fees.Total.String(), res.Fees.Protocol.String(), res.Fees.Creator.String()
			step.Completes = res.Completes
			if res.Completes {
				complete = true
				poolQuote := s.RQuote.Sub(p.GraduationFee.Amount)
				shares, err := ammtypes.InitialShares(poolQuote, p.ReservedToken())
				if err != nil {
					panic(fmt.Sprintf("%s: graduation pool: %v", name, err))
				}
				step.Graduation = &GraduationVector{
					GraduationFee: p.GraduationFee.Amount.String(), PoolQuote: poolQuote.String(),
					PoolToken: p.ReservedToken().String(), LPBurned: shares.Add(ammtypes.MinimumLiquidity).String(),
				}
			}
		} else {
			step.Side = "sell"
			var res types.SellResult
			var err error
			if complete {
				err = types.ErrCurveComplete
			} else {
				res, err = types.Sell(s, amount, p.FeeParams())
			}
			if err != nil {
				step.Error = lpErrName(err)
				step.ProgressBps = progress(p, s, complete)
				seq.Steps = append(seq.Steps, step)
				continue
			}
			s = res.State
			step.AmountOut, step.CurveQuote = res.QuoteOut.String(), res.QuoteGross.String()
			step.Fee, step.FeeProtocol, step.FeeCreator = res.Fees.Total.String(), res.Fees.Protocol.String(), res.Fees.Creator.String()
		}
		after := stateVector(s)
		step.After = &after
		step.ProgressBps = progress(p, s, complete)
		seq.Steps = append(seq.Steps, step)
	}
	return seq
}

func progress(p types.Params, s types.CurveState, complete bool) uint32 {
	if complete {
		return types.BpsDenominator
	}
	return types.ProgressBps(p.InitialRealToken, s.RToken)
}

func degen(n int64) sdkmath.Int { return sdkmath.NewIntWithDecimal(n, 6) }

// tinyParams is a curve small enough that every rounding step shows.
func tinyParams() types.Params {
	p := types.DefaultParams()
	p.InitialVirtualToken = sdkmath.NewInt(100_000_000)
	p.InitialRealToken = sdkmath.NewInt(66_670_000)
	p.InitialVirtualQuote = sdkmath.NewInt(1_000_000)
	p.GraduationFee.Amount = sdkmath.NewInt(1_000)
	p.TotalSupply = p.InitialRealToken.Add(sdkmath.NewInt(20_000_000))
	return p
}

func withFee(p types.Params, fee, creator uint32) types.Params {
	p.TradeFeeBps, p.CreatorShareBps, p.ProtocolShareBps = fee, creator, types.BpsDenominator-creator
	return p
}

func buildLaunchpadVectors() []SequenceVector {
	r := rand.New(rand.NewSource(20261208)) //nolint:gosec // deterministic vectors
	d := types.DefaultParams()
	tokens := types.Tokens
	v := []SequenceVector{
		sequence("single buy of 1 DEGEN", d, buy(degen(1))),
		sequence("buy 100 DEGEN, sell everything back", d, buy(degen(100)), sellAll),
		sequence("quote_in of 1 unit does not cover the fee", d, buy(sdkmath.NewInt(1))),
		sequence("smallest buys: 2 and 3 units", d, buy(sdkmath.NewInt(2)), buy(sdkmath.NewInt(3))),
		sequence("sell dust returns nothing after the fee", d, buy(degen(10)), sell(sdkmath.NewInt(1))),
		sequence("sell more than the curve sold", d, buy(degen(10)), sell(tokens(10_000_000))),
		sequence("sell on a fresh curve", d, sell(tokens(1))),
		sequence("dev buy just under the 10% cap", d, buy(degen(240)), buy(degen(1))),
		sequence("exact graduation buy, no refund", d, completeExactly),
		sequence("last buy cut with refund", d, buy(degen(5_000)), buy(degen(20_000))),
		sequence("graduation in one whale buy", d, buy(degen(1_000_000))),
		sequence("buy and sell after graduation fail", d, buy(degen(1_000_000)), buy(degen(1)), sell(tokens(1))),
		sequence("ladder of ten buys to graduation", d,
			buy(degen(500)), buy(degen(500)), buy(degen(800)), buy(degen(1_000)), buy(degen(1_000)),
			buy(degen(1_200)), buy(degen(1_500)), buy(degen(1_000)), buy(degen(1_000)), buy(degen(2_000))),
		sequence("buy, partial sells, buy to graduation", d,
			buy(degen(2_000)), sell(tokens(50_000_000)), sell(tokens(12_345_678)), buy(degen(3_000)), completeExactly),
		sequence("round trip at 90% progress", d, buy(degen(7_000)), buy(degen(300)), sellAll),
		sequence("zero fee", withFee(d, 0, 0), buy(degen(100)), sell(tokens(1_000_000)), completeExactly),
		sequence("fee 30 bps, all to protocol", withFee(d, 30, 0), buy(degen(250)), sellAll, buy(degen(9_999))),
		sequence("fee 100 bps, all to creator", withFee(d, 100, 10_000), buy(degen(250)), sell(tokens(1_000)), completeExactly),
		sequence("fee 9999 bps", withFee(d, 9_999, 3_000), buy(degen(10_000)), sell(tokens(1)), sellAll),
		sequence("tiny curve: unit rounding", tinyParams(),
			buy(sdkmath.NewInt(2)), buy(sdkmath.NewInt(101)), sell(sdkmath.NewInt(50)), sell(sdkmath.NewInt(1)), buy(sdkmath.NewInt(999))),
		sequence("tiny curve: graduation", tinyParams(), buy(sdkmath.NewInt(500_000)), completeExactly),
		sequence("tiny curve: overshoot by one unit", tinyParams(), buy(costToCompleteFresh(tinyParams()).AddRaw(1))),
	}
	// Pseudo-random sequences on default and randomized curves.
	for n := 0; n < 14; n++ {
		p := d
		if n%2 == 1 {
			p = withFee(d, []uint32{10, 30, 100, 250}[r.Intn(4)], r.Uint32()%(types.BpsDenominator+1))
			p.InitialVirtualQuote = degen(int64(500 + r.Intn(10_000)))
		}
		s := types.NewCurveState(p)
		var trades []trade
		for step := 0; step < 6+r.Intn(15); step++ {
			outstanding := p.InitialRealToken.Sub(s.RToken)
			var tr trade
			if outstanding.IsPositive() && r.Intn(3) == 0 {
				amt := new(big.Int).Rand(r, outstanding.BigInt())
				tr = sell(sdkmath.NewIntFromBigInt(amt).AddRaw(1))
			} else {
				tr = buy(degen(int64(1 + r.Intn(1_500))).AddRaw(int64(r.Intn(1_000_000))))
			}
			trades = append(trades, tr)
			if tr.buy {
				if res, err := types.Buy(s, tr.amount, p.FeeParams()); err == nil {
					s = res.State
					if res.Completes {
						break
					}
				}
			} else if res, err := types.Sell(s, tr.amount, p.FeeParams()); err == nil {
				s = res.State
			}
		}
		if n%3 == 0 && s.RToken.IsPositive() {
			trades = append(trades, completeExactly)
		}
		v = append(v, sequence(fmt.Sprintf("random #%d", n+1), p, trades...))
	}
	return v
}

func costToCompleteFresh(p types.Params) sdkmath.Int {
	return costToComplete(types.NewCurveState(p), p)
}

func TestLaunchpadVectors(t *testing.T) {
	v := buildLaunchpadVectors()
	require.GreaterOrEqual(t, len(v), 30, "P02 §4: at least 30 sequences")
	var cut, graduation int
	for _, seq := range v {
		for _, st := range seq.Steps {
			if st.Completes {
				graduation++
				if st.Refund != "0" {
					cut++
				}
			}
		}
	}
	require.Positive(t, cut, "a last-buy cut with refund")
	require.Positive(t, graduation, "a graduation")

	var buf bytes.Buffer
	enc := json.NewEncoder(&buf)
	enc.SetEscapeHTML(false)
	enc.SetIndent("", "  ")
	require.NoError(t, enc.Encode(v))
	got := buf.Bytes()
	if *updateVectors {
		require.NoError(t, os.WriteFile(launchpadVectorPath, got, 0o600))
		t.Logf("wrote %s (%d sequences, %d graduations, %d cuts)", launchpadVectorPath, len(v), graduation, cut)
		return
	}
	want, err := os.ReadFile(launchpadVectorPath)
	require.NoError(t, err, "missing vectors: run make -C chain vectors")
	require.Equal(t, string(want), string(got), "launchpad.json is stale: run make -C chain vectors")
}
