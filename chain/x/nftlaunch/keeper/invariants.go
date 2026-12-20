package keeper

import (
	"context"
	"fmt"

	sdkmath "cosmossdk.io/math"
	authtypes "github.com/cosmos/cosmos-sdk/x/auth/types"

	"github.com/slipperyjar/degen-chain/chain/app/params"
	"github.com/slipperyjar/degen-chain/chain/invariants"
	"github.com/slipperyjar/degen-chain/chain/x/nftlaunch/types"
)

// Invariants lists the x/nftlaunch invariants.
func (k Keeper) Invariants() []invariants.Invariant {
	return []invariants.Invariant{
		{Module: types.ModuleName, Name: "proceeds", Check: k.CheckProceedsInvariant},
		{Module: types.ModuleName, Name: "supply", Check: k.CheckSupplyInvariant},
	}
}

// CheckProceedsInvariant verifies that the nftlaunch module account holds exactly the sum of
// all collection proceeds in the native denom.
func (k Keeper) CheckProceedsInvariant(ctx context.Context) error {
	total := sdkmath.ZeroInt()
	if err := k.Collections.Walk(ctx, nil, func(_ string, c types.Collection) (bool, error) {
		total = total.Add(c.Proceeds)
		return false, nil
	}); err != nil {
		return err
	}
	held := k.bankKeeper.GetBalance(ctx, authtypes.NewModuleAddress(types.ModuleName), params.BaseDenom).Amount
	if !held.Equal(total) {
		return fmt.Errorf("x/nftlaunch proceeds invariant broken: module holds %s, proceeds sum to %s", held, total)
	}
	return nil
}

// CheckSupplyInvariant verifies minted ≤ max_supply, the x/nft supply of every collection
// equals minted (NFTs are never burned) and the per-phase counters add up.
func (k Keeper) CheckSupplyInvariant(ctx context.Context) error {
	var broken []string
	err := k.Collections.Walk(ctx, nil, func(addr string, c types.Collection) (bool, error) {
		if c.Minted > c.MaxSupply {
			broken = append(broken, fmt.Sprintf("%s: minted %d > max_supply %d", addr, c.Minted, c.MaxSupply))
		}
		if s := k.nftKeeper.GetTotalSupply(ctx, addr); s != uint64(c.Minted) {
			broken = append(broken, fmt.Sprintf("%s: x/nft supply %d, minted %d", addr, s, c.Minted))
		}
		if len(c.PhaseMinted) != len(c.Phases) {
			broken = append(broken, fmt.Sprintf("%s: %d phase counters for %d phases", addr, len(c.PhaseMinted), len(c.Phases)))
		}
		var sum uint64
		for _, n := range c.PhaseMinted {
			sum += uint64(n)
		}
		if sum > uint64(c.Minted) {
			broken = append(broken, fmt.Sprintf("%s: phase mints %d > minted %d", addr, sum, c.Minted))
		}
		return false, nil
	})
	if err != nil {
		return err
	}
	if len(broken) > 0 {
		return fmt.Errorf("x/nftlaunch supply invariant broken: %v", broken)
	}
	return nil
}
