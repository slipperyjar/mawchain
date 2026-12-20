package keeper

import (
	"context"
	"fmt"
	"strings"

	sdk "github.com/cosmos/cosmos-sdk/types"

	"github.com/slipperyjar/degen-chain/chain/x/amm/types"
)

// Invariant names (route "amm/<name>").
const (
	InvariantReserves = "reserves"
	InvariantShares   = "shares"
	InvariantPools    = "pools"
)

// RegisterInvariants registers the x/amm invariants (01 §7). The third one of the spec, "k does
// not decrease on swaps", is checked on every hop in executePlan and by property tests.
func RegisterInvariants(ir sdk.InvariantRegistry, k Keeper) { //nolint:staticcheck // x/crisis is deprecated, the registry still works
	ir.RegisterRoute(types.ModuleName, InvariantReserves, asInvariant(InvariantReserves, k.CheckReservesInvariant))
	ir.RegisterRoute(types.ModuleName, InvariantShares, asInvariant(InvariantShares, k.CheckSharesInvariant))
	ir.RegisterRoute(types.ModuleName, InvariantPools, asInvariant(InvariantPools, k.CheckPoolsInvariant))
}

//nolint:staticcheck // x/crisis is deprecated; the registry types still work and stay until it is removed
func asInvariant(name string, check func(context.Context) error) sdk.Invariant {
	return func(ctx sdk.Context) (string, bool) {
		if err := check(ctx); err != nil {
			return sdk.FormatInvariant(types.ModuleName, name, err.Error()), true
		}
		return sdk.FormatInvariant(types.ModuleName, name, "ok"), false
	}
}

// CheckInvariants runs every x/amm invariant.
func (k Keeper) CheckInvariants(ctx context.Context) error {
	for _, check := range []func(context.Context) error{k.CheckPoolsInvariant, k.CheckReservesInvariant, k.CheckSharesInvariant} {
		if err := check(ctx); err != nil {
			return err
		}
	}
	return nil
}

// CheckReservesInvariant: per denom, the reserves of all pools equal the amm module balance,
// and the module holds nothing else.
func (k Keeper) CheckReservesInvariant(ctx context.Context) error {
	reserves := sdk.NewCoins()
	err := k.Pools.Walk(ctx, nil, func(_ uint64, p types.Pool) (bool, error) {
		reserves = reserves.Add(sdk.NewCoin(p.Denom0, p.Reserve0), sdk.NewCoin(p.Denom1, p.Reserve1))
		return false, nil
	})
	if err != nil {
		return err
	}
	balance := k.bankKeeper.GetAllBalances(ctx, k.authKeeper.GetModuleAddress(types.ModuleName))
	if !reserves.Equal(balance) {
		return fmt.Errorf("x/amm reserves invariant broken: pools hold %s, module balance is %s", reserves, balance)
	}
	return nil
}

// CheckSharesInvariant: total_shares of every pool equals the x/bank supply of its LP denom.
func (k Keeper) CheckSharesInvariant(ctx context.Context) error {
	var broken []string
	err := k.Pools.Walk(ctx, nil, func(_ uint64, p types.Pool) (bool, error) {
		supply := k.bankKeeper.GetSupply(ctx, p.LpDenom).Amount
		if !supply.Equal(p.TotalShares) {
			broken = append(broken, fmt.Sprintf("pool %d: total_shares %s, supply %s", p.Id, p.TotalShares, supply))
		}
		return false, nil
	})
	if err != nil {
		return err
	}
	if len(broken) > 0 {
		return fmt.Errorf("x/amm shares invariant broken: %s", strings.Join(broken, "; "))
	}
	return nil
}

// CheckPoolsInvariant: every pool is well-formed (positive reserves, sorted denoms, shares at
// least MINIMUM_LIQUIDITY) and reachable through both indexes.
func (k Keeper) CheckPoolsInvariant(ctx context.Context) error {
	var broken []string
	err := k.Pools.Walk(ctx, nil, func(id uint64, p types.Pool) (bool, error) {
		if err := p.Validate(); err != nil {
			broken = append(broken, err.Error())
			return false, nil
		}
		byPair, err := k.GetPoolByPair(ctx, p.Denom0, p.Denom1, p.FeeBps)
		if err != nil || byPair.Id != id {
			broken = append(broken, fmt.Sprintf("pool %d: pair index mismatch", id))
		}
		for _, d := range []string{p.Denom0, p.Denom1} {
			pools, err := k.PoolsByDenomList(ctx, d)
			if err != nil {
				return true, err
			}
			found := false
			for _, q := range pools {
				found = found || q.Id == id
			}
			if !found {
				broken = append(broken, fmt.Sprintf("pool %d: missing in denom index of %s", id, d))
			}
		}
		return false, nil
	})
	if err != nil {
		return err
	}
	if len(broken) > 0 {
		return fmt.Errorf("x/amm pools invariant broken: %s", strings.Join(broken, "; "))
	}
	return nil
}
