package keeper_test

import (
	"strings"
	"testing"

	sdkmath "cosmossdk.io/math"
	sdk "github.com/cosmos/cosmos-sdk/types"
	sdkerrors "github.com/cosmos/cosmos-sdk/types/errors"
	"github.com/stretchr/testify/require"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"

	"github.com/slipperyjar/degen-chain/chain/accounts"
	"github.com/slipperyjar/degen-chain/chain/app/params"
	ammtypes "github.com/slipperyjar/degen-chain/chain/x/amm/types"
	"github.com/slipperyjar/degen-chain/chain/x/launchpad/types"
	tokentypes "github.com/slipperyjar/degen-chain/chain/x/token/types"
)

var defaults = types.DefaultParams()

func TestCreate(t *testing.T) {
	f := setup(t, 2)
	alice := f.Accounts[0].Address
	treasury0 := f.ModuleBalance(accounts.Treasury, params.BaseDenom)
	alice0 := f.native(alice)

	ctx := f.Ctx()
	res, err := f.msg.Create(ctx, f.createMsg(t, alice, sdkmath.ZeroInt()))
	require.NoError(t, err)
	require.True(t, types.HasTASuffix(res.Ta, params.TAVanitySuffix), "TA %s must end with the vanity suffix", res.Ta)
	require.True(t, res.DevTokensOut.IsZero())
	ta, err := tokentypes.ParseTA(res.Ta)
	require.NoError(t, err)
	require.Equal(t, tokentypes.DenomFromTA(ta), res.Denom)

	// create_fee goes to the treasury, nothing else leaves the creator.
	require.Equal(t, alice0.Sub(defaults.CreateFee.Amount), f.native(alice))
	require.Equal(t, treasury0.Add(defaults.CreateFee.Amount), f.ModuleBalance(accounts.Treasury, params.BaseDenom))

	// The curve starts at the parameters; the whole supply sits in the launchpad account.
	c := f.curve(t, ta)
	require.Equal(t, types.NewCurveState(defaults), c.State())
	require.Equal(t, defaults.ReservedToken(), c.ReservedToken)
	require.Equal(t, defaults.InitialRealToken, c.InitialRealToken)
	require.Equal(t, alice.String(), c.Creator)
	require.False(t, c.Complete)
	require.True(t, c.CreatorFeesAccrued.IsZero())
	require.Equal(t, defaults.TotalSupply, f.ModuleBalance(types.ModuleName, res.Denom))
	require.Equal(t, defaults.TotalSupply, f.BankKeeper.GetSupply(f.Ctx(), res.Denom).Amount)

	// The token has launchpad origin and no admins.
	tok, err := f.TokenKeeper.GetToken(f.Ctx(), ta)
	require.NoError(t, err)
	require.Equal(t, tokentypes.ORIGIN_LAUNCHPAD, tok.Origin)
	require.Empty(t, tok.MetadataAdmin)
	require.Empty(t, tok.MintAdmin)
	require.Equal(t, uint32(types.TokenDecimals), tok.Decimals)
	require.Equal(t, "PEPE", tok.Symbol)

	evs := typedEvents[*types.EventCurveCreated](t, ctx.EventManager().ABCIEvents())
	require.Len(t, evs, 1)
	require.Equal(t, &types.EventCurveCreated{
		Ta: res.Ta, Denom: res.Denom, Creator: alice.String(),
		VQuote: defaults.InitialVirtualQuote.String(), VToken: defaults.InitialVirtualToken.String(),
		RToken: defaults.InitialRealToken.String(), ReservedToken: defaults.ReservedToken().String(),
	}, evs[0])
	require.Empty(t, typedEvents[*types.EventCurveTrade](t, ctx.EventManager().ABCIEvents()))
	f.checkInvariants(t)
}

func TestCreateWithDevBuy(t *testing.T) {
	f := setup(t, 1)
	alice := f.Accounts[0].Address
	alice0 := f.native(alice)

	ctx := f.Ctx()
	msg := f.createMsg(t, alice, display(240))
	want, err := types.Buy(types.NewCurveState(defaults), display(240), defaults.FeeParams())
	require.NoError(t, err)
	msg.MinTokensOut = want.TokensOut
	res, err := f.msg.Create(ctx, msg)
	require.NoError(t, err)
	require.Equal(t, want.TokensOut, res.DevTokensOut)
	require.True(t, want.TokensOut.LTE(defaults.MaxDevBuyTokens()))
	require.Equal(t, want.TokensOut, f.Balance(alice, res.Denom))
	require.Equal(t, alice0.Sub(defaults.CreateFee.Amount).Sub(want.QuoteSpent), f.native(alice))

	ta, err := tokentypes.ParseTA(res.Ta)
	require.NoError(t, err)
	c := f.curve(t, ta)
	require.Equal(t, want.State, c.State())
	require.Equal(t, want.Fees.Creator, c.CreatorFeesAccrued)

	events := ctx.EventManager().ABCIEvents()
	require.Len(t, typedEvents[*types.EventCurveCreated](t, events), 1)
	trades := typedEvents[*types.EventCurveTrade](t, events)
	require.Len(t, trades, 1)
	require.Equal(t, types.TRADE_SIDE_BUY, trades[0].Side)
	require.Equal(t, alice.String(), trades[0].Trader)
	f.checkInvariants(t)
}

func TestCreateErrors(t *testing.T) {
	f := setup(t, 1)
	alice := f.Accounts[0].Address
	poor := sdk.AccAddress([]byte("poor________________"))

	// Every failing create runs in a cache context: a failed tx never commits partial writes.
	try := func(msg *types.MsgCreate) error {
		ctx, _ := f.Ctx().CacheContext()
		_, err := f.msg.Create(ctx, msg)
		return err
	}

	// A salt whose TA does not end with the suffix.
	bad := f.createMsg(t, alice, sdkmath.ZeroInt())
	for n := 0; ; n++ {
		bad.Salt[0], bad.Salt[1] = byte(n), byte(n>>8)
		var salt [tokentypes.SaltLength]byte
		copy(salt[:], bad.Salt)
		if !types.HasTASuffix(tokentypes.TAString(tokentypes.DeriveTA(alice, salt)), defaults.RequiredTaSuffix) {
			break
		}
	}
	require.ErrorIs(t, try(bad), types.ErrTaSuffix)

	short := f.createMsg(t, alice, sdkmath.ZeroInt())
	short.Salt = short.Salt[:10]
	require.ErrorIs(t, try(short), types.ErrInvalidSalt)

	neg := f.createMsg(t, alice, sdkmath.NewInt(-1))
	require.ErrorIs(t, try(neg), types.ErrInvalidAmount)

	tooBig := f.createMsg(t, alice, display(250))
	require.ErrorIs(t, try(tooBig), types.ErrDevBuyTooLarge)

	slip := f.createMsg(t, alice, display(100))
	slip.MinTokensOut = defaults.InitialRealToken
	require.ErrorIs(t, try(slip), types.ErrSlippage)

	badSymbol := f.createMsg(t, alice, sdkmath.ZeroInt())
	badSymbol.Symbol = "no spaces allowed"
	require.ErrorIs(t, try(badSymbol), tokentypes.ErrInvalidSymbol)

	noFunds := f.createMsg(t, poor, sdkmath.ZeroInt())
	noFunds.Creator = poor.String()
	require.ErrorIs(t, try(noFunds), sdkerrors.ErrInsufficientFunds)

	badAddr := f.createMsg(t, alice, sdkmath.ZeroInt())
	badAddr.Creator = "cosmos1invalid"
	require.ErrorIs(t, try(badAddr), types.ErrInvalidAddress)

	// The same salt twice is the same TA.
	dup := f.createMsg(t, alice, sdkmath.ZeroInt())
	_, err := f.msg.Create(f.Ctx(), dup)
	require.NoError(t, err)
	require.ErrorIs(t, try(dup), tokentypes.ErrTaExists)
	f.checkInvariants(t)
}

func TestBuySell(t *testing.T) {
	f := setup(t, 2)
	alice, bob := f.Accounts[0].Address, f.Accounts[1].Address
	ta := f.mustCreate(t, alice, sdkmath.ZeroInt())
	c := f.curve(t, ta)

	// Buy.
	bob0, treasury0 := f.native(bob), f.ModuleBalance(accounts.Treasury, params.BaseDenom)
	module0 := f.ModuleBalance(types.ModuleName, params.BaseDenom)
	want, err := types.Buy(c.State(), display(100), defaults.FeeParams())
	require.NoError(t, err)
	ctx := f.Ctx()
	res, err := f.msg.Buy(ctx, &types.MsgBuy{Buyer: bob.String(), Ta: c.Ta, QuoteIn: display(100), MinTokensOut: want.TokensOut})
	require.NoError(t, err)
	require.Equal(t, &types.MsgBuyResponse{TokensOut: want.TokensOut, QuoteSpent: want.QuoteSpent, Refund: sdkmath.ZeroInt()}, res)
	require.Equal(t, bob0.Sub(want.QuoteSpent), f.native(bob))
	require.Equal(t, want.TokensOut, f.Balance(bob, c.Denom))
	require.Equal(t, treasury0.Add(want.Fees.Protocol), f.ModuleBalance(accounts.Treasury, params.BaseDenom))
	require.Equal(t, module0.Add(want.QuoteNet).Add(want.Fees.Creator), f.ModuleBalance(types.ModuleName, params.BaseDenom))
	c = f.curve(t, ta)
	require.Equal(t, want.State, c.State())
	require.Equal(t, want.Fees.Creator, c.CreatorFeesAccrued)

	trades := typedEvents[*types.EventCurveTrade](t, ctx.EventManager().ABCIEvents())
	require.Len(t, trades, 1)
	require.Equal(t, &types.EventCurveTrade{
		Ta: c.Ta, Denom: c.Denom, Trader: bob.String(), Side: types.TRADE_SIDE_BUY,
		TokenAmount: want.TokensOut.String(), QuoteGross: want.QuoteSpent.String(), QuoteNet: want.QuoteNet.String(),
		FeeTotal: want.Fees.Total.String(), FeeProtocol: want.Fees.Protocol.String(), FeeCreator: want.Fees.Creator.String(),
		VQuote: c.VQuote.String(), VToken: c.VToken.String(), RQuote: c.RQuote.String(), RToken: c.RToken.String(),
		ProgressBps: c.Progress(),
	}, trades[0])
	f.checkInvariants(t)

	// Sell half.
	half := want.TokensOut.QuoRaw(2)
	bob1, treasury1 := f.native(bob), f.ModuleBalance(accounts.Treasury, params.BaseDenom)
	wantSell, err := types.Sell(c.State(), half, defaults.FeeParams())
	require.NoError(t, err)
	ctx = f.Ctx()
	sres, err := f.msg.Sell(ctx, &types.MsgSell{Seller: bob.String(), Ta: c.Ta, TokensIn: half, MinQuoteOut: wantSell.QuoteOut})
	require.NoError(t, err)
	require.Equal(t, wantSell.QuoteOut, sres.QuoteOut)
	require.Equal(t, bob1.Add(wantSell.QuoteOut), f.native(bob))
	require.Equal(t, want.TokensOut.Sub(half), f.Balance(bob, c.Denom))
	require.Equal(t, treasury1.Add(wantSell.Fees.Protocol), f.ModuleBalance(accounts.Treasury, params.BaseDenom))
	accrued := c.CreatorFeesAccrued
	c = f.curve(t, ta)
	require.Equal(t, wantSell.State, c.State())
	require.Equal(t, accrued.Add(wantSell.Fees.Creator), c.CreatorFeesAccrued)
	trades = typedEvents[*types.EventCurveTrade](t, ctx.EventManager().ABCIEvents())
	require.Len(t, trades, 1)
	require.Equal(t, types.TRADE_SIDE_SELL, trades[0].Side)
	require.Equal(t, half.String(), trades[0].TokenAmount)
	require.Equal(t, wantSell.QuoteGross.String(), trades[0].QuoteGross)
	require.Equal(t, wantSell.QuoteOut.String(), trades[0].QuoteNet)
	f.checkInvariants(t)

	// A round trip never profits.
	require.True(t, f.native(bob).LT(bob0))
}

func TestBuySellErrors(t *testing.T) {
	f := setup(t, 3)
	alice, bob, carol := f.Accounts[0].Address, f.Accounts[1].Address, f.Accounts[2].Address
	ta := f.mustCreate(t, alice, display(10))
	c := f.curve(t, ta)
	_, err := f.msg.Buy(f.Ctx(), &types.MsgBuy{Buyer: bob.String(), Ta: c.Ta, QuoteIn: display(50), MinTokensOut: sdkmath.ZeroInt()})
	require.NoError(t, err)
	c = f.curve(t, ta)

	buy := func(buyer sdk.AccAddress, ta string, in, minOut sdkmath.Int) error {
		ctx, _ := f.Ctx().CacheContext()
		_, err := f.msg.Buy(ctx, &types.MsgBuy{Buyer: buyer.String(), Ta: ta, QuoteIn: in, MinTokensOut: minOut})
		return err
	}
	sell := func(seller sdk.AccAddress, ta string, in, minOut sdkmath.Int) error {
		ctx, _ := f.Ctx().CacheContext()
		_, err := f.msg.Sell(ctx, &types.MsgSell{Seller: seller.String(), Ta: ta, TokensIn: in, MinQuoteOut: minOut})
		return err
	}
	quote, err := types.Buy(c.State(), display(5), defaults.FeeParams())
	require.NoError(t, err)
	require.ErrorIs(t, buy(bob, c.Ta, display(5), quote.TokensOut.AddRaw(1)), types.ErrSlippage)
	require.ErrorIs(t, buy(bob, c.Ta, sdkmath.ZeroInt(), sdkmath.ZeroInt()), types.ErrInvalidAmount)
	require.ErrorIs(t, buy(bob, c.Ta, sdkmath.NewInt(1), sdkmath.ZeroInt()), types.ErrZeroOutput)
	unknown := tokentypes.TAString(tokentypes.DeriveTA(carol, [tokentypes.SaltLength]byte{9}))
	require.ErrorIs(t, buy(bob, unknown, display(5), sdkmath.ZeroInt()), types.ErrCurveNotFound)
	require.ErrorIs(t, buy(bob, "not-a-ta", display(5), sdkmath.ZeroInt()), tokentypes.ErrInvalidTA)
	require.ErrorIs(t, buy(sdk.AccAddress([]byte("poor________________")), c.Ta, display(5), sdkmath.ZeroInt()), sdkerrors.ErrInsufficientFunds)

	held := f.Balance(bob, c.Denom)
	sq, err := types.Sell(c.State(), held, defaults.FeeParams())
	require.NoError(t, err)
	require.ErrorIs(t, sell(bob, c.Ta, held, sq.QuoteOut.AddRaw(1)), types.ErrSlippage)
	require.ErrorIs(t, sell(bob, c.Ta, sdkmath.ZeroInt(), sdkmath.ZeroInt()), types.ErrInvalidAmount)
	require.ErrorIs(t, sell(bob, c.Ta, sdkmath.NewInt(1), sdkmath.ZeroInt()), types.ErrZeroOutput)
	sold := defaults.InitialRealToken.Sub(c.RToken)
	require.ErrorIs(t, sell(bob, c.Ta, sold.AddRaw(1), sdkmath.ZeroInt()), types.ErrInsufficientLiquidity)
	require.ErrorIs(t, sell(carol, c.Ta, display(1), sdkmath.ZeroInt()), sdkerrors.ErrInsufficientFunds)
	f.checkInvariants(t)
}

func TestGraduation(t *testing.T) {
	f := setup(t, 3)
	alice, bob, carol := f.Accounts[0].Address, f.Accounts[1].Address, f.Accounts[2].Address
	ta := f.mustCreate(t, alice, sdkmath.ZeroInt())
	c := f.curve(t, ta)
	_, err := f.msg.Buy(f.Ctx(), &types.MsgBuy{Buyer: carol.String(), Ta: c.Ta, QuoteIn: display(1000), MinTokensOut: sdkmath.ZeroInt()})
	require.NoError(t, err)

	// Nobody can open a pool for a coin that is still on its curve (it would block graduation).
	ctx, _ := f.Ctx().CacheContext()
	_, err = f.ammMsg.CreatePool(ctx, &ammtypes.MsgCreatePool{
		Creator: carol.String(), DenomA: params.BaseDenom, AmountA: display(100),
		DenomB: c.Denom, AmountB: f.Balance(carol, c.Denom).QuoRaw(2), FeeBps: 30,
	})
	require.ErrorIs(t, err, ammtypes.ErrDenomOnCurve)

	// The last buy overshoots: it takes exactly r_token and refunds the rest.
	c = f.curve(t, ta)
	want, err := types.Buy(c.State(), display(20_000), defaults.FeeParams())
	require.NoError(t, err)
	require.True(t, want.Completes)
	require.True(t, want.Refund.IsPositive())
	bob0, treasury0 := f.native(bob), f.ModuleBalance(accounts.Treasury, params.BaseDenom)
	ctx = f.Ctx()
	res, err := f.msg.Buy(ctx, &types.MsgBuy{Buyer: bob.String(), Ta: c.Ta, QuoteIn: display(20_000), MinTokensOut: c.RToken})
	require.NoError(t, err)
	require.Equal(t, want.TokensOut, res.TokensOut)
	require.Equal(t, c.RToken, res.TokensOut)
	require.Equal(t, want.Refund, res.Refund)
	require.NotZero(t, res.GraduatedPoolId)
	require.Equal(t, bob0.Sub(want.QuoteSpent), f.native(bob))
	require.Equal(t, treasury0.Add(want.Fees.Protocol).Add(defaults.GraduationFee.Amount),
		f.ModuleBalance(accounts.Treasury, params.BaseDenom))

	// The curve is closed and holds nothing but the creator's accrued fees.
	final := f.curve(t, ta)
	require.True(t, final.Complete)
	require.Equal(t, res.GraduatedPoolId, final.GraduatedPoolId)
	require.True(t, final.RQuote.IsZero())
	require.True(t, final.RToken.IsZero())
	require.True(t, final.ReservedToken.IsZero())
	require.Equal(t, uint32(types.BpsDenominator), final.Progress())
	require.True(t, f.ModuleBalance(types.ModuleName, c.Denom).IsZero())
	require.Equal(t, final.CreatorFeesAccrued, f.ModuleBalance(types.ModuleName, params.BaseDenom))

	// The pool holds r_quote - graduation_fee and the reserved tokens; every LP share is burned.
	poolQuote := want.State.RQuote.Sub(defaults.GraduationFee.Amount)
	pool, err := f.AMMKeeper.GetPool(f.Ctx(), res.GraduatedPoolId)
	require.NoError(t, err)
	require.Equal(t, ammtypes.POOL_SOURCE_GRADUATION, pool.Source)
	require.Equal(t, uint32(ammtypes.DefaultGraduationFeeTier), pool.FeeBps)
	rQuote, rToken, err := pool.Reserves(params.BaseDenom)
	require.NoError(t, err)
	require.Equal(t, poolQuote, rQuote)
	require.Equal(t, defaults.ReservedToken(), rToken)
	shares, err := ammtypes.InitialShares(poolQuote, defaults.ReservedToken())
	require.NoError(t, err)
	require.Equal(t, shares.Add(ammtypes.MinimumLiquidity), pool.TotalShares)
	require.Equal(t, pool.TotalShares, f.ModuleBalance(accounts.Burn, pool.LpDenom))
	require.True(t, f.ModuleBalance(types.ModuleName, pool.LpDenom).IsZero())
	require.Equal(t, pool.TotalShares, f.BankKeeper.GetSupply(f.Ctx(), pool.LpDenom).Amount)

	// Events: the trade, the pool creation and the graduation, in that order.
	events := ctx.EventManager().ABCIEvents()
	trades := typedEvents[*types.EventCurveTrade](t, events)
	require.Len(t, trades, 1)
	require.Equal(t, uint32(types.BpsDenominator), trades[0].ProgressBps)
	created := typedEvents[*ammtypes.EventPoolCreated](t, events)
	require.Len(t, created, 1)
	require.Equal(t, ammtypes.POOL_SOURCE_GRADUATION, created[0].Source)
	grads := typedEvents[*types.EventGraduated](t, events)
	require.Len(t, grads, 1)
	require.Equal(t, &types.EventGraduated{
		Ta: c.Ta, Denom: c.Denom, PoolId: pool.Id,
		QuoteAmount: poolQuote.String(), TokenAmount: defaults.ReservedToken().String(),
		LpBurned: pool.TotalShares.String(), GraduationFee: defaults.GraduationFee.Amount.String(),
	}, grads[0])
	order := map[string]int{}
	for i, ev := range events {
		order[ev.Type] = i
	}
	require.Less(t, order["degen.launchpad.v1.EventCurveTrade"], order["degen.amm.v1.EventPoolCreated"])
	require.Less(t, order["degen.amm.v1.EventPoolCreated"], order["degen.launchpad.v1.EventGraduated"])
	f.checkInvariants(t)

	// The curve no longer trades.
	ctx, _ = f.Ctx().CacheContext()
	_, err = f.msg.Buy(ctx, &types.MsgBuy{Buyer: bob.String(), Ta: c.Ta, QuoteIn: display(1), MinTokensOut: sdkmath.ZeroInt()})
	require.ErrorIs(t, err, types.ErrCurveComplete)
	_, err = f.msg.Sell(ctx, &types.MsgSell{Seller: bob.String(), Ta: c.Ta, TokensIn: display(1), MinQuoteOut: sdkmath.ZeroInt()})
	require.ErrorIs(t, err, types.ErrCurveComplete)
	_, err = f.query.QuoteBuy(f.Ctx(), &types.QueryQuoteBuyRequest{Ta: c.Ta, QuoteIn: display(1).String()})
	require.Equal(t, codes.FailedPrecondition, status.Code(err))

	// The coin trades in the pool; a second pool at the graduation tier is refused, other tiers are open.
	sw, err := f.ammMsg.SwapExactIn(f.Ctx(), &ammtypes.MsgSwapExactIn{
		Sender: bob.String(), Routes: []ammtypes.SwapRoute{{PoolId: pool.Id, DenomOut: params.BaseDenom}},
		TokenIn: sdk.NewCoin(c.Denom, display(1_000_000)), MinAmountOut: sdkmath.OneInt(),
	})
	require.NoError(t, err)
	require.True(t, sw.AmountOut.IsPositive())
	ctx, _ = f.Ctx().CacheContext()
	_, err = f.ammMsg.CreatePool(ctx, &ammtypes.MsgCreatePool{
		Creator: bob.String(), DenomA: params.BaseDenom, AmountA: display(100),
		DenomB: c.Denom, AmountB: display(1_000_000), FeeBps: uint32(ammtypes.DefaultGraduationFeeTier),
	})
	require.ErrorIs(t, err, ammtypes.ErrPoolExists)
	_, err = f.ammMsg.CreatePool(f.Ctx(), &ammtypes.MsgCreatePool{
		Creator: bob.String(), DenomA: params.BaseDenom, AmountA: display(100),
		DenomB: c.Denom, AmountB: display(1_000_000), FeeBps: 100,
	})
	require.NoError(t, err)
	f.checkInvariants(t)
}

func TestExactGraduationBuy(t *testing.T) {
	f := setup(t, 2)
	alice, bob := f.Accounts[0].Address, f.Accounts[1].Address
	ta := f.mustCreate(t, alice, sdkmath.ZeroInt())
	c := f.curve(t, ta)
	// The least quote_in that completes a fresh curve: no refund.
	in := sdkmath.ZeroInt()
	need := types.FinalQuote(defaults).MulRaw(types.BpsDenominator).QuoRaw(types.BpsDenominator - int64(defaults.TradeFeeBps))
	for d := int64(-3); d <= 3; d++ {
		r, err := types.Buy(c.State(), need.AddRaw(d), defaults.FeeParams())
		if err == nil && r.Completes {
			in = need.AddRaw(d)
			break
		}
	}
	require.True(t, in.IsPositive())
	res, err := f.msg.Buy(f.Ctx(), &types.MsgBuy{Buyer: bob.String(), Ta: c.Ta, QuoteIn: in, MinTokensOut: sdkmath.ZeroInt()})
	require.NoError(t, err)
	require.True(t, res.Refund.IsZero())
	require.Equal(t, in, res.QuoteSpent)
	require.Equal(t, defaults.InitialRealToken, res.TokensOut)
	require.NotZero(t, res.GraduatedPoolId)
	f.checkInvariants(t)
}

func TestClaimCreatorFees(t *testing.T) {
	f := setup(t, 2)
	alice, bob := f.Accounts[0].Address, f.Accounts[1].Address
	ta := f.mustCreate(t, alice, sdkmath.ZeroInt())
	c := f.curve(t, ta)

	_, err := f.msg.ClaimCreatorFees(f.Ctx(), &types.MsgClaimCreatorFees{Creator: alice.String(), Ta: c.Ta})
	require.ErrorIs(t, err, types.ErrNothingToClaim)

	_, err = f.msg.Buy(f.Ctx(), &types.MsgBuy{Buyer: bob.String(), Ta: c.Ta, QuoteIn: display(20_000), MinTokensOut: sdkmath.ZeroInt()})
	require.NoError(t, err)
	c = f.curve(t, ta)
	require.True(t, c.Complete)
	accrued := c.CreatorFeesAccrued
	require.True(t, accrued.IsPositive())

	_, err = f.msg.ClaimCreatorFees(f.Ctx(), &types.MsgClaimCreatorFees{Creator: bob.String(), Ta: c.Ta})
	require.ErrorIs(t, err, types.ErrUnauthorized)

	alice0 := f.native(alice)
	ctx := f.Ctx()
	res, err := f.msg.ClaimCreatorFees(ctx, &types.MsgClaimCreatorFees{Creator: alice.String(), Ta: c.Ta})
	require.NoError(t, err)
	require.Equal(t, accrued, res.Amount)
	require.Equal(t, alice0.Add(accrued), f.native(alice))
	require.True(t, f.curve(t, ta).CreatorFeesAccrued.IsZero())
	require.True(t, f.ModuleBalance(types.ModuleName, params.BaseDenom).IsZero())
	evs := typedEvents[*types.EventCreatorFeesClaimed](t, ctx.EventManager().ABCIEvents())
	require.Equal(t, []*types.EventCreatorFeesClaimed{{Ta: c.Ta, Denom: c.Denom, Creator: alice.String(), Amount: accrued.String()}}, evs)

	_, err = f.msg.ClaimCreatorFees(f.Ctx(), &types.MsgClaimCreatorFees{Creator: alice.String(), Ta: c.Ta})
	require.ErrorIs(t, err, types.ErrNothingToClaim)
	f.checkInvariants(t)
}

func TestQueries(t *testing.T) {
	f := setup(t, 2)
	alice, bob := f.Accounts[0].Address, f.Accounts[1].Address
	taA := f.mustCreate(t, alice, sdkmath.ZeroInt())
	taB := f.mustCreate(t, alice, sdkmath.ZeroInt())
	taC := f.mustCreate(t, bob, sdkmath.ZeroInt())
	a, b := f.curve(t, taA), f.curve(t, taB)
	_, err := f.msg.Buy(f.Ctx(), &types.MsgBuy{Buyer: bob.String(), Ta: b.Ta, QuoteIn: display(20_000), MinTokensOut: sdkmath.ZeroInt()})
	require.NoError(t, err)
	b = f.curve(t, taB)

	ctx := f.Ctx()
	pr, err := f.query.Params(ctx, &types.QueryParamsRequest{})
	require.NoError(t, err)
	require.Equal(t, defaults, pr.Params)

	byTA, err := f.query.Curve(ctx, &types.QueryCurveRequest{Id: a.Ta})
	require.NoError(t, err)
	require.Equal(t, a, byTA.Curve)
	require.Zero(t, byTA.ProgressBps)
	byDenom, err := f.query.Curve(ctx, &types.QueryCurveRequest{Id: b.Denom})
	require.NoError(t, err)
	require.Equal(t, b, byDenom.Curve)
	require.Equal(t, uint32(types.BpsDenominator), byDenom.ProgressBps)
	_, err = f.query.Curve(ctx, &types.QueryCurveRequest{})
	require.Equal(t, codes.InvalidArgument, status.Code(err))
	_, err = f.query.Curve(ctx, &types.QueryCurveRequest{Id: tokentypes.TAString(tokentypes.DeriveTA(bob, [tokentypes.SaltLength]byte{7}))})
	require.Equal(t, codes.NotFound, status.Code(err))
	_, err = f.query.Curve(ctx, &types.QueryCurveRequest{Id: "garbage"})
	require.Equal(t, codes.InvalidArgument, status.Code(err))

	count := func(filter types.CurveFilter) int {
		res, err := f.query.Curves(ctx, &types.QueryCurvesRequest{Filter: filter})
		require.NoError(t, err)
		return len(res.Curves)
	}
	require.Equal(t, 3, count(types.CURVE_FILTER_ALL))
	require.Equal(t, 2, count(types.CURVE_FILTER_ACTIVE))
	require.Equal(t, 1, count(types.CURVE_FILTER_COMPLETE))
	complete, err := f.query.Curves(ctx, &types.QueryCurvesRequest{Filter: types.CURVE_FILTER_COMPLETE})
	require.NoError(t, err)
	require.Equal(t, b.Ta, complete.Curves[0].Ta)

	mine, err := f.query.CurvesByCreator(ctx, &types.QueryCurvesByCreatorRequest{Creator: alice.String()})
	require.NoError(t, err)
	require.Len(t, mine.Curves, 2)
	theirs, err := f.query.CurvesByCreator(ctx, &types.QueryCurvesByCreatorRequest{Creator: bob.String()})
	require.NoError(t, err)
	require.Len(t, theirs.Curves, 1)
	require.Equal(t, tokentypes.TAString(taC), theirs.Curves[0].Ta)

	// Quotes match what the trade then does.
	qb, err := f.query.QuoteBuy(ctx, &types.QueryQuoteBuyRequest{Ta: a.Denom, QuoteIn: display(123).String()})
	require.NoError(t, err)
	res, err := f.msg.Buy(f.Ctx(), &types.MsgBuy{Buyer: bob.String(), Ta: a.Ta, QuoteIn: display(123), MinTokensOut: qb.TokensOut})
	require.NoError(t, err)
	require.Equal(t, qb.TokensOut, res.TokensOut)
	require.Equal(t, qb.QuoteSpent, res.QuoteSpent)
	require.Equal(t, qb.After, f.curve(t, taA).State())
	require.Equal(t, f.curve(t, taA).Progress(), qb.ProgressBpsAfter)

	qs, err := f.query.QuoteSell(f.Ctx(), &types.QueryQuoteSellRequest{Ta: a.Ta, TokensIn: res.TokensOut.String()})
	require.NoError(t, err)
	sres, err := f.msg.Sell(f.Ctx(), &types.MsgSell{Seller: bob.String(), Ta: a.Ta, TokensIn: res.TokensOut, MinQuoteOut: qs.QuoteOut})
	require.NoError(t, err)
	require.Equal(t, qs.QuoteOut, sres.QuoteOut)
	require.Equal(t, qs.After, f.curve(t, taA).State())

	_, err = f.query.QuoteSell(f.Ctx(), &types.QueryQuoteSellRequest{Ta: a.Ta, TokensIn: display(1).String()})
	require.Equal(t, codes.InvalidArgument, status.Code(err))
	_, err = f.query.QuoteBuy(f.Ctx(), &types.QueryQuoteBuyRequest{Ta: a.Ta})
	require.Equal(t, codes.InvalidArgument, status.Code(err))
	_, err = f.query.QuoteBuy(f.Ctx(), &types.QueryQuoteBuyRequest{Ta: a.Ta, QuoteIn: "1.5"})
	require.Equal(t, codes.InvalidArgument, status.Code(err))
	_, err = f.query.QuoteSell(f.Ctx(), &types.QueryQuoteSellRequest{Ta: a.Ta, TokensIn: "1" + strings.Repeat("0", 80)})
	require.Equal(t, codes.InvalidArgument, status.Code(err))
}

func TestUpdateParams(t *testing.T) {
	f := setup(t, 1)
	alice := f.Accounts[0].Address
	p := defaults
	p.RequiredTaSuffix = ""
	p.CreateFee.Amount = sdkmath.ZeroInt()

	_, err := f.msg.UpdateParams(f.Ctx(), &types.MsgUpdateParams{Authority: alice.String(), Params: p})
	require.ErrorIs(t, err, types.ErrUnauthorized)
	bad := p
	bad.TradeFeeBps = types.BpsDenominator
	_, err = f.msg.UpdateParams(f.Ctx(), &types.MsgUpdateParams{Authority: f.gov, Params: bad})
	require.ErrorIs(t, err, types.ErrInvalidParams)
	bad = p
	bad.RequiredTaSuffix = "bio" // 'b', 'i' and 'o' are not bech32 characters
	_, err = f.msg.UpdateParams(f.Ctx(), &types.MsgUpdateParams{Authority: f.gov, Params: bad})
	require.ErrorIs(t, err, types.ErrInvalidParams)

	_, err = f.msg.UpdateParams(f.Ctx(), &types.MsgUpdateParams{Authority: f.gov, Params: p})
	require.NoError(t, err)
	got, err := f.LaunchpadKeeper.GetParams(f.Ctx())
	require.NoError(t, err)
	require.Equal(t, p, got)

	// Without a suffix any salt works and creation is free.
	alice0 := f.native(alice)
	salt := [tokentypes.SaltLength]byte{1, 2, 3}
	_, err = f.msg.Create(f.Ctx(), &types.MsgCreate{
		Creator: alice.String(), Salt: salt[:], Symbol: "FREE", Name: "Free launch",
		DevBuyQuote: sdkmath.ZeroInt(), MinTokensOut: sdkmath.ZeroInt(),
	})
	require.NoError(t, err)
	require.Equal(t, alice0, f.native(alice))
	f.checkInvariants(t)
}

func TestGenesisRoundTrip(t *testing.T) {
	f := setup(t, 2)
	alice, bob := f.Accounts[0].Address, f.Accounts[1].Address
	f.mustCreate(t, alice, display(100))
	taB := f.mustCreate(t, bob, sdkmath.ZeroInt())
	_, err := f.msg.Buy(f.Ctx(), &types.MsgBuy{Buyer: alice.String(), Ta: tokentypes.TAString(taB), QuoteIn: display(20_000), MinTokensOut: sdkmath.ZeroInt()})
	require.NoError(t, err)

	gs, err := f.LaunchpadKeeper.ExportGenesis(f.Ctx())
	require.NoError(t, err)
	require.Len(t, gs.Curves, 2)
	require.NoError(t, gs.Validate())

	g := setup(t, 1)
	ctx := g.Ctx()
	require.NoError(t, g.LaunchpadKeeper.InitGenesis(ctx, *gs))
	again, err := g.LaunchpadKeeper.ExportGenesis(ctx)
	require.NoError(t, err)
	require.Equal(t, gs, again)

	// Indexes are rebuilt.
	q := g.query
	res, err := q.Curves(ctx, &types.QueryCurvesRequest{Filter: types.CURVE_FILTER_COMPLETE})
	require.NoError(t, err)
	require.Len(t, res.Curves, 1)
	byCreator, err := q.CurvesByCreator(ctx, &types.QueryCurvesByCreatorRequest{Creator: alice.String()})
	require.NoError(t, err)
	require.Len(t, byCreator.Curves, 1)

	// Duplicate curves are rejected.
	dup := *gs
	dup.Curves = append(dup.Curves, gs.Curves[0])
	require.Error(t, dup.Validate())
}

func TestInvariantsDetectBreakage(t *testing.T) {
	f := setup(t, 1)
	ta := f.mustCreate(t, f.Accounts[0].Address, display(100))
	f.checkInvariants(t)
	c := f.curve(t, ta)

	ctx := f.Ctx()
	broken := c
	broken.RToken = broken.RToken.AddRaw(1)
	broken.VToken = broken.VToken.AddRaw(1)
	require.NoError(t, f.LaunchpadKeeper.Curves.Set(ctx, ta, broken))
	require.Error(t, f.LaunchpadKeeper.CheckTokenBalanceInvariant(ctx))

	broken = c
	broken.CreatorFeesAccrued = broken.CreatorFeesAccrued.AddRaw(1)
	require.NoError(t, f.LaunchpadKeeper.Curves.Set(ctx, ta, broken))
	require.Error(t, f.LaunchpadKeeper.CheckQuoteBalanceInvariant(ctx))

	broken = c
	broken.Complete = true
	require.NoError(t, f.LaunchpadKeeper.Curves.Set(ctx, ta, broken))
	require.Error(t, f.LaunchpadKeeper.CheckCurvesInvariant(ctx))
}
