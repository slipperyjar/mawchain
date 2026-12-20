package keeper

import (
	"context"
	"fmt"
	"strings"

	sdkmath "cosmossdk.io/math"
	sdk "github.com/cosmos/cosmos-sdk/types"

	"github.com/slipperyjar/degen-chain/chain/app/params"
	"github.com/slipperyjar/degen-chain/chain/x/launchpad/types"
)

// Invariant names (route "launchpad/<name>").
const (
	InvariantTokenBalance = "token-balance"
	InvariantQuoteBalance = "quote-balance"
	InvariantCurves       = "curves"
)

// RegisterInvariants registers the x/launchpad invariants (01 §8, P02 §3).
func RegisterInvariants(ir sdk.InvariantRegistry, k Keeper) { //nolint:staticcheck // x/crisis is deprecated, the registry still works
	ir.RegisterRoute(types.ModuleName, InvariantTokenBalance, asInvariant(InvariantTokenBalance, k.CheckTokenBalanceInvariant))
	ir.RegisterRoute(types.ModuleName, InvariantQuoteBalance, asInvariant(InvariantQuoteBalance, k.CheckQuoteBalanceInvariant))
	ir.RegisterRoute(types.ModuleName, InvariantCurves, asInvariant(InvariantCurves, k.CheckCurvesInvariant))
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

// CheckInvariants runs every x/launchpad invariant.
func (k Keeper) CheckInvariants(ctx context.Context) error {
	for _, check := range []func(context.Context) error{k.CheckCurvesInvariant, k.CheckTokenBalanceInvariant, k.CheckQuoteBalanceInvariant} {
		if err := check(ctx); err != nil {
			return err
		}
	}
	return nil
}

// CheckTokenBalanceInvariant: for every curve the module holds exactly r_token + reserved_token of
// its token (both are 0 after graduation).
func (k Keeper) CheckTokenBalanceInvariant(ctx context.Context) error {
	module := k.authKeeper.GetModuleAddress(types.ModuleName)
	var broken []string
	err := k.Curves.Walk(ctx, nil, func(_ []byte, c types.Curve) (bool, error) {
		want := c.RToken.Add(c.ReservedToken)
		got := k.bankKeeper.GetBalance(ctx, module, c.Denom).Amount
		if !got.Equal(want) {
			broken = append(broken, fmt.Sprintf("%s: module holds %s, r_token + reserved_token = %s", c.Denom, got, want))
		}
		return false, nil
	})
	if err != nil {
		return err
	}
	if len(broken) > 0 {
		return fmt.Errorf("x/launchpad token balance invariant broken: %s", strings.Join(broken, "; "))
	}
	return nil
}

// CheckQuoteBalanceInvariant: Σ r_quote + Σ creator_fees_accrued equals the module's native balance.
func (k Keeper) CheckQuoteBalanceInvariant(ctx context.Context) error {
	sum := sdkmath.ZeroInt()
	err := k.Curves.Walk(ctx, nil, func(_ []byte, c types.Curve) (bool, error) {
		sum = sum.Add(c.RQuote).Add(c.CreatorFeesAccrued)
		return false, nil
	})
	if err != nil {
		return err
	}
	got := k.bankKeeper.GetBalance(ctx, k.authKeeper.GetModuleAddress(types.ModuleName), params.BaseDenom).Amount
	if !got.Equal(sum) {
		return fmt.Errorf("x/launchpad quote balance invariant broken: module holds %s, curves account for %s", got, sum)
	}
	return nil
}

// CheckCurvesInvariant: every curve is well-formed and listed under its current status.
func (k Keeper) CheckCurvesInvariant(ctx context.Context) error {
	var broken []string
	err := k.Curves.Walk(ctx, nil, func(ta []byte, c types.Curve) (bool, error) {
		if err := c.Validate(); err != nil {
			broken = append(broken, err.Error())
			return false, nil
		}
		ok, err := k.CurvesByStatus.Has(ctx, joinStatus(c.Complete, ta))
		if err != nil {
			return true, err
		}
		stale, err := k.CurvesByStatus.Has(ctx, joinStatus(!c.Complete, ta))
		if err != nil {
			return true, err
		}
		if !ok || stale {
			broken = append(broken, fmt.Sprintf("%s: status index out of sync", c.Ta))
		}
		return false, nil
	})
	if err != nil {
		return err
	}
	if len(broken) > 0 {
		return fmt.Errorf("x/launchpad curves invariant broken: %s", strings.Join(broken, "; "))
	}
	return nil
}
