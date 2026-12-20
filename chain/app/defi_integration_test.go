package app_test

import (
	"math/rand"
	"testing"

	sdkmath "cosmossdk.io/math"
	sdk "github.com/cosmos/cosmos-sdk/types"
	"github.com/stretchr/testify/require"

	"github.com/slipperyjar/degen-chain/chain/accounts"
	"github.com/slipperyjar/degen-chain/chain/app/params"
	"github.com/slipperyjar/degen-chain/chain/testutil/apptesting"
	ammtypes "github.com/slipperyjar/degen-chain/chain/x/amm/types"
	lptypes "github.com/slipperyjar/degen-chain/chain/x/launchpad/types"
	tokentypes "github.com/slipperyjar/degen-chain/chain/x/token/types"
)

// integrationGas is the gas limit of every tx in the scenario; the fee is TxFee(gas) whatever the
// tx uses (the SDK does not refund unused gas).
const integrationGas = 1_000_000

// TestDeFiIntegration runs the P02 §4 scenario through signed txs and FinalizeBlock: a coin with
// a dev buy, 50 random traders up to graduation, swaps in the graduated pool, a creator fee claim.
// Every participant's balance is checked to the base unit after every tx.
func TestDeFiIntegration(t *testing.T) {
	a := apptesting.Setup(t, 52)
	native := params.BaseDenom
	lp, err := a.LaunchpadKeeper.GetParams(a.Ctx())
	require.NoError(t, err)
	ap, err := a.AMMKeeper.GetParams(a.Ctx())
	require.NoError(t, err)
	fp := lp.FeeParams()
	spec := specEventFields(t)
	for _, name := range []string{"amm.EventPoolCreated", "amm.EventSwap", "amm.EventLiquidityRemoved", "launchpad.EventCurveTrade", "launchpad.EventGraduated"} {
		require.NotEmpty(t, spec[name], "01 §13 lists %s", name)
	}
	require.Contains(t, spec["launchpad.EventCurveTrade"], "side")
	require.Contains(t, spec["launchpad.EventCurveTrade"], "progress_bps", "the whole row is parsed")
	require.Contains(t, spec["token.EventTokenCreated"], "mint_admin")
	fee := apptesting.TxFee(integrationGas)

	creator, traders, swapper := a.Accounts[0], a.Accounts[1:51], a.Accounts[51]
	treasury, launchpad, amm, burn := modAddr(accounts.Treasury), modAddr(lptypes.ModuleName), modAddr(ammtypes.ModuleName), modAddr(accounts.Burn)
	l := newLedger(t, a)
	for _, acc := range a.Accounts {
		l.track(acc.Address, native)
	}
	for _, m := range []sdk.AccAddress{treasury, launchpad, amm, burn} {
		l.track(m, native)
	}
	specChecked := 0

	// 1. Create with a dev buy.
	salt := grindSalt(t, creator.Address, lp.RequiredTaSuffix, 0)
	ta := tokentypes.DeriveTA(creator.Address, salt)
	denom := tokentypes.DenomFromTA(ta)
	devBuy := tokentypes.DisplayToBase(200)
	state := lptypes.NewCurveState(lp)
	dev, err := lptypes.Buy(state, devBuy, fp)
	require.NoError(t, err)
	res := deliverOK(t, a, creator, integrationGas, &lptypes.MsgCreate{
		Creator: creator.Address.String(), Salt: salt[:], Symbol: "TRNCH", Name: "Trench coin",
		Metadata:    tokentypes.Metadata{Description: "Integration test coin"},
		DevBuyQuote: devBuy, MinTokensOut: dev.TokensOut,
	})
	specChecked += requireSpecFields(t, spec, res.Events)
	l.add(creator.Address, native, fee.Add(lp.CreateFee.Amount).Add(dev.QuoteSpent).Neg())
	l.add(creator.Address, denom, dev.TokensOut)
	l.add(treasury, native, lp.CreateFee.Amount.Add(dev.Fees.Protocol))
	l.add(launchpad, native, dev.QuoteNet.Add(dev.Fees.Creator))
	l.add(launchpad, denom, lp.TotalSupply.Sub(dev.TokensOut))
	state, accrued := dev.State, dev.Fees.Creator
	l.check()

	created := typedEvents[*tokentypes.EventTokenCreated](t, res.Events)
	require.Len(t, created, 1)
	require.Equal(t, tokentypes.ORIGIN_LAUNCHPAD, created[0].Origin)
	require.Equal(t, lp.TotalSupply.String(), created[0].TotalSupply)
	require.Len(t, typedEvents[*lptypes.EventCurveCreated](t, res.Events), 1)
	devTrades := typedEvents[*lptypes.EventCurveTrade](t, res.Events)
	require.Len(t, devTrades, 1)
	require.Equal(t, dev.TokensOut.String(), devTrades[0].TokenAmount)

	// 2. Fifty traders buy and sell in random order until the curve graduates.
	r := rand.New(rand.NewSource(7)) //nolint:gosec // deterministic scenario
	traded := map[int]bool{}
	var poolID uint64
	var poolQuote, poolToken sdkmath.Int
	trades := 0
	for round := 0; poolID == 0; round++ {
		require.Less(t, round, 20, "the curve should graduate")
		for _, i := range r.Perm(len(traders)) {
			if poolID != 0 {
				break
			}
			tr := traders[i]
			traded[i] = true
			trades++
			held := l.get(tr.Address, denom)

			if trades == 10 {
				// A buy with a too-tight min_tokens_out fails with ErrSlippage and only costs the fee.
				q, err := lptypes.Buy(state, tokentypes.DisplayToBase(50), fp)
				require.NoError(t, err)
				res := a.DeliverTx(tr, integrationGas, &lptypes.MsgBuy{
					Buyer: tr.Address.String(), Ta: tokentypes.TAString(ta), QuoteIn: tokentypes.DisplayToBase(50), MinTokensOut: q.TokensOut.AddRaw(1),
				})
				require.Equal(t, lptypes.ModuleName, res.Codespace)
				require.Equal(t, lptypes.ErrSlippage.ABCICode(), res.Code)
				l.add(tr.Address, native, fee.Neg())
				l.check()
				continue
			}

			if held.IsPositive() && r.Intn(100) < 25 {
				amt := held.MulRaw(int64(1 + r.Intn(60))).QuoRaw(100)
				if amt.IsZero() {
					amt = held
				}
				s, err := lptypes.Sell(state, amt, fp)
				require.NoError(t, err)
				res := deliverOK(t, a, tr, integrationGas, &lptypes.MsgSell{
					Seller: tr.Address.String(), Ta: tokentypes.TAString(ta), TokensIn: amt, MinQuoteOut: s.QuoteOut,
				})
				specChecked += requireSpecFields(t, spec, res.Events)
				ev := typedEvents[*lptypes.EventCurveTrade](t, res.Events)
				require.Len(t, ev, 1)
				require.Equal(t, lptypes.TRADE_SIDE_SELL, ev[0].Side)
				require.Equal(t, s.QuoteGross.String(), ev[0].QuoteGross)
				require.Equal(t, s.QuoteOut.String(), ev[0].QuoteNet)
				require.Equal(t, s.State.RQuote.String(), ev[0].RQuote)
				l.add(tr.Address, native, s.QuoteOut.Sub(fee))
				l.add(tr.Address, denom, amt.Neg())
				l.add(treasury, native, s.Fees.Protocol)
				l.add(launchpad, native, s.QuoteGross.Sub(s.Fees.Creator).Neg())
				l.add(launchpad, denom, amt)
				state, accrued = s.State, accrued.Add(s.Fees.Creator)
				l.check()
				continue
			}

			in := tokentypes.DisplayToBase(int64(20 + r.Intn(280))).AddRaw(r.Int63n(1_000_000))
			b, err := lptypes.Buy(state, in, fp)
			require.NoError(t, err)
			res := deliverOK(t, a, tr, integrationGas, &lptypes.MsgBuy{
				Buyer: tr.Address.String(), Ta: tokentypes.TAString(ta), QuoteIn: in, MinTokensOut: b.TokensOut,
			})
			specChecked += requireSpecFields(t, spec, res.Events)
			ev := typedEvents[*lptypes.EventCurveTrade](t, res.Events)
			require.Len(t, ev, 1)
			require.Equal(t, lptypes.TRADE_SIDE_BUY, ev[0].Side)
			require.Equal(t, b.TokensOut.String(), ev[0].TokenAmount)
			require.Equal(t, b.QuoteSpent.String(), ev[0].QuoteGross)
			require.Equal(t, b.Fees.Total.String(), ev[0].FeeTotal)
			require.Equal(t, lptypes.ProgressBps(lp.InitialRealToken, b.State.RToken), ev[0].ProgressBps)
			l.add(tr.Address, native, b.QuoteSpent.Add(fee).Neg())
			l.add(tr.Address, denom, b.TokensOut)
			l.add(treasury, native, b.Fees.Protocol)
			l.add(launchpad, native, b.QuoteNet.Add(b.Fees.Creator))
			l.add(launchpad, denom, b.TokensOut.Neg())
			state, accrued = b.State, accrued.Add(b.Fees.Creator)

			if b.Completes {
				grads := typedEvents[*lptypes.EventGraduated](t, res.Events)
				require.Len(t, grads, 1)
				poolID = grads[0].PoolId
				poolQuote, poolToken = state.RQuote.Sub(lp.GraduationFee.Amount), lp.ReservedToken()
				shares, err := ammtypes.InitialShares(poolQuote, poolToken)
				require.NoError(t, err)
				require.Equal(t, poolQuote.String(), grads[0].QuoteAmount)
				require.Equal(t, poolToken.String(), grads[0].TokenAmount)
				require.Equal(t, shares.Add(ammtypes.MinimumLiquidity).String(), grads[0].LpBurned)
				l.add(treasury, native, lp.GraduationFee.Amount)
				l.add(launchpad, native, state.RQuote.Neg())
				l.add(launchpad, denom, poolToken.Neg())
				l.add(amm, native, poolQuote)
				l.add(amm, denom, poolToken)
				l.add(burn, ammtypes.LPDenom(poolID), shares.Add(ammtypes.MinimumLiquidity))
				t.Logf("graduated after %d trades in round %d: pool %d, %s quote, %s tokens", trades, round+1, poolID, poolQuote, poolToken)
			}
			l.check()
		}
	}
	require.Len(t, traded, 50, "every trader traded")
	require.NoError(t, a.App.CheckInvariants(a.Ctx()))

	// After graduation the curve refuses trades; the failed tx only costs the fee.
	late := traders[0]
	res = a.DeliverTx(late, integrationGas, &lptypes.MsgBuy{
		Buyer: late.Address.String(), Ta: tokentypes.TAString(ta), QuoteIn: tokentypes.DisplayToBase(10), MinTokensOut: sdkmath.ZeroInt(),
	})
	require.Equal(t, lptypes.ErrCurveComplete.ABCICode(), res.Code)
	l.add(late.Address, native, fee.Neg())
	l.check()

	// 3. Swaps in the graduated pool.
	pool, err := a.AMMKeeper.GetPool(a.Ctx(), poolID)
	require.NoError(t, err)
	reserves := map[string]sdkmath.Int{native: poolQuote, denom: poolToken}
	swapIn := func(sender apptesting.Account, denomIn, denomOut string, in sdkmath.Int) {
		out, proto, err := ammtypes.SwapExactIn(reserves[denomIn], reserves[denomOut], in, pool.FeeBps, ap.ProtocolFeeShareBps)
		require.NoError(t, err)
		res := deliverOK(t, a, sender, integrationGas, &ammtypes.MsgSwapExactIn{
			Sender: sender.Address.String(), Routes: []ammtypes.SwapRoute{{PoolId: poolID, DenomOut: denomOut}},
			TokenIn: sdk.NewCoin(denomIn, in), MinAmountOut: out,
		})
		specChecked += requireSpecFields(t, spec, res.Events)
		sw := typedEvents[*ammtypes.EventSwap](t, res.Events)
		require.Len(t, sw, 1)
		require.Equal(t, out.String(), sw[0].AmountOut)
		require.Equal(t, proto.String(), sw[0].ProtocolFee)
		l.add(sender.Address, native, fee.Neg())
		l.add(sender.Address, denomIn, in.Neg())
		l.add(sender.Address, denomOut, out)
		l.add(treasury, denomIn, proto)
		l.add(amm, denomIn, in.Sub(proto))
		l.add(amm, denomOut, out.Neg())
		reserves[denomIn], reserves[denomOut] = reserves[denomIn].Add(in).Sub(proto), reserves[denomOut].Sub(out)
		l.check()
	}
	sellers := 0
	for _, tr := range traders {
		if held := l.get(tr.Address, denom); held.IsPositive() && sellers < 5 {
			swapIn(tr, denom, native, held.QuoRaw(2).AddRaw(1))
			sellers++
		}
	}
	require.Equal(t, 5, sellers)
	swapIn(swapper, native, denom, tokentypes.DisplayToBase(250))

	want := lptypes.Tokens(1_000_000)
	in, proto, err := ammtypes.SwapExactOut(reserves[native], reserves[denom], want, pool.FeeBps, ap.ProtocolFeeShareBps)
	require.NoError(t, err)
	res = deliverOK(t, a, swapper, integrationGas, &ammtypes.MsgSwapExactOut{
		Sender: swapper.Address.String(), Routes: []ammtypes.SwapRoute{{PoolId: poolID, DenomOut: denom}},
		TokenOut: sdk.NewCoin(denom, want), MaxAmountIn: in,
	})
	specChecked += requireSpecFields(t, spec, res.Events)
	l.add(swapper.Address, native, in.Add(fee).Neg())
	l.add(swapper.Address, denom, want)
	l.add(treasury, native, proto)
	l.add(amm, native, in.Sub(proto))
	l.add(amm, denom, want.Neg())
	reserves[native], reserves[denom] = reserves[native].Add(in).Sub(proto), reserves[denom].Sub(want)
	l.check()
	pool, err = a.AMMKeeper.GetPool(a.Ctx(), poolID)
	require.NoError(t, err)
	r0, r1, err := pool.Reserves(native)
	require.NoError(t, err)
	require.Equal(t, reserves[native], r0)
	require.Equal(t, reserves[denom], r1)

	// 4. The creator claims the accrued fees; the launchpad account ends empty.
	res = deliverOK(t, a, creator, integrationGas, &lptypes.MsgClaimCreatorFees{Creator: creator.Address.String(), Ta: tokentypes.TAString(ta)})
	specChecked += requireSpecFields(t, spec, res.Events)
	claimed := typedEvents[*lptypes.EventCreatorFeesClaimed](t, res.Events)
	require.Len(t, claimed, 1)
	require.Equal(t, accrued.String(), claimed[0].Amount)
	l.add(creator.Address, native, accrued.Sub(fee))
	l.add(launchpad, native, accrued.Neg())
	l.check()
	require.True(t, a.ModuleBalance(lptypes.ModuleName, native).IsZero())
	require.True(t, a.ModuleBalance(lptypes.ModuleName, denom).IsZero())
	require.NoError(t, a.App.CheckInvariants(a.Ctx()))

	// Supply is conserved: every token sits with a trader, the swapper or the pool.
	sum := sdkmath.ZeroInt()
	for _, acc := range a.Accounts {
		sum = sum.Add(a.Balance(acc.Address, denom))
	}
	sum = sum.Add(a.Balance(amm, denom)).Add(a.Balance(treasury, denom))
	require.Equal(t, lp.TotalSupply, sum)
	require.GreaterOrEqual(t, specChecked, trades, "events checked against 01 §13")
}
