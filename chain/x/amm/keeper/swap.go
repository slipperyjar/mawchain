package keeper

import (
	"context"

	sdkmath "cosmossdk.io/math"
	sdk "github.com/cosmos/cosmos-sdk/types"

	"github.com/slipperyjar/degen-chain/chain/accounts"
	"github.com/slipperyjar/degen-chain/chain/x/amm/types"
)

// SwapPlan is the computed effect of a route: one hop per pool and the pools after the trade.
// Pools of a route are distinct, so every hop is computed from the current reserves.
type SwapPlan struct {
	Hops     []types.SwapHop
	Pools    []types.Pool // after the hop
	AmountIn sdkmath.Int  // input of the whole route
	Out      sdkmath.Int  // output of the whole route
}

// resolvedHop is a route hop with its pool and both denoms.
type resolvedHop struct {
	pool     types.Pool
	denomIn  string
	denomOut string
}

// resolveRoute loads the pools of a route and checks it: 1..max_hops hops, distinct pools, every
// pool trades its denom_out, and each hop's output is the next hop's input.
func (k Keeper) resolveRoute(ctx context.Context, routes []types.SwapRoute, params types.Params) ([]resolvedHop, error) {
	if len(routes) == 0 {
		return nil, types.ErrInvalidRoute.Wrap("empty route")
	}
	if len(routes) > int(params.MaxHops) {
		return nil, types.ErrInvalidRoute.Wrapf("%d hops, max_hops is %d", len(routes), params.MaxHops)
	}
	seen := make(map[uint64]bool, len(routes))
	hops := make([]resolvedHop, len(routes))
	for i, r := range routes {
		if seen[r.PoolId] {
			return nil, types.ErrInvalidRoute.Wrapf("pool %d appears twice", r.PoolId)
		}
		seen[r.PoolId] = true
		pool, err := k.GetPool(ctx, r.PoolId)
		if err != nil {
			return nil, err
		}
		in, err := pool.Other(r.DenomOut)
		if err != nil {
			return nil, err
		}
		if i > 0 && hops[i-1].denomOut != in {
			return nil, types.ErrInvalidRoute.Wrapf("hop %d pays %s but hop %d needs %s", i-1, hops[i-1].denomOut, i, in)
		}
		hops[i] = resolvedHop{pool: pool, denomIn: in, denomOut: r.DenomOut}
	}
	return hops, nil
}

// PlanExactIn computes a MsgSwapExactIn without touching state.
func (k Keeper) PlanExactIn(ctx context.Context, routes []types.SwapRoute, tokenIn sdk.Coin) (SwapPlan, error) {
	params, err := k.Params.Get(ctx)
	if err != nil {
		return SwapPlan{}, err
	}
	if tokenIn.Amount.IsNil() || !tokenIn.Amount.IsPositive() {
		return SwapPlan{}, types.ErrInvalidAmount.Wrap("token_in must be positive")
	}
	hops, err := k.resolveRoute(ctx, routes, params)
	if err != nil {
		return SwapPlan{}, err
	}
	if hops[0].denomIn != tokenIn.Denom {
		return SwapPlan{}, types.ErrInvalidRoute.Wrapf("route starts with %s, token_in is %s", hops[0].denomIn, tokenIn.Denom)
	}
	plan := SwapPlan{AmountIn: tokenIn.Amount}
	amount := tokenIn.Amount
	for _, h := range hops {
		rIn, rOut, err := h.pool.Reserves(h.denomIn)
		if err != nil {
			return SwapPlan{}, err
		}
		out, protoFee, err := types.SwapExactIn(rIn, rOut, amount, h.pool.FeeBps, params.ProtocolFeeShareBps)
		if err != nil {
			return SwapPlan{}, err
		}
		plan.addHop(h, amount, out, protoFee)
		amount = out
	}
	plan.Out = amount
	return plan, nil
}

// PlanExactOut computes a MsgSwapExactOut without touching state: the hops are computed from the
// last one backwards, each buying exactly what the next one needs.
func (k Keeper) PlanExactOut(ctx context.Context, routes []types.SwapRoute, tokenOut sdk.Coin) (SwapPlan, error) {
	params, err := k.Params.Get(ctx)
	if err != nil {
		return SwapPlan{}, err
	}
	if tokenOut.Amount.IsNil() || !tokenOut.Amount.IsPositive() {
		return SwapPlan{}, types.ErrInvalidAmount.Wrap("token_out must be positive")
	}
	hops, err := k.resolveRoute(ctx, routes, params)
	if err != nil {
		return SwapPlan{}, err
	}
	if last := hops[len(hops)-1]; last.denomOut != tokenOut.Denom {
		return SwapPlan{}, types.ErrInvalidRoute.Wrapf("route ends with %s, token_out is %s", last.denomOut, tokenOut.Denom)
	}
	ins := make([]sdkmath.Int, len(hops))
	fees := make([]sdkmath.Int, len(hops))
	need := tokenOut.Amount
	for i := len(hops) - 1; i >= 0; i-- {
		h := hops[i]
		rIn, rOut, err := h.pool.Reserves(h.denomIn)
		if err != nil {
			return SwapPlan{}, err
		}
		in, protoFee, err := types.SwapExactOut(rIn, rOut, need, h.pool.FeeBps, params.ProtocolFeeShareBps)
		if err != nil {
			return SwapPlan{}, err
		}
		ins[i], fees[i] = in, protoFee
		need = in
	}
	plan := SwapPlan{AmountIn: ins[0], Out: tokenOut.Amount}
	for i, h := range hops {
		out := tokenOut.Amount
		if i+1 < len(hops) {
			out = ins[i+1]
		}
		plan.addHop(h, ins[i], out, fees[i])
	}
	return plan, nil
}

func (p *SwapPlan) addHop(h resolvedHop, in, out, protoFee sdkmath.Int) {
	pool := h.pool
	pool.ApplySwap(h.denomIn, in.Sub(protoFee), out)
	p.Pools = append(p.Pools, pool)
	p.Hops = append(p.Hops, types.SwapHop{
		PoolId:      pool.Id,
		DenomIn:     h.denomIn,
		AmountIn:    in,
		DenomOut:    h.denomOut,
		AmountOut:   out,
		FeeAmount:   types.SwapFee(in, pool.FeeBps),
		ProtocolFee: protoFee,
	})
}

// executePlan moves the coins of a computed swap and stores the pools: the sender pays the route
// input into the module, protocol fees go from the module to the treasury, the module pays the
// route output. One EventSwap per hop.
func (k Keeper) executePlan(ctx context.Context, sender sdk.AccAddress, plan SwapPlan) error {
	first, last := plan.Hops[0], plan.Hops[len(plan.Hops)-1]
	in := sdk.NewCoins(sdk.NewCoin(first.DenomIn, plan.AmountIn))
	if err := k.bankKeeper.SendCoinsFromAccountToModule(ctx, sender, types.ModuleName, in); err != nil {
		return err
	}
	protocolFees := sdk.NewCoins()
	for _, h := range plan.Hops {
		if h.ProtocolFee.IsPositive() {
			protocolFees = protocolFees.Add(sdk.NewCoin(h.DenomIn, h.ProtocolFee))
		}
	}
	if !protocolFees.IsZero() {
		if err := k.bankKeeper.SendCoinsFromModuleToModule(ctx, types.ModuleName, accounts.Treasury, protocolFees); err != nil {
			return err
		}
	}
	out := sdk.NewCoins(sdk.NewCoin(last.DenomOut, plan.Out))
	if err := k.bankKeeper.SendCoinsFromModuleToAccount(ctx, types.ModuleName, sender, out); err != nil {
		return err
	}

	senderStr, err := k.addressCodec.BytesToString(sender)
	if err != nil {
		return err
	}
	em := sdk.UnwrapSDKContext(ctx).EventManager()
	for i, h := range plan.Hops {
		before, err := k.GetPool(ctx, h.PoolId)
		if err != nil {
			return err
		}
		after := plan.Pools[i]
		if !types.KNotDecreased(before.Reserve0, before.Reserve1, after.Reserve0, after.Reserve1) {
			return types.ErrInvariant.Wrapf("pool %d: k decreased", h.PoolId)
		}
		if err := k.setPool(ctx, after); err != nil {
			return err
		}
		if err := em.EmitTypedEvent(&types.EventSwap{
			PoolId: h.PoolId, Sender: senderStr,
			DenomIn: h.DenomIn, AmountIn: h.AmountIn.String(),
			DenomOut: h.DenomOut, AmountOut: h.AmountOut.String(),
			FeeAmount: h.FeeAmount.String(), ProtocolFee: h.ProtocolFee.String(),
			Reserve0: after.Reserve0.String(), Reserve1: after.Reserve1.String(),
			Hop: uint32(i), RouteLen: uint32(len(plan.Hops)), //nolint:gosec // i < len ≤ max_hops ≤ 8
		}); err != nil {
			return err
		}
	}
	return nil
}

// SwapExactIn sells tokenIn along routes and pays at least minOut of the last denom.
func (k Keeper) SwapExactIn(ctx context.Context, sender sdk.AccAddress, routes []types.SwapRoute, tokenIn sdk.Coin, minOut sdkmath.Int) (SwapPlan, error) {
	plan, err := k.PlanExactIn(ctx, routes, tokenIn)
	if err != nil {
		return SwapPlan{}, err
	}
	if !minOut.IsNil() && plan.Out.LT(minOut) {
		return SwapPlan{}, types.ErrSlippage.Wrapf("amount out %s < min_amount_out %s", plan.Out, minOut)
	}
	return plan, k.executePlan(ctx, sender, plan)
}

// SwapExactOut buys exactly tokenOut along routes for at most maxIn of the first denom.
func (k Keeper) SwapExactOut(ctx context.Context, sender sdk.AccAddress, routes []types.SwapRoute, tokenOut sdk.Coin, maxIn sdkmath.Int) (SwapPlan, error) {
	plan, err := k.PlanExactOut(ctx, routes, tokenOut)
	if err != nil {
		return SwapPlan{}, err
	}
	if maxIn.IsNil() || plan.AmountIn.GT(maxIn) {
		return SwapPlan{}, types.ErrSlippage.Wrapf("amount in %s > max_amount_in %s", plan.AmountIn, maxIn)
	}
	return plan, k.executePlan(ctx, sender, plan)
}

// RoutesFromPoolIDs turns (start denom, pool ids) into routes. forward walks from denomIn at the
// first pool; otherwise denom is the output of the last pool and the walk goes backwards.
func (k Keeper) RoutesFromPoolIDs(ctx context.Context, denom string, poolIDs []uint64, forward bool) ([]types.SwapRoute, string, error) {
	if len(poolIDs) == 0 {
		return nil, "", types.ErrInvalidRoute.Wrap("no pool ids")
	}
	routes := make([]types.SwapRoute, len(poolIDs))
	cur := denom
	if forward {
		for i, id := range poolIDs {
			pool, err := k.GetPool(ctx, id)
			if err != nil {
				return nil, "", err
			}
			next, err := pool.Other(cur)
			if err != nil {
				return nil, "", err
			}
			routes[i] = types.SwapRoute{PoolId: id, DenomOut: next}
			cur = next
		}
		return routes, cur, nil
	}
	for i := len(poolIDs) - 1; i >= 0; i-- {
		pool, err := k.GetPool(ctx, poolIDs[i])
		if err != nil {
			return nil, "", err
		}
		prev, err := pool.Other(cur)
		if err != nil {
			return nil, "", err
		}
		routes[i] = types.SwapRoute{PoolId: poolIDs[i], DenomOut: cur}
		cur = prev
	}
	return routes, cur, nil
}
