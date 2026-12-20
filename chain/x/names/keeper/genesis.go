package keeper

import (
	"context"

	"cosmossdk.io/collections"

	"github.com/slipperyjar/degen-chain/chain/x/names/types"
)

// InitGenesis stores params and names and rebuilds the owner index and the primary entries.
func (k Keeper) InitGenesis(ctx context.Context, gs types.GenesisState) error {
	if err := k.Params.Set(ctx, gs.Params); err != nil {
		return err
	}
	for _, r := range gs.Names {
		owner, err := k.addressCodec.StringToBytes(r.Owner)
		if err != nil {
			return types.ErrInvalidAddress.Wrapf("owner of %s: %v", r.Name, err)
		}
		if err := k.Names.Set(ctx, r.Name, r); err != nil {
			return err
		}
		if err := k.NamesByOwner.Set(ctx, collections.Join(owner, r.Name)); err != nil {
			return err
		}
		if r.PrimaryFor != "" {
			if err := k.Primary.Set(ctx, owner, r.Name); err != nil {
				return err
			}
		}
	}
	return nil
}

// ExportGenesis returns params and all names in name order.
func (k Keeper) ExportGenesis(ctx context.Context) (*types.GenesisState, error) {
	p, err := k.Params.Get(ctx)
	if err != nil {
		return nil, err
	}
	gs := &types.GenesisState{Params: p, Names: []types.NameRecord{}}
	err = k.Names.Walk(ctx, nil, func(_ string, r types.NameRecord) (bool, error) {
		gs.Names = append(gs.Names, r)
		return false, nil
	})
	return gs, err
}
