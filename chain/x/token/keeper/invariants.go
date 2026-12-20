package keeper

import (
	"context"
	"fmt"

	"github.com/slipperyjar/degen-chain/chain/x/token/types"
)

// CheckSupplyInvariant verifies that the stored total_supply of every token minted by x/token
// equals its x/bank supply. External (IBC) denoms are skipped: their supply is not tracked here.
func (k Keeper) CheckSupplyInvariant(ctx context.Context) error {
	var broken []string
	err := k.Tokens.Walk(ctx, nil, func(_ []byte, t types.Token) (bool, error) {
		if t.Origin == types.ORIGIN_IBC {
			return false, nil
		}
		bank := k.bankKeeper.GetSupply(ctx, t.Denom).Amount
		if !bank.Equal(t.TotalSupply) {
			broken = append(broken, fmt.Sprintf("%s: registry %s, bank %s", t.Denom, t.TotalSupply, bank))
		}
		return false, nil
	})
	if err != nil {
		return err
	}
	if len(broken) > 0 {
		return fmt.Errorf("x/token supply invariant broken: %v", broken)
	}
	return nil
}
