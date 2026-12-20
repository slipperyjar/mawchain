package keeper

import (
	"context"

	sdkmath "cosmossdk.io/math"
	sdk "github.com/cosmos/cosmos-sdk/types"

	"github.com/slipperyjar/degen-chain/chain/accounts"
	"github.com/slipperyjar/degen-chain/chain/app/params"
	ammtypes "github.com/slipperyjar/degen-chain/chain/x/amm/types"
	"github.com/slipperyjar/degen-chain/chain/x/launchpad/types"
	tokentypes "github.com/slipperyjar/degen-chain/chain/x/token/types"
)

// CreateRequest is the input of Keeper.Create (MsgCreate without the transport details).
type CreateRequest struct {
	Creator      sdk.AccAddress
	Salt         [tokentypes.SaltLength]byte
	Symbol       string
	Name         string
	Metadata     tokentypes.Metadata
	DevBuyQuote  sdkmath.Int
	MinTokensOut sdkmath.Int
}

// Create launches a token on a new curve: suffix check, create_fee, token with the whole supply
// in the launchpad account, curve, optional dev buy (which may not exceed max_dev_buy_bps).
func (k Keeper) Create(ctx context.Context, req CreateRequest) (types.Curve, types.BuyResult, error) {
	p, err := k.Params.Get(ctx)
	if err != nil {
		return types.Curve{}, types.BuyResult{}, err
	}
	ta := tokentypes.DeriveTA(req.Creator, req.Salt)
	taStr := tokentypes.TAString(ta)
	if !types.HasTASuffix(taStr, p.RequiredTaSuffix) {
		return types.Curve{}, types.BuyResult{}, types.ErrTaSuffix.Wrapf("%s does not end with %q", taStr, p.RequiredTaSuffix)
	}
	if p.CreateFee.IsPositive() {
		if err := k.bankKeeper.SendCoinsFromAccountToModule(ctx, req.Creator, accounts.Treasury, sdk.NewCoins(p.CreateFee)); err != nil {
			return types.Curve{}, types.BuyResult{}, err
		}
	}
	token, err := k.tokenKeeper.CreateTokenFor(ctx, tokentypes.CreateTokenRequest{
		Creator:         req.Creator,
		Salt:            req.Salt,
		Symbol:          req.Symbol,
		Name:            req.Name,
		Decimals:        types.TokenDecimals,
		Metadata:        req.Metadata,
		Origin:          tokentypes.ORIGIN_LAUNCHPAD,
		InitialSupply:   p.TotalSupply,
		RecipientModule: types.ModuleName,
		// No metadata admin and no mint admin: what buyers see at launch never changes.
	})
	if err != nil {
		return types.Curve{}, types.BuyResult{}, err
	}

	sdkCtx := sdk.UnwrapSDKContext(ctx)
	state := types.NewCurveState(p)
	curve := types.Curve{
		Ta:                 token.Ta,
		Denom:              token.Denom,
		Creator:            token.Creator,
		ReservedToken:      p.ReservedToken(),
		CreatorFeesAccrued: sdkmath.ZeroInt(),
		CreatedHeight:      sdkCtx.BlockHeight(),
		InitialRealToken:   p.InitialRealToken,
	}
	curve.SetState(state)
	if err := k.addCurve(ctx, ta, req.Creator, curve); err != nil {
		return types.Curve{}, types.BuyResult{}, err
	}
	if err := sdkCtx.EventManager().EmitTypedEvent(&types.EventCurveCreated{
		Ta: curve.Ta, Denom: curve.Denom, Creator: curve.Creator,
		VQuote: curve.VQuote.String(), VToken: curve.VToken.String(),
		RToken: curve.RToken.String(), ReservedToken: curve.ReservedToken.String(),
	}); err != nil {
		return types.Curve{}, types.BuyResult{}, err
	}

	if req.DevBuyQuote.IsNil() || req.DevBuyQuote.IsZero() {
		return curve, types.BuyResult{TokensOut: sdkmath.ZeroInt()}, nil
	}
	res, err := k.Buy(ctx, req.Creator, ta, req.DevBuyQuote, req.MinTokensOut)
	if err != nil {
		return types.Curve{}, types.BuyResult{}, err
	}
	if res.TokensOut.GT(p.MaxDevBuyTokens()) {
		return types.Curve{}, types.BuyResult{}, types.ErrDevBuyTooLarge.Wrapf("%s tokens > %s (%d bps of the curve)",
			res.TokensOut, p.MaxDevBuyTokens(), p.MaxDevBuyBps)
	}
	curve, err = k.GetCurve(ctx, ta)
	return curve, res, err
}

// Buy spends at most quoteIn of buyer on the curve of ta and graduates it when the last token
// is sold. The buyer pays only QuoteSpent; the refund never leaves the account.
func (k Keeper) Buy(ctx context.Context, buyer sdk.AccAddress, ta []byte, quoteIn, minTokensOut sdkmath.Int) (types.BuyResult, error) {
	curve, err := k.GetCurve(ctx, ta)
	if err != nil {
		return types.BuyResult{}, err
	}
	if curve.Complete {
		return types.BuyResult{}, types.ErrCurveComplete.Wrapf("%s graduated into pool %d", curve.Ta, curve.GraduatedPoolId)
	}
	p, err := k.Params.Get(ctx)
	if err != nil {
		return types.BuyResult{}, err
	}
	res, err := types.Buy(curve.State(), quoteIn, p.FeeParams())
	if err != nil {
		return types.BuyResult{}, err
	}
	if !minTokensOut.IsNil() && res.TokensOut.LT(minTokensOut) {
		return types.BuyResult{}, types.ErrSlippage.Wrapf("tokens out %s < min_tokens_out %s", res.TokensOut, minTokensOut)
	}

	// The curve keeps the net quote and the creator's fee share; the treasury gets the rest.
	toCurve := res.QuoteNet.Add(res.Fees.Creator)
	if err := k.bankKeeper.SendCoinsFromAccountToModule(ctx, buyer, types.ModuleName, quoteCoins(toCurve)); err != nil {
		return types.BuyResult{}, err
	}
	if res.Fees.Protocol.IsPositive() {
		if err := k.bankKeeper.SendCoinsFromAccountToModule(ctx, buyer, accounts.Treasury, quoteCoins(res.Fees.Protocol)); err != nil {
			return types.BuyResult{}, err
		}
	}
	tokens := sdk.NewCoins(sdk.NewCoin(curve.Denom, res.TokensOut))
	if err := k.bankKeeper.SendCoinsFromModuleToAccount(ctx, types.ModuleName, buyer, tokens); err != nil {
		return types.BuyResult{}, err
	}

	curve.SetState(res.State)
	curve.CreatorFeesAccrued = curve.CreatorFeesAccrued.Add(res.Fees.Creator)
	if err := k.setCurve(ctx, ta, false, curve); err != nil {
		return types.BuyResult{}, err
	}
	if err := k.emitTrade(ctx, curve, buyer, types.TRADE_SIDE_BUY, res.TokensOut, res.QuoteSpent, res.QuoteNet, res.Fees); err != nil {
		return types.BuyResult{}, err
	}
	if res.Completes {
		if err := k.graduate(ctx, ta, curve, p); err != nil {
			return types.BuyResult{}, err
		}
	}
	return res, nil
}

// Sell sells tokensIn of seller back to the curve of ta.
func (k Keeper) Sell(ctx context.Context, seller sdk.AccAddress, ta []byte, tokensIn, minQuoteOut sdkmath.Int) (types.SellResult, error) {
	curve, err := k.GetCurve(ctx, ta)
	if err != nil {
		return types.SellResult{}, err
	}
	if curve.Complete {
		return types.SellResult{}, types.ErrCurveComplete.Wrapf("%s graduated into pool %d", curve.Ta, curve.GraduatedPoolId)
	}
	if !tokensIn.IsNil() && curve.RToken.Add(tokensIn).GT(curve.InitialRealToken) {
		return types.SellResult{}, types.ErrInsufficientLiquidity.Wrapf("only %s tokens were sold by the curve",
			curve.InitialRealToken.Sub(curve.RToken))
	}
	p, err := k.Params.Get(ctx)
	if err != nil {
		return types.SellResult{}, err
	}
	res, err := types.Sell(curve.State(), tokensIn, p.FeeParams())
	if err != nil {
		return types.SellResult{}, err
	}
	if !minQuoteOut.IsNil() && res.QuoteOut.LT(minQuoteOut) {
		return types.SellResult{}, types.ErrSlippage.Wrapf("quote out %s < min_quote_out %s", res.QuoteOut, minQuoteOut)
	}

	tokens := sdk.NewCoins(sdk.NewCoin(curve.Denom, tokensIn))
	if err := k.bankKeeper.SendCoinsFromAccountToModule(ctx, seller, types.ModuleName, tokens); err != nil {
		return types.SellResult{}, err
	}
	if err := k.bankKeeper.SendCoinsFromModuleToAccount(ctx, types.ModuleName, seller, quoteCoins(res.QuoteOut)); err != nil {
		return types.SellResult{}, err
	}
	if res.Fees.Protocol.IsPositive() {
		if err := k.bankKeeper.SendCoinsFromModuleToModule(ctx, types.ModuleName, accounts.Treasury, quoteCoins(res.Fees.Protocol)); err != nil {
			return types.SellResult{}, err
		}
	}

	curve.SetState(res.State)
	curve.CreatorFeesAccrued = curve.CreatorFeesAccrued.Add(res.Fees.Creator)
	if err := k.setCurve(ctx, ta, false, curve); err != nil {
		return types.SellResult{}, err
	}
	err = k.emitTrade(ctx, curve, seller, types.TRADE_SIDE_SELL, tokensIn, res.QuoteGross, res.QuoteOut, res.Fees)
	return res, err
}

// graduate moves a complete curve into x/amm in the same tx (01 §8): graduation_fee → treasury,
// pool (r_quote - fee, reserved_token) at graduation_fee_tier, all LP → burn account.
func (k Keeper) graduate(ctx context.Context, ta []byte, curve types.Curve, p types.Params) error {
	ammParams, err := k.ammKeeper.GetParams(ctx)
	if err != nil {
		return err
	}
	fee := p.GraduationFee.Amount
	if !curve.RQuote.GT(fee) {
		return types.ErrInsufficientLiquidity.Wrapf("r_quote %s does not cover graduation_fee %s", curve.RQuote, fee)
	}
	if fee.IsPositive() {
		if err := k.bankKeeper.SendCoinsFromModuleToModule(ctx, types.ModuleName, accounts.Treasury, quoteCoins(fee)); err != nil {
			return err
		}
	}
	quoteAmount, tokenAmount := curve.RQuote.Sub(fee), curve.ReservedToken
	poolID, shares, err := k.ammKeeper.CreatePoolFrom(ctx, types.ModuleName,
		sdk.NewCoin(params.BaseDenom, quoteAmount), sdk.NewCoin(curve.Denom, tokenAmount),
		ammParams.GraduationFeeTier, ammtypes.POOL_SOURCE_GRADUATION)
	if err != nil {
		return err
	}
	lp := sdk.NewCoins(sdk.NewCoin(ammtypes.LPDenom(poolID), shares))
	if err := k.bankKeeper.SendCoinsFromModuleToModule(ctx, types.ModuleName, accounts.Burn, lp); err != nil {
		return err
	}

	curve.Complete = true
	curve.GraduatedPoolId = poolID
	curve.RQuote = sdkmath.ZeroInt()
	curve.ReservedToken = sdkmath.ZeroInt()
	if err := k.setCurve(ctx, ta, false, curve); err != nil {
		return err
	}
	return sdk.UnwrapSDKContext(ctx).EventManager().EmitTypedEvent(&types.EventGraduated{
		Ta: curve.Ta, Denom: curve.Denom, PoolId: poolID,
		QuoteAmount: quoteAmount.String(), TokenAmount: tokenAmount.String(),
		LpBurned: shares.Add(ammtypes.MinimumLiquidity).String(), GraduationFee: fee.String(),
	})
}

// ClaimCreatorFees pays the accrued creator fees of ta to its creator.
func (k Keeper) ClaimCreatorFees(ctx context.Context, creator string, ta []byte) (sdkmath.Int, error) {
	curve, err := k.GetCurve(ctx, ta)
	if err != nil {
		return sdkmath.Int{}, err
	}
	if curve.Creator != creator {
		return sdkmath.Int{}, types.ErrUnauthorized.Wrapf("%s is not the creator of %s", creator, curve.Ta)
	}
	amount := curve.CreatorFeesAccrued
	if !amount.IsPositive() {
		return sdkmath.Int{}, types.ErrNothingToClaim.Wrapf("%s", curve.Ta)
	}
	addr, err := k.addressCodec.StringToBytes(creator)
	if err != nil {
		return sdkmath.Int{}, types.ErrInvalidAddress.Wrapf("creator: %v", err)
	}
	if err := k.bankKeeper.SendCoinsFromModuleToAccount(ctx, types.ModuleName, addr, quoteCoins(amount)); err != nil {
		return sdkmath.Int{}, err
	}
	curve.CreatorFeesAccrued = sdkmath.ZeroInt()
	if err := k.setCurve(ctx, ta, curve.Complete, curve); err != nil {
		return sdkmath.Int{}, err
	}
	err = sdk.UnwrapSDKContext(ctx).EventManager().EmitTypedEvent(&types.EventCreatorFeesClaimed{
		Ta: curve.Ta, Denom: curve.Denom, Creator: creator, Amount: amount.String(),
	})
	return amount, err
}

func (k Keeper) emitTrade(ctx context.Context, c types.Curve, trader sdk.AccAddress, side types.TradeSide,
	tokens, gross, net sdkmath.Int, fees types.Fees,
) error {
	traderStr, err := k.addressCodec.BytesToString(trader)
	if err != nil {
		return err
	}
	return sdk.UnwrapSDKContext(ctx).EventManager().EmitTypedEvent(&types.EventCurveTrade{
		Ta: c.Ta, Denom: c.Denom, Trader: traderStr, Side: side,
		TokenAmount: tokens.String(), QuoteGross: gross.String(), QuoteNet: net.String(),
		FeeTotal: fees.Total.String(), FeeProtocol: fees.Protocol.String(), FeeCreator: fees.Creator.String(),
		VQuote: c.VQuote.String(), VToken: c.VToken.String(), RQuote: c.RQuote.String(), RToken: c.RToken.String(),
		ProgressBps: types.ProgressBps(c.InitialRealToken, c.RToken),
	})
}

// quoteCoins returns amount of the native coin (the quote of every curve).
func quoteCoins(amount sdkmath.Int) sdk.Coins {
	return sdk.NewCoins(sdk.NewCoin(params.BaseDenom, amount))
}
