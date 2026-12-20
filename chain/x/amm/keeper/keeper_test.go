package keeper_test

import (
	"testing"

	sdkmath "cosmossdk.io/math"
	sdk "github.com/cosmos/cosmos-sdk/types"
	authtypes "github.com/cosmos/cosmos-sdk/x/auth/types"
	"github.com/stretchr/testify/require"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"

	"github.com/slipperyjar/degen-chain/chain/accounts"
	"github.com/slipperyjar/degen-chain/chain/x/amm/types"
)

const supply = 1_000_000_000_000_000

func TestCreatePool(t *testing.T) {
	f := setup(t, 2)
	alice := f.Accounts[0].Address
	tok := f.newToken(t, alice, sdkmath.NewInt(supply))
	treasury := authtypes.NewModuleAddress(accounts.Treasury)
	treasuryBefore := f.Balance(treasury, native)
	nativeBefore := f.Balance(alice, native)

	ctx := f.Ctx()
	res, err := f.msg.CreatePool(ctx, &types.MsgCreatePool{
		Creator: alice.String(), DenomA: tok, AmountA: sdkmath.NewInt(4_000_000), DenomB: native, AmountB: sdkmath.NewInt(1_000_000), FeeBps: 30,
	})
	require.NoError(t, err)
	require.Equal(t, uint64(1), res.PoolId)
	require.Equal(t, sdkmath.NewInt(2_000_000-1000), res.Shares)

	p := f.pool(t, 1)
	d0, d1 := types.SortDenoms(tok, native)
	require.Equal(t, d0, p.Denom0)
	require.Equal(t, d1, p.Denom1)
	require.Equal(t, "amm/1", p.LpDenom)
	require.Equal(t, sdkmath.NewInt(2_000_000), p.TotalShares)
	require.Equal(t, types.POOL_SOURCE_USER, p.Source)
	require.Equal(t, alice.String(), p.Creator)

	fee := types.DefaultParams().PoolCreationFee.Amount
	require.Equal(t, treasuryBefore.Add(fee), f.Balance(treasury, native))
	require.Equal(t, nativeBefore.Sub(fee).SubRaw(1_000_000), f.Balance(alice, native))
	require.Equal(t, res.Shares, f.Balance(alice, "amm/1"))
	require.Equal(t, types.MinimumLiquidity, f.ModuleBalance(accounts.Burn, "amm/1"))

	md, found := f.BankKeeper.GetDenomMetaData(f.Ctx(), "amm/1")
	require.True(t, found)
	require.Equal(t, "LP1", md.Symbol)

	evs := typedEvents[*types.EventPoolCreated](t, ctx.EventManager().ABCIEvents())
	require.Len(t, evs, 1)
	require.Equal(t, &types.EventPoolCreated{
		PoolId: 1, Creator: alice.String(), Denom0: p.Denom0, Denom1: p.Denom1,
		Reserve0: p.Reserve0.String(), Reserve1: p.Reserve1.String(), FeeBps: 30,
		Shares: res.Shares.String(), Source: types.POOL_SOURCE_USER, LpDenom: "amm/1",
	}, evs[0])
	f.checkInvariants(t)

	// Same pair and tier again (in the other order) fails; another tier works.
	_, err = f.msg.CreatePool(f.Ctx(), &types.MsgCreatePool{
		Creator: alice.String(), DenomA: native, AmountA: sdkmath.NewInt(1_000_000), DenomB: tok, AmountB: sdkmath.NewInt(1_000_000), FeeBps: 30,
	})
	require.ErrorIs(t, err, types.ErrPoolExists)
	p2 := f.createPool(t, alice, coin(native, 5_000_000), coin(tok, 5_000_000), 100)
	require.Equal(t, uint64(2), p2.Id)
	f.checkInvariants(t)
}

func TestCreatePoolErrors(t *testing.T) {
	f := setup(t, 2)
	alice := f.Accounts[0].Address
	tok := f.newToken(t, alice, sdkmath.NewInt(supply))
	msg := func(mut func(*types.MsgCreatePool)) *types.MsgCreatePool {
		m := &types.MsgCreatePool{Creator: alice.String(), DenomA: tok, AmountA: sdkmath.NewInt(5_000_000), DenomB: native, AmountB: sdkmath.NewInt(5_000_000), FeeBps: 30}
		mut(m)
		return m
	}
	for name, c := range map[string]struct {
		mut  func(*types.MsgCreatePool)
		want error
	}{
		"fee tier":         {func(m *types.MsgCreatePool) { m.FeeBps = 25 }, types.ErrInvalidFeeTier},
		"same denom":       {func(m *types.MsgCreatePool) { m.DenomB = tok }, types.ErrInvalidDenom},
		"lp denom":         {func(m *types.MsgCreatePool) { m.DenomB = "amm/1" }, types.ErrInvalidDenom},
		"bad denom":        {func(m *types.MsgCreatePool) { m.DenomB = "!" }, types.ErrInvalidDenom},
		"zero amount":      {func(m *types.MsgCreatePool) { m.AmountA = sdkmath.ZeroInt() }, types.ErrInvalidAmount},
		"nil amount":       {func(m *types.MsgCreatePool) { m.AmountA = sdkmath.Int{} }, types.ErrInvalidAmount},
		"tiny liquidity":   {func(m *types.MsgCreatePool) { m.AmountA, m.AmountB = sdkmath.NewInt(1000), sdkmath.NewInt(1000) }, types.ErrInsufficientLiquidity},
		"bad creator":      {func(m *types.MsgCreatePool) { m.Creator = "x" }, types.ErrInvalidAddress},
		"no such balance":  {func(m *types.MsgCreatePool) { m.AmountA = sdkmath.NewInt(supply + 1) }, sdkerrorsInsufficientFunds},
		"unknown denom ok": {func(m *types.MsgCreatePool) { m.DenomA = "ghost" }, sdkerrorsInsufficientFunds},
	} {
		t.Run(name, func(t *testing.T) {
			_, err := f.msg.CreatePool(f.Ctx(), msg(c.mut))
			require.ErrorIs(t, err, c.want)
		})
	}
}

func TestLiquidity(t *testing.T) {
	f := setup(t, 2)
	alice, bob := f.Accounts[0].Address, f.Accounts[1].Address
	tok := f.newToken(t, alice, sdkmath.NewInt(supply))
	require.NoError(t, f.BankKeeper.SendCoins(f.Ctx(), alice, bob, sdk.NewCoins(coin(tok, 100_000_000))))
	p := f.createPool(t, alice, coin(native, 10_000_000), coin(tok, 40_000_000), 30)
	r0, r1 := p.Reserve0, p.Reserve1

	ctx := f.Ctx()
	res, err := f.msg.AddLiquidity(ctx, &types.MsgAddLiquidity{
		Sender: bob.String(), PoolId: p.Id, MaxA: r0.QuoRaw(10), MaxB: r1, MinShares: sdkmath.ZeroInt(),
	})
	require.NoError(t, err)
	require.Equal(t, p.TotalShares.QuoRaw(10), res.Shares)
	require.Equal(t, r0.QuoRaw(10), res.AmountA)
	require.Equal(t, r1.QuoRaw(10), res.AmountB)
	require.Equal(t, res.Shares, f.Balance(bob, p.LpDenom))
	added := typedEvents[*types.EventLiquidityAdded](t, ctx.EventManager().ABCIEvents())
	require.Len(t, added, 1)
	require.Equal(t, r0.Add(res.AmountA).String(), added[0].Reserve0)
	f.checkInvariants(t)

	_, err = f.msg.AddLiquidity(f.Ctx(), &types.MsgAddLiquidity{
		Sender: bob.String(), PoolId: p.Id, MaxA: r0, MaxB: r1, MinShares: p.TotalShares.MulRaw(10),
	})
	require.ErrorIs(t, err, types.ErrSlippage)
	_, err = f.msg.AddLiquidity(f.Ctx(), &types.MsgAddLiquidity{Sender: bob.String(), PoolId: 99, MaxA: r0, MaxB: r1, MinShares: sdkmath.ZeroInt()})
	require.ErrorIs(t, err, types.ErrPoolNotFound)

	tokBefore, nativeBefore := f.Balance(bob, tok), f.Balance(bob, native)
	ctx = f.Ctx()
	rm, err := f.msg.RemoveLiquidity(ctx, &types.MsgRemoveLiquidity{
		Sender: bob.String(), PoolId: p.Id, Shares: res.Shares, MinA: sdkmath.ZeroInt(), MinB: sdkmath.ZeroInt(),
	})
	require.NoError(t, err)
	require.True(t, rm.AmountA.LTE(res.AmountA) && rm.AmountB.LTE(res.AmountB), "never more than deposited")
	nativeIsDenom0 := p.Denom0 == native
	gotNative, gotTok := rm.AmountA, rm.AmountB
	if !nativeIsDenom0 {
		gotNative, gotTok = rm.AmountB, rm.AmountA
	}
	require.Equal(t, nativeBefore.Add(gotNative), f.Balance(bob, native))
	require.Equal(t, tokBefore.Add(gotTok), f.Balance(bob, tok))
	require.True(t, f.Balance(bob, p.LpDenom).IsZero())
	require.Len(t, typedEvents[*types.EventLiquidityRemoved](t, ctx.EventManager().ABCIEvents()), 1)
	f.checkInvariants(t)

	_, err = f.msg.RemoveLiquidity(f.Ctx(), &types.MsgRemoveLiquidity{
		Sender: alice.String(), PoolId: p.Id, Shares: sdkmath.NewInt(1000), MinA: r0, MinB: sdkmath.ZeroInt(),
	})
	require.ErrorIs(t, err, types.ErrSlippage)
	// The creator can withdraw everything except MINIMUM_LIQUIDITY, which nobody owns.
	all := f.Balance(alice, p.LpDenom)
	_, err = f.msg.RemoveLiquidity(f.Ctx(), &types.MsgRemoveLiquidity{Sender: alice.String(), PoolId: p.Id, Shares: all, MinA: sdkmath.ZeroInt(), MinB: sdkmath.ZeroInt()})
	require.NoError(t, err)
	left := f.pool(t, p.Id)
	require.Equal(t, types.MinimumLiquidity, left.TotalShares)
	require.True(t, left.Reserve0.IsPositive() && left.Reserve1.IsPositive())
	f.checkInvariants(t)
}

// threePools builds native/A, A/B, B/C pools and returns them.
func threePools(t *testing.T, f *fixture, owner sdk.AccAddress) (string, string, string, [3]types.Pool) {
	a := f.newToken(t, owner, sdkmath.NewInt(supply))
	b := f.newToken(t, owner, sdkmath.NewInt(supply))
	c := f.newToken(t, owner, sdkmath.NewInt(supply))
	p1 := f.createPool(t, owner, coin(native, 1_000_000_000), coin(a, 2_000_000_000), 30)
	p2 := f.createPool(t, owner, coin(a, 3_000_000_000), coin(b, 1_000_000_000), 100)
	p3 := f.createPool(t, owner, coin(b, 1_000_000_000), coin(c, 7_000_000_000), 10)
	return a, b, c, [3]types.Pool{p1, p2, p3}
}

func TestSwapExactInMultihop(t *testing.T) {
	f := setup(t, 2)
	alice, bob := f.Accounts[0].Address, f.Accounts[1].Address
	a, b, c, pools := threePools(t, f, alice)
	routes := []types.SwapRoute{{PoolId: pools[0].Id, DenomOut: a}, {PoolId: pools[1].Id, DenomOut: b}, {PoolId: pools[2].Id, DenomOut: c}}
	in := coin(native, 50_000_000)

	quote, err := f.query.QuoteExactIn(f.Ctx(), &types.QueryQuoteExactInRequest{DenomIn: native, AmountIn: in.Amount.String(), PoolIds: []uint64{1, 2, 3}})
	require.NoError(t, err)
	require.Equal(t, routes, quote.Routes)

	// Expected result from the pure math, hop by hop.
	params := types.DefaultParams()
	amount := in.Amount
	treasuryWant := sdk.NewCoins()
	for i, p := range pools {
		rIn, rOut, err := p.Reserves([]string{native, a, b}[i])
		require.NoError(t, err)
		out, proto, err := types.SwapExactIn(rIn, rOut, amount, p.FeeBps, params.ProtocolFeeShareBps)
		require.NoError(t, err)
		treasuryWant = treasuryWant.Add(sdk.NewCoin([]string{native, a, b}[i], proto))
		amount = out
	}
	require.Equal(t, amount, quote.AmountOut)

	treasury := authtypes.NewModuleAddress(accounts.Treasury)
	treasuryBefore := f.BankKeeper.GetAllBalances(f.Ctx(), treasury)
	nativeBefore := f.Balance(bob, native)
	ctx := f.Ctx()
	_, err = f.msg.SwapExactIn(ctx, &types.MsgSwapExactIn{Sender: bob.String(), Routes: routes, TokenIn: in, MinAmountOut: amount.AddRaw(1)})
	require.ErrorIs(t, err, types.ErrSlippage)
	res, err := f.msg.SwapExactIn(ctx, &types.MsgSwapExactIn{Sender: bob.String(), Routes: routes, TokenIn: in, MinAmountOut: amount})
	require.NoError(t, err)
	require.Equal(t, amount, res.AmountOut)
	require.Equal(t, quote.Hops, res.Hops)
	require.Equal(t, amount, f.Balance(bob, c))
	require.Equal(t, nativeBefore.Sub(in.Amount), f.Balance(bob, native))
	require.Equal(t, treasuryBefore.Add(treasuryWant...), f.BankKeeper.GetAllBalances(f.Ctx(), treasury))

	evs := typedEvents[*types.EventSwap](t, ctx.EventManager().ABCIEvents())
	require.Len(t, evs, 3)
	for i, ev := range evs {
		require.Equal(t, uint32(i), ev.Hop)
		require.Equal(t, uint32(3), ev.RouteLen)
		require.Equal(t, res.Hops[i].AmountIn.String(), ev.AmountIn)
		require.Equal(t, res.Hops[i].AmountOut.String(), ev.AmountOut)
		after := f.pool(t, ev.PoolId)
		require.Equal(t, after.Reserve0.String(), ev.Reserve0)
		require.Equal(t, after.Reserve1.String(), ev.Reserve1)
		require.True(t, types.KNotDecreased(pools[i].Reserve0, pools[i].Reserve1, after.Reserve0, after.Reserve1))
	}
	f.checkInvariants(t)
}

func TestSwapExactOutMultihop(t *testing.T) {
	f := setup(t, 2)
	alice, bob := f.Accounts[0].Address, f.Accounts[1].Address
	a, b, c, pools := threePools(t, f, alice)
	routes := []types.SwapRoute{{PoolId: pools[0].Id, DenomOut: a}, {PoolId: pools[1].Id, DenomOut: b}, {PoolId: pools[2].Id, DenomOut: c}}
	out := coin(c, 123_456_789)

	quote, err := f.query.QuoteExactOut(f.Ctx(), &types.QueryQuoteExactOutRequest{DenomOut: c, AmountOut: out.Amount.String(), PoolIds: []uint64{1, 2, 3}})
	require.NoError(t, err)
	require.Equal(t, native, quote.DenomIn)
	require.Equal(t, routes, quote.Routes)

	_, err = f.msg.SwapExactOut(f.Ctx(), &types.MsgSwapExactOut{Sender: bob.String(), Routes: routes, TokenOut: out, MaxAmountIn: quote.AmountIn.SubRaw(1)})
	require.ErrorIs(t, err, types.ErrSlippage)

	nativeBefore := f.Balance(bob, native)
	ctx := f.Ctx()
	res, err := f.msg.SwapExactOut(ctx, &types.MsgSwapExactOut{Sender: bob.String(), Routes: routes, TokenOut: out, MaxAmountIn: quote.AmountIn})
	require.NoError(t, err)
	require.Equal(t, quote.AmountIn, res.AmountIn)
	require.Equal(t, out.Amount, f.Balance(bob, c), "exactly token_out")
	require.Equal(t, nativeBefore.Sub(quote.AmountIn), f.Balance(bob, native))
	require.Len(t, typedEvents[*types.EventSwap](t, ctx.EventManager().ABCIEvents()), 3)
	// Each hop delivers exactly what the next one needs.
	for i := 0; i+1 < len(res.Hops); i++ {
		require.Equal(t, res.Hops[i].AmountOut, res.Hops[i+1].AmountIn)
	}
	f.checkInvariants(t)

	// Selling the same input exact-in through the new state gives less (price moved).
	_, err = f.msg.SwapExactIn(f.Ctx(), &types.MsgSwapExactIn{Sender: bob.String(), Routes: routes, TokenIn: coin(native, res.AmountIn.Int64()), MinAmountOut: out.Amount})
	require.ErrorIs(t, err, types.ErrSlippage)
}

func TestSwapRouteErrors(t *testing.T) {
	f := setup(t, 2)
	alice, bob := f.Accounts[0].Address, f.Accounts[1].Address
	a, b, c, pools := threePools(t, f, alice)
	swap := func(routes []types.SwapRoute, in sdk.Coin) error {
		_, err := f.msg.SwapExactIn(f.Ctx(), &types.MsgSwapExactIn{Sender: bob.String(), Routes: routes, TokenIn: in, MinAmountOut: sdkmath.OneInt()})
		return err
	}
	require.ErrorIs(t, swap(nil, coin(native, 1000)), types.ErrInvalidRoute)
	require.ErrorIs(t, swap([]types.SwapRoute{{PoolId: 1, DenomOut: a}}, coin(b, 1000)), types.ErrInvalidRoute, "token_in not in the first pool")
	require.ErrorIs(t, swap([]types.SwapRoute{{PoolId: 1, DenomOut: c}}, coin(native, 1000)), types.ErrInvalidRoute, "denom_out not in the pool")
	require.ErrorIs(t, swap([]types.SwapRoute{{PoolId: 1, DenomOut: a}, {PoolId: 3, DenomOut: c}}, coin(native, 1000)), types.ErrInvalidRoute, "broken chain")
	require.ErrorIs(t, swap([]types.SwapRoute{{PoolId: 1, DenomOut: a}, {PoolId: 1, DenomOut: native}}, coin(native, 1000)), types.ErrInvalidRoute, "pool twice")
	require.ErrorIs(t, swap([]types.SwapRoute{{PoolId: 42, DenomOut: a}}, coin(native, 1000)), types.ErrPoolNotFound)
	require.ErrorIs(t, swap([]types.SwapRoute{{PoolId: 1, DenomOut: a}}, coin(native, 1)), types.ErrZeroOutput)
	require.ErrorIs(t, swap([]types.SwapRoute{{PoolId: 1, DenomOut: a}}, coin(native, 0)), types.ErrInvalidAmount)

	// max_hops = 3: a fourth hop (a fourth pool c/native) is refused.
	p4 := f.createPool(t, alice, coin(c, 1_000_000_000), coin(native, 1_000_000_000), 30)
	four := []types.SwapRoute{{PoolId: pools[0].Id, DenomOut: a}, {PoolId: pools[1].Id, DenomOut: b}, {PoolId: pools[2].Id, DenomOut: c}, {PoolId: p4.Id, DenomOut: native}}
	require.ErrorIs(t, swap(four, coin(native, 1_000_000)), types.ErrInvalidRoute)
	// A cycle through distinct pools is fine (arbitrage) when it fits max_hops.
	_, err := f.msg.SwapExactIn(f.Ctx(), &types.MsgSwapExactIn{
		Sender: alice.String(), Routes: []types.SwapRoute{{PoolId: pools[2].Id, DenomOut: c}, {PoolId: p4.Id, DenomOut: native}},
		TokenIn: coin(b, 1_000_000), MinAmountOut: sdkmath.OneInt(),
	})
	require.NoError(t, err)
	f.checkInvariants(t)

	// Exact-out route that does not end in token_out.
	_, err = f.msg.SwapExactOut(f.Ctx(), &types.MsgSwapExactOut{Sender: bob.String(), Routes: []types.SwapRoute{{PoolId: 1, DenomOut: a}}, TokenOut: coin(native, 10), MaxAmountIn: sdkmath.NewInt(1e9)})
	require.ErrorIs(t, err, types.ErrInvalidRoute)
	_, err = f.msg.SwapExactOut(f.Ctx(), &types.MsgSwapExactOut{Sender: bob.String(), Routes: []types.SwapRoute{{PoolId: 1, DenomOut: a}}, TokenOut: coin(a, 2_000_000_000), MaxAmountIn: sdkmath.NewInt(1e18)})
	require.ErrorIs(t, err, types.ErrInsufficientLiquidity)
}

func TestQueries(t *testing.T) {
	f := setup(t, 1)
	alice := f.Accounts[0].Address
	a, _, _, pools := threePools(t, f, alice)
	ctx := f.Ctx()

	all, err := f.query.Pools(ctx, &types.QueryPoolsRequest{})
	require.NoError(t, err)
	require.Len(t, all.Pools, 3)
	byDenom, err := f.query.PoolsByDenom(ctx, &types.QueryPoolsByDenomRequest{Denom: a})
	require.NoError(t, err)
	require.Equal(t, []types.Pool{pools[0], pools[1]}, byDenom.Pools)
	byPair, err := f.query.PoolByPair(ctx, &types.QueryPoolByPairRequest{DenomA: a, DenomB: native, FeeBps: 30})
	require.NoError(t, err)
	require.Equal(t, pools[0], byPair.Pool)
	one, err := f.query.Pool(ctx, &types.QueryPoolRequest{PoolId: 2})
	require.NoError(t, err)
	require.Equal(t, pools[1], one.Pool)
	pr, err := f.query.Params(ctx, &types.QueryParamsRequest{})
	require.NoError(t, err)
	require.Equal(t, types.DefaultParams(), pr.Params)

	_, err = f.query.Pool(ctx, &types.QueryPoolRequest{PoolId: 9})
	require.Equal(t, codes.NotFound, status.Code(err))
	_, err = f.query.PoolByPair(ctx, &types.QueryPoolByPairRequest{DenomA: a, DenomB: native, FeeBps: 100})
	require.Equal(t, codes.NotFound, status.Code(err))
	_, err = f.query.QuoteExactIn(ctx, &types.QueryQuoteExactInRequest{DenomIn: "nope", AmountIn: "5", PoolIds: []uint64{1}})
	require.Equal(t, codes.InvalidArgument, status.Code(err))
	_, err = f.query.QuoteExactIn(ctx, &types.QueryQuoteExactInRequest{DenomIn: native, AmountIn: "1", PoolIds: []uint64{1}})
	require.Equal(t, codes.InvalidArgument, status.Code(err), "zero output")
	_, err = f.query.QuoteExactOut(ctx, &types.QueryQuoteExactOutRequest{DenomOut: a, AmountOut: "5"})
	require.Equal(t, codes.InvalidArgument, status.Code(err), "no pools")
}

func TestUpdateParams(t *testing.T) {
	f := setup(t, 1)
	p := types.DefaultParams()
	p.MaxHops = 4
	_, err := f.msg.UpdateParams(f.Ctx(), &types.MsgUpdateParams{Authority: f.Accounts[0].Address.String(), Params: p})
	require.ErrorIs(t, err, types.ErrUnauthorized)
	bad := p
	bad.GraduationFeeTier = 1
	_, err = f.msg.UpdateParams(f.Ctx(), &types.MsgUpdateParams{Authority: f.gov, Params: bad})
	require.ErrorIs(t, err, types.ErrInvalidParams)
	_, err = f.msg.UpdateParams(f.Ctx(), &types.MsgUpdateParams{Authority: f.gov, Params: p})
	require.NoError(t, err)
	got, err := f.AMMKeeper.GetParams(f.Ctx())
	require.NoError(t, err)
	require.Equal(t, uint32(4), got.MaxHops)
}

func TestGenesisRoundTrip(t *testing.T) {
	f := setup(t, 1)
	_, _, _, _ = threePools(t, f, f.Accounts[0].Address)
	gs, err := f.AMMKeeper.ExportGenesis(f.Ctx())
	require.NoError(t, err)
	require.Len(t, gs.Pools, 3)
	require.Equal(t, uint64(4), gs.NextPoolId)
	require.NoError(t, gs.Validate())

	g := setup(t, 1)
	ctx := g.Ctx()
	require.NoError(t, g.AMMKeeper.InitGenesis(ctx, *gs))
	again, err := g.AMMKeeper.ExportGenesis(ctx)
	require.NoError(t, err)
	require.Equal(t, gs, again)
	p, err := g.AMMKeeper.GetPoolByPair(ctx, gs.Pools[2].Denom1, gs.Pools[2].Denom0, gs.Pools[2].FeeBps)
	require.NoError(t, err)
	require.Equal(t, gs.Pools[2], p)
}

func TestInvariantsDetectBreakage(t *testing.T) {
	f := setup(t, 1)
	alice := f.Accounts[0].Address
	tok := f.newToken(t, alice, sdkmath.NewInt(supply))
	p := f.createPool(t, alice, coin(native, 10_000_000), coin(tok, 10_000_000), 30)
	f.checkInvariants(t)

	ctx := f.Ctx()
	broken := p
	broken.Reserve0 = broken.Reserve0.AddRaw(1)
	require.NoError(t, f.AMMKeeper.Pools.Set(ctx, p.Id, broken))
	require.ErrorContains(t, f.AMMKeeper.CheckReservesInvariant(ctx), "reserves invariant broken")
	broken = p
	broken.TotalShares = broken.TotalShares.AddRaw(1)
	require.NoError(t, f.AMMKeeper.Pools.Set(ctx, p.Id, broken))
	require.ErrorContains(t, f.AMMKeeper.CheckSharesInvariant(ctx), "shares invariant broken")
}
