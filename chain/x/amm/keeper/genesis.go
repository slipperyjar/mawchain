package keeper

import (
	"context"

	"github.com/slipperyjar/degen-chain/chain/x/amm/types"
)

// InitGenesis stores params, pools with their indexes and LP metadata, and the id sequence.
func (k Keeper) InitGenesis(ctx context.Context, gs types.GenesisState) error {
	if err := k.Params.Set(ctx, gs.Params); err != nil {
		return err
	}
	for _, p := range gs.Pools {
		if err := k.addPool(ctx, p); err != nil {
			return err
		}
	}
	return k.NextPoolID.Set(ctx, gs.NextPoolId)
}

// ExportGenesis returns params, all pools by id and the next pool id.
func (k Keeper) ExportGenesis(ctx context.Context) (*types.GenesisState, error) {
	p, err := k.Params.Get(ctx)
	if err != nil {
		return nil, err
	}
	next, err := k.NextPoolID.Peek(ctx)
	if err != nil {
		return nil, err
	}
	gs := &types.GenesisState{Params: p, Pools: []types.Pool{}, NextPoolId: next}
	err = k.Pools.Walk(ctx, nil, func(_ uint64, pool types.Pool) (bool, error) {
		gs.Pools = append(gs.Pools, pool)
		return false, nil
	})
	return gs, err
}
