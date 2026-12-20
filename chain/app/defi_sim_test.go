package app_test

import (
	"flag"
	"fmt"
	"math/rand"
	"sort"
	"strings"
	"testing"

	sdkmath "cosmossdk.io/math"
	sdk "github.com/cosmos/cosmos-sdk/types"
	sdkerrors "github.com/cosmos/cosmos-sdk/types/errors"
	"github.com/stretchr/testify/require"

	"github.com/slipperyjar/degen-chain/chain/app/params"
	"github.com/slipperyjar/degen-chain/chain/testutil/apptesting"
	ammtypes "github.com/slipperyjar/degen-chain/chain/x/amm/types"
	lptypes "github.com/slipperyjar/degen-chain/chain/x/launchpad/types"
	tokentypes "github.com/slipperyjar/degen-chain/chain/x/token/types"
)

var (
	simSeed   = flag.Int64("defi.seed", 20261208, "seed of TestDeFiSimulation")
	simBlocks = flag.Int("defi.blocks", 600, "number of blocks of TestDeFiSimulation")
)

const simGas = 2_000_000

// sim drives random x/token, x/amm and x/launchpad messages through signed txs.
type sim struct {
	t        *testing.T
	a        *apptesting.TestApp
	r        *rand.Rand
	lp       lptypes.Params
	creates  uint64
	ok, fail map[string]int
	codes    map[string]int
	multihop int
}

type simOp struct {
	name   string
	weight int
	// build returns the signer and message, or ok=false when no valid input exists right now.
	build func(s *sim) (signer apptesting.Account, msg sdk.Msg, ok bool)
}

func (s *sim) account() apptesting.Account { return s.a.Accounts[s.r.Intn(len(s.a.Accounts))] }

func (s *sim) curves() (active, complete []lptypes.Curve) {
	err := s.a.LaunchpadKeeper.Curves.Walk(s.a.Ctx(), nil, func(_ []byte, c lptypes.Curve) (bool, error) {
		if c.Complete {
			complete = append(complete, c)
		} else {
			active = append(active, c)
		}
		return false, nil
	})
	require.NoError(s.t, err)
	return active, complete
}

func (s *sim) pools() []ammtypes.Pool {
	var out []ammtypes.Pool
	err := s.a.AMMKeeper.Pools.Walk(s.a.Ctx(), nil, func(_ uint64, p ammtypes.Pool) (bool, error) {
		out = append(out, p)
		return false, nil
	})
	require.NoError(s.t, err)
	return out
}

func (s *sim) balances(addr sdk.AccAddress) sdk.Coins {
	return s.a.BankKeeper.GetAllBalances(s.a.Ctx(), addr)
}

// fraction returns between lo% and hi% of amount, at least 1.
func (s *sim) fraction(amount sdkmath.Int, lo, hi int) sdkmath.Int {
	v := amount.MulRaw(int64(lo + s.r.Intn(hi-lo+1))).QuoRaw(100)
	if !v.IsPositive() {
		return sdkmath.OneInt()
	}
	return v
}

// holder picks a random account holding a denom accepted by keep, and that coin.
func (s *sim) holder(keep func(denom string) bool) (apptesting.Account, sdk.Coin, bool) {
	for _, i := range s.r.Perm(len(s.a.Accounts)) {
		acc := s.a.Accounts[i]
		var coins []sdk.Coin
		for _, c := range s.balances(acc.Address) {
			if keep(c.Denom) {
				coins = append(coins, c)
			}
		}
		if len(coins) > 0 {
			return acc, coins[s.r.Intn(len(coins))], true
		}
	}
	return apptesting.Account{}, sdk.Coin{}, false
}

// route walks up to maxHops distinct pools from denomIn.
func (s *sim) route(denomIn string, maxHops int) []ammtypes.SwapRoute {
	pools := s.pools()
	used := map[uint64]bool{}
	cur := denomIn
	var routes []ammtypes.SwapRoute
	hops := 1 + s.r.Intn(maxHops)
	for len(routes) < hops {
		var options []ammtypes.Pool
		for _, p := range pools {
			if !used[p.Id] && (p.Denom0 == cur || p.Denom1 == cur) {
				options = append(options, p)
			}
		}
		if len(options) == 0 {
			break
		}
		p := options[s.r.Intn(len(options))]
		used[p.Id] = true
		next, err := p.Other(cur)
		require.NoError(s.t, err)
		cur = next
		routes = append(routes, ammtypes.SwapRoute{PoolId: p.Id, DenomOut: cur})
	}
	return routes
}

func isLP(denom string) bool { return strings.HasPrefix(denom, "amm/") }

func simOps() []simOp {
	native := params.BaseDenom
	return []simOp{
		{"token.create", 2, func(s *sim) (apptesting.Account, sdk.Msg, bool) {
			acc := s.account()
			salt := make([]byte, tokentypes.SaltLength)
			_, err := s.r.Read(salt)
			require.NoError(s.t, err)
			s.creates++
			return acc, &tokentypes.MsgCreateToken{
				Creator: acc.Address.String(), Salt: salt, Symbol: fmt.Sprintf("SIM%d", s.creates),
				Name: fmt.Sprintf("Sim token %d", s.creates), Decimals: 6,
				InitialSupply: sdkmath.NewInt(1 + s.r.Int63n(1<<50)).MulRaw(1_000),
			}, true
		}},
		{"launchpad.create", 3, func(s *sim) (apptesting.Account, sdk.Msg, bool) {
			acc := s.account()
			s.creates++
			salt := grindSalt(s.t, acc.Address, s.lp.RequiredTaSuffix, s.creates)
			dev := sdkmath.ZeroInt()
			if s.r.Intn(2) == 0 {
				dev = tokentypes.DisplayToBase(int64(1 + s.r.Intn(260))) // > ~241 DEGEN exceeds the dev buy cap
			}
			return acc, &lptypes.MsgCreate{
				Creator: acc.Address.String(), Salt: salt[:], Symbol: fmt.Sprintf("PUMP%d", s.creates),
				Name: fmt.Sprintf("Curve coin %d", s.creates), DevBuyQuote: dev, MinTokensOut: sdkmath.ZeroInt(),
			}, true
		}},
		{"launchpad.buy", 20, func(s *sim) (apptesting.Account, sdk.Msg, bool) {
			active, complete := s.curves()
			if len(active) == 0 {
				return apptesting.Account{}, nil, false
			}
			c := active[s.r.Intn(len(active))]
			if len(complete) > 0 && s.r.Intn(20) == 0 {
				c = complete[s.r.Intn(len(complete))] // must fail with ErrCurveComplete
			}
			var in sdkmath.Int
			switch k := s.r.Intn(100); {
			case k < 80:
				in = tokentypes.DisplayToBase(int64(1 + s.r.Intn(800)))
			case k < 95:
				in = tokentypes.DisplayToBase(int64(1 + s.r.Intn(3_000)))
			default:
				in = tokentypes.DisplayToBase(20_000) // completes any curve
			}
			in = in.AddRaw(s.r.Int63n(1_000_000))
			minOut := sdkmath.ZeroInt()
			if s.r.Intn(4) == 0 && !c.Complete {
				if q, err := lptypes.Buy(c.State(), in, s.lp.FeeParams()); err == nil {
					minOut = q.TokensOut
				}
			}
			acc := s.account()
			return acc, &lptypes.MsgBuy{Buyer: acc.Address.String(), Ta: c.Ta, QuoteIn: in, MinTokensOut: minOut}, true
		}},
		{"launchpad.sell", 10, func(s *sim) (apptesting.Account, sdk.Msg, bool) {
			active, _ := s.curves()
			onCurve := map[string]string{}
			for _, c := range active {
				onCurve[c.Denom] = c.Ta
			}
			acc, coin, ok := s.holder(func(d string) bool { return onCurve[d] != "" })
			if !ok {
				return apptesting.Account{}, nil, false
			}
			amt := s.fraction(coin.Amount, 1, 100)
			return acc, &lptypes.MsgSell{Seller: acc.Address.String(), Ta: onCurve[coin.Denom], TokensIn: amt, MinQuoteOut: sdkmath.ZeroInt()}, true
		}},
		{"launchpad.claim", 2, func(s *sim) (apptesting.Account, sdk.Msg, bool) {
			active, complete := s.curves()
			all := append(active, complete...)
			sort.Slice(all, func(i, j int) bool { return all[i].CreatorFeesAccrued.GT(all[j].CreatorFeesAccrued) })
			if len(all) == 0 || !all[0].CreatorFeesAccrued.IsPositive() {
				return apptesting.Account{}, nil, false
			}
			c := all[s.r.Intn(min(len(all), 3))]
			creator := s.account()
			if s.r.Intn(10) != 0 { // mostly the real creator; otherwise ErrUnauthorized
				for _, acc := range s.a.Accounts {
					if acc.Address.String() == c.Creator {
						creator = acc
					}
				}
			}
			return creator, &lptypes.MsgClaimCreatorFees{Creator: creator.Address.String(), Ta: c.Ta}, true
		}},
		{"amm.create_pool", 4, func(s *sim) (apptesting.Account, sdk.Msg, bool) {
			active, _ := s.curves()
			onCurve := map[string]bool{}
			for _, c := range active {
				onCurve[c.Denom] = true
			}
			// Mostly coins that may get a pool; sometimes a coin still on its curve (ErrDenomOnCurve).
			anyCoin := s.r.Intn(8) == 0
			acc, coin, ok := s.holder(func(d string) bool { return d != native && !isLP(d) && (anyCoin || !onCurve[d]) })
			if !ok {
				return apptesting.Account{}, nil, false
			}
			other := sdk.NewCoin(native, s.balances(acc.Address).AmountOf(native))
			// Sometimes pair two tokens (multi-hop paths need them).
			for _, c := range s.balances(acc.Address) {
				if c.Denom != coin.Denom && c.Denom != native && !isLP(c.Denom) && !onCurve[c.Denom] && s.r.Intn(3) == 0 {
					other = c
					break
				}
			}
			tiers := []uint32{10, 30, 100, 10, 30, 100, 30, 50} // 50 is not an allowed tier
			return acc, &ammtypes.MsgCreatePool{
				Creator: acc.Address.String(),
				DenomA:  coin.Denom, AmountA: s.fraction(coin.Amount, 5, 40),
				DenomB: other.Denom, AmountB: s.fraction(other.Amount, 1, 5),
				FeeBps: tiers[s.r.Intn(len(tiers))],
			}, true
		}},
		{"amm.add_liquidity", 4, func(s *sim) (apptesting.Account, sdk.Msg, bool) {
			pools := s.pools()
			if len(pools) == 0 {
				return apptesting.Account{}, nil, false
			}
			p := pools[s.r.Intn(len(pools))]
			acc := s.account()
			// Prefer an account that holds both sides; otherwise the deposit fails with ErrInvalidAmount.
			for _, i := range s.r.Perm(len(s.a.Accounts)) {
				b := s.balances(s.a.Accounts[i].Address)
				if b.AmountOf(p.Denom0).IsPositive() && b.AmountOf(p.Denom1).IsPositive() && s.r.Intn(10) != 0 {
					acc = s.a.Accounts[i]
					break
				}
			}
			bal := s.balances(acc.Address)
			return acc, &ammtypes.MsgAddLiquidity{
				Sender: acc.Address.String(), PoolId: p.Id,
				MaxA: s.fraction(bal.AmountOf(p.Denom0).AddRaw(1), 1, 30), MaxB: s.fraction(bal.AmountOf(p.Denom1).AddRaw(1), 1, 30),
				MinShares: sdkmath.ZeroInt(),
			}, true
		}},
		{"amm.remove_liquidity", 3, func(s *sim) (apptesting.Account, sdk.Msg, bool) {
			acc, coin, ok := s.holder(isLP)
			if !ok {
				return apptesting.Account{}, nil, false
			}
			var id uint64
			_, err := fmt.Sscanf(coin.Denom, "amm/%d", &id)
			require.NoError(s.t, err)
			return acc, &ammtypes.MsgRemoveLiquidity{
				Sender: acc.Address.String(), PoolId: id, Shares: s.fraction(coin.Amount, 1, 100),
				MinA: sdkmath.ZeroInt(), MinB: sdkmath.ZeroInt(),
			}, true
		}},
		{"amm.swap_exact_in", 12, func(s *sim) (apptesting.Account, sdk.Msg, bool) {
			acc, coin, ok := s.holder(func(d string) bool { return !isLP(d) })
			if !ok {
				return apptesting.Account{}, nil, false
			}
			routes := s.route(coin.Denom, 3)
			if len(routes) == 0 {
				return apptesting.Account{}, nil, false
			}
			return acc, &ammtypes.MsgSwapExactIn{
				Sender: acc.Address.String(), Routes: routes,
				TokenIn: sdk.NewCoin(coin.Denom, s.fraction(coin.Amount, 1, 20)), MinAmountOut: sdkmath.OneInt(),
			}, true
		}},
		{"amm.swap_exact_out", 6, func(s *sim) (apptesting.Account, sdk.Msg, bool) {
			acc, coin, ok := s.holder(func(d string) bool { return !isLP(d) })
			if !ok {
				return apptesting.Account{}, nil, false
			}
			routes := s.route(coin.Denom, 3)
			if len(routes) == 0 {
				return apptesting.Account{}, nil, false
			}
			last, err := s.a.AMMKeeper.GetPool(s.a.Ctx(), routes[len(routes)-1].PoolId)
			require.NoError(s.t, err)
			lastIn, err := last.Other(routes[len(routes)-1].DenomOut)
			require.NoError(s.t, err)
			_, rOut, err := last.Reserves(lastIn)
			require.NoError(s.t, err)
			out := rOut.MulRaw(int64(1 + s.r.Intn(500))).QuoRaw(10_000).AddRaw(1)
			return acc, &ammtypes.MsgSwapExactOut{
				Sender: acc.Address.String(), Routes: routes,
				TokenOut: sdk.NewCoin(routes[len(routes)-1].DenomOut, out), MaxAmountIn: coin.Amount,
			}, true
		}},
	}
}

// TestDeFiSimulation sends weighted random messages of x/token, x/amm and x/launchpad, one tx
// per block, for -defi.blocks blocks (500+), and checks every invariant after every block.
// Failing txs are expected (slippage, complete curves, missing pools…) but must fail with a
// module error or insufficient funds, never out of gas or a panic.
func TestDeFiSimulation(t *testing.T) {
	require.GreaterOrEqual(t, *simBlocks, 500, "P02 §4 asks for 500+ blocks")
	a := apptesting.Setup(t, 12)
	lp, err := a.LaunchpadKeeper.GetParams(a.Ctx())
	require.NoError(t, err)
	s := &sim{
		t: t, a: a, r: rand.New(rand.NewSource(*simSeed)), lp: lp, //nolint:gosec // deterministic simulation
		ok: map[string]int{}, fail: map[string]int{}, codes: map[string]int{},
	}
	ops := simOps()
	total := 0
	for _, op := range ops {
		total += op.weight
	}
	pick := func() simOp {
		n := s.r.Intn(total)
		for _, op := range ops {
			if n < op.weight {
				return op
			}
			n -= op.weight
		}
		panic("unreachable")
	}

	start := a.LastBlockHeight()
	for block := 0; block < *simBlocks; block++ {
		op := pick()
		signer, msg, ok := op.build(s)
		if !ok {
			a.NextBlock()
		} else {
			res := a.DeliverTx(signer, simGas, msg)
			if res.Code == 0 {
				s.ok[op.name]++
				if sw, isSwap := msg.(*ammtypes.MsgSwapExactIn); isSwap && len(sw.Routes) > 1 {
					s.multihop++
				}
				if sw, isSwap := msg.(*ammtypes.MsgSwapExactOut); isSwap && len(sw.Routes) > 1 {
					s.multihop++
				}
			} else {
				s.fail[op.name]++
				key := fmt.Sprintf("%s:%d", res.Codespace, res.Code)
				s.codes[key]++
				switch res.Codespace {
				case lptypes.ModuleName, ammtypes.ModuleName, tokentypes.ModuleName:
				case sdkerrors.RootCodespace:
					require.Equal(t, sdkerrors.ErrInsufficientFunds.ABCICode(), res.Code,
						"block %d, %s: unexpected sdk error: %s", block, op.name, res.Log)
				default:
					t.Fatalf("block %d, %s: unexpected failure %s: %s", block, op.name, key, res.Log)
				}
			}
		}
		require.NoError(t, a.App.CheckInvariants(a.Ctx()), "block %d after %s", block, op.name)
	}

	active, complete := s.curves()
	okTotal, failTotal := 0, 0
	for _, op := range ops {
		t.Logf("%-22s ok %4d  failed %4d", op.name, s.ok[op.name], s.fail[op.name])
		okTotal += s.ok[op.name]
		failTotal += s.fail[op.name]
		require.Positive(t, s.ok[op.name], "%s never succeeded", op.name)
	}
	t.Logf("failure codes: %v", s.codes)
	t.Logf("%d blocks, %d curves (%d graduated), %d pools, %d multi-hop swaps", a.LastBlockHeight()-start,
		len(active)+len(complete), len(complete), len(s.pools()), s.multihop)
	require.GreaterOrEqual(t, a.LastBlockHeight()-start, int64(500))
	require.NotEmpty(t, complete, "at least one curve graduated")
	require.Positive(t, s.multihop, "at least one multi-hop swap")
	require.Greater(t, okTotal, failTotal, "most txs succeed")
}
