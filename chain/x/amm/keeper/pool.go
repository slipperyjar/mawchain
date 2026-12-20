package keeper

import (
	"context"

	sdkmath "cosmossdk.io/math"
	sdk "github.com/cosmos/cosmos-sdk/types"

	"github.com/slipperyjar/degen-chain/chain/accounts"
	"github.com/slipperyjar/degen-chain/chain/x/amm/types"
	tokentypes "github.com/slipperyjar/degen-chain/chain/x/token/types"
)

// funder is who pays the reserves of a new pool and receives its LP shares: a user account or,
// for keeper calls (graduation), a module account.
type funder struct {
	addr   sdk.AccAddress
	module string
}

// CreatePoolFrom implements types.AMMKeeper.
func (k Keeper) CreatePoolFrom(ctx context.Context, creatorModule string, coinA, coinB sdk.Coin, feeBps uint32, source types.PoolSource) (uint64, sdkmath.Int, error) {
	addr := k.authKeeper.GetModuleAddress(creatorModule)
	if addr == nil {
		return 0, sdkmath.Int{}, types.ErrInvalidAddress.Wrapf("unknown module account %q", creatorModule)
	}
	p, shares, err := k.createPool(ctx, funder{addr: addr, module: creatorModule}, coinA, coinB, feeBps, source)
	if err != nil {
		return 0, sdkmath.Int{}, err
	}
	return p.Id, shares, nil
}

// createPool validates and opens a pool, moves the reserves in, mints isqrt(a*b) LP shares:
// MINIMUM_LIQUIDITY to the burn account, the rest to the funder.
func (k Keeper) createPool(ctx context.Context, f funder, coinA, coinB sdk.Coin, feeBps uint32, source types.PoolSource) (types.Pool, sdkmath.Int, error) {
	params, err := k.Params.Get(ctx)
	if err != nil {
		return types.Pool{}, sdkmath.Int{}, err
	}
	if !params.IsAllowedFeeTier(feeBps) {
		return types.Pool{}, sdkmath.Int{}, types.ErrInvalidFeeTier.Wrapf("%d bps, allowed %v", feeBps, params.AllowedFeeTiers)
	}
	if coinA.Denom == coinB.Denom {
		return types.Pool{}, sdkmath.Int{}, types.ErrInvalidDenom.Wrapf("both sides are %s", coinA.Denom)
	}
	for _, c := range []sdk.Coin{coinA, coinB} {
		if err := types.ValidatePoolDenom(c.Denom); err != nil {
			return types.Pool{}, sdkmath.Int{}, err
		}
		if c.Amount.IsNil() || !c.Amount.IsPositive() {
			return types.Pool{}, sdkmath.Int{}, types.ErrInvalidAmount.Wrapf("%s amount must be positive", c.Denom)
		}
		if source == types.POOL_SOURCE_USER {
			if err := k.checkNotOnCurve(ctx, c.Denom); err != nil {
				return types.Pool{}, sdkmath.Int{}, err
			}
		}
	}
	c0, c1 := coinA, coinB
	if c1.Denom < c0.Denom {
		c0, c1 = c1, c0
	}
	if _, err := k.GetPoolByPair(ctx, c0.Denom, c1.Denom, feeBps); err == nil {
		return types.Pool{}, sdkmath.Int{}, types.ErrPoolExists.Wrapf("%s / %s at %d bps", c0.Denom, c1.Denom, feeBps)
	} else if !types.ErrPoolNotFound.Is(err) {
		return types.Pool{}, sdkmath.Int{}, err
	}
	shares, err := types.InitialShares(c0.Amount, c1.Amount)
	if err != nil {
		return types.Pool{}, sdkmath.Int{}, err
	}
	total := shares.Add(types.MinimumLiquidity)

	reserves := sdk.NewCoins(c0, c1)
	if f.module != "" {
		err = k.bankKeeper.SendCoinsFromModuleToModule(ctx, f.module, types.ModuleName, reserves)
	} else {
		err = k.bankKeeper.SendCoinsFromAccountToModule(ctx, f.addr, types.ModuleName, reserves)
	}
	if err != nil {
		return types.Pool{}, sdkmath.Int{}, err
	}

	id, err := k.NextPoolID.Next(ctx)
	if err != nil {
		return types.Pool{}, sdkmath.Int{}, err
	}
	creator, err := k.addressCodec.BytesToString(f.addr)
	if err != nil {
		return types.Pool{}, sdkmath.Int{}, err
	}
	sdkCtx := sdk.UnwrapSDKContext(ctx)
	pool := types.Pool{
		Id:            id,
		Denom0:        c0.Denom,
		Denom1:        c1.Denom,
		Reserve0:      c0.Amount,
		Reserve1:      c1.Amount,
		FeeBps:        feeBps,
		LpDenom:       types.LPDenom(id),
		TotalShares:   total,
		Creator:       creator,
		Source:        source,
		CreatedHeight: sdkCtx.BlockHeight(),
	}
	if err := k.addPool(ctx, pool); err != nil {
		return types.Pool{}, sdkmath.Int{}, err
	}

	if err := k.bankKeeper.MintCoins(ctx, types.ModuleName, sdk.NewCoins(sdk.NewCoin(pool.LpDenom, total))); err != nil {
		return types.Pool{}, sdkmath.Int{}, err
	}
	locked := sdk.NewCoins(sdk.NewCoin(pool.LpDenom, types.MinimumLiquidity))
	if err := k.bankKeeper.SendCoinsFromModuleToModule(ctx, types.ModuleName, accounts.Burn, locked); err != nil {
		return types.Pool{}, sdkmath.Int{}, err
	}
	if err := k.payShares(ctx, f, pool.LpDenom, shares); err != nil {
		return types.Pool{}, sdkmath.Int{}, err
	}

	err = sdkCtx.EventManager().EmitTypedEvent(&types.EventPoolCreated{
		PoolId: id, Creator: creator, Denom0: pool.Denom0, Denom1: pool.Denom1,
		Reserve0: pool.Reserve0.String(), Reserve1: pool.Reserve1.String(), FeeBps: feeBps,
		Shares: shares.String(), Source: source, LpDenom: pool.LpDenom,
	})
	return pool, shares, err
}

func (k Keeper) payShares(ctx context.Context, f funder, lpDenom string, shares sdkmath.Int) error {
	coins := sdk.NewCoins(sdk.NewCoin(lpDenom, shares))
	if f.module != "" {
		return k.bankKeeper.SendCoinsFromModuleToModule(ctx, types.ModuleName, f.module, coins)
	}
	return k.bankKeeper.SendCoinsFromModuleToAccount(ctx, types.ModuleName, f.addr, coins)
}

// checkNotOnCurve refuses user pools with a launchpad token whose curve has not graduated yet.
// Otherwise anyone could open the (native, token, graduation tier) pool first, and the graduation
// that must create exactly this pool would fail forever (01 §8: graduation is atomic).
func (k Keeper) checkNotOnCurve(ctx context.Context, denom string) error {
	token, err := k.tokenKeeper.GetTokenByDenom(ctx, denom)
	if err != nil {
		if tokentypes.ErrTokenNotFound.Is(err) {
			return nil
		}
		return err
	}
	if token.Origin != tokentypes.ORIGIN_LAUNCHPAD {
		return nil
	}
	graduated, err := k.HasGraduationPool(ctx, denom)
	if err != nil {
		return err
	}
	if !graduated {
		return types.ErrDenomOnCurve.Wrapf("%s trades on its launchpad curve until it graduates", denom)
	}
	return nil
}

// AddLiquidity deposits at most (max0, max1) into a pool and mints shares to sender.
func (k Keeper) AddLiquidity(ctx context.Context, sender sdk.AccAddress, poolID uint64, max0, max1, minShares sdkmath.Int) (shares, amount0, amount1 sdkmath.Int, err error) {
	pool, err := k.GetPool(ctx, poolID)
	if err != nil {
		return shares, amount0, amount1, err
	}
	shares, amount0, amount1, err = types.AddLiquidityShares(pool.Reserve0, pool.Reserve1, pool.TotalShares, max0, max1)
	if err != nil {
		return shares, amount0, amount1, err
	}
	if !minShares.IsNil() && shares.LT(minShares) {
		return shares, amount0, amount1, types.ErrSlippage.Wrapf("shares %s < min_shares %s", shares, minShares)
	}
	deposit := sdk.NewCoins(sdk.NewCoin(pool.Denom0, amount0), sdk.NewCoin(pool.Denom1, amount1))
	if err := k.bankKeeper.SendCoinsFromAccountToModule(ctx, sender, types.ModuleName, deposit); err != nil {
		return shares, amount0, amount1, err
	}
	if err := k.bankKeeper.MintCoins(ctx, types.ModuleName, sdk.NewCoins(sdk.NewCoin(pool.LpDenom, shares))); err != nil {
		return shares, amount0, amount1, err
	}
	if err := k.payShares(ctx, funder{addr: sender}, pool.LpDenom, shares); err != nil {
		return shares, amount0, amount1, err
	}
	pool.Reserve0 = pool.Reserve0.Add(amount0)
	pool.Reserve1 = pool.Reserve1.Add(amount1)
	pool.TotalShares = pool.TotalShares.Add(shares)
	if err := k.setPool(ctx, pool); err != nil {
		return shares, amount0, amount1, err
	}
	senderStr, err := k.addressCodec.BytesToString(sender)
	if err != nil {
		return shares, amount0, amount1, err
	}
	err = sdk.UnwrapSDKContext(ctx).EventManager().EmitTypedEvent(&types.EventLiquidityAdded{
		PoolId: poolID, Sender: senderStr, Amount0: amount0.String(), Amount1: amount1.String(),
		Shares: shares.String(), Reserve0: pool.Reserve0.String(), Reserve1: pool.Reserve1.String(),
	})
	return shares, amount0, amount1, err
}

// RemoveLiquidity burns shares of sender and pays both denoms pro rata (rounded down).
func (k Keeper) RemoveLiquidity(ctx context.Context, sender sdk.AccAddress, poolID uint64, shares, min0, min1 sdkmath.Int) (amount0, amount1 sdkmath.Int, err error) {
	pool, err := k.GetPool(ctx, poolID)
	if err != nil {
		return amount0, amount1, err
	}
	amount0, amount1, err = types.RemoveLiquidityAmounts(pool.Reserve0, pool.Reserve1, pool.TotalShares, shares)
	if err != nil {
		return amount0, amount1, err
	}
	if (!min0.IsNil() && amount0.LT(min0)) || (!min1.IsNil() && amount1.LT(min1)) {
		return amount0, amount1, types.ErrSlippage.Wrapf("got %s and %s, want at least %s and %s", amount0, amount1, min0, min1)
	}
	lp := sdk.NewCoins(sdk.NewCoin(pool.LpDenom, shares))
	if err := k.bankKeeper.SendCoinsFromAccountToModule(ctx, sender, types.ModuleName, lp); err != nil {
		return amount0, amount1, err
	}
	if err := k.bankKeeper.BurnCoins(ctx, types.ModuleName, lp); err != nil {
		return amount0, amount1, err
	}
	out := sdk.NewCoins(sdk.NewCoin(pool.Denom0, amount0), sdk.NewCoin(pool.Denom1, amount1))
	if err := k.bankKeeper.SendCoinsFromModuleToAccount(ctx, types.ModuleName, sender, out); err != nil {
		return amount0, amount1, err
	}
	pool.Reserve0 = pool.Reserve0.Sub(amount0)
	pool.Reserve1 = pool.Reserve1.Sub(amount1)
	pool.TotalShares = pool.TotalShares.Sub(shares)
	if err := k.setPool(ctx, pool); err != nil {
		return amount0, amount1, err
	}
	senderStr, err := k.addressCodec.BytesToString(sender)
	if err != nil {
		return amount0, amount1, err
	}
	err = sdk.UnwrapSDKContext(ctx).EventManager().EmitTypedEvent(&types.EventLiquidityRemoved{
		PoolId: poolID, Sender: senderStr, Amount0: amount0.String(), Amount1: amount1.String(),
		Shares: shares.String(), Reserve0: pool.Reserve0.String(), Reserve1: pool.Reserve1.String(),
	})
	return amount0, amount1, err
}
