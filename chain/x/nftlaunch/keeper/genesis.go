package keeper

import (
	"context"

	"cosmossdk.io/collections"
	"cosmossdk.io/x/nft"

	"github.com/slipperyjar/degen-chain/chain/x/nftlaunch/types"
)

// InitGenesis stores params, collections and per-wallet counters. x/nft runs its genesis first;
// a collection whose class is missing there (hand-written genesis) gets its class created.
func (k Keeper) InitGenesis(ctx context.Context, gs types.GenesisState) error {
	if err := k.Params.Set(ctx, gs.Params); err != nil {
		return err
	}
	for _, c := range gs.Collections {
		creator, err := k.addressCodec.StringToBytes(c.Creator)
		if err != nil {
			return types.ErrInvalidAddress.Wrapf("creator of %s: %v", c.Address, err)
		}
		if !k.nftKeeper.HasClass(ctx, c.Address) {
			if err := k.nftKeeper.SaveClass(ctx, nft.Class{
				Id: c.Address, Name: c.Name, Symbol: c.Symbol, Description: c.Description, Uri: c.ImageUri,
			}); err != nil {
				return err
			}
		}
		if err := k.Collections.Set(ctx, c.Address, c); err != nil {
			return err
		}
		if err := k.CollectionsByCreator.Set(ctx, collections.Join(creator, c.Address)); err != nil {
			return err
		}
	}
	for _, e := range gs.MintedBy {
		minter, err := k.addressCodec.StringToBytes(e.Minter)
		if err != nil {
			return types.ErrInvalidAddress.Wrapf("minted_by minter: %v", err)
		}
		if err := k.MintedBy.Set(ctx, collections.Join3(e.Collection, e.PhaseIndex, minter), e.Count); err != nil {
			return err
		}
	}
	return nil
}

// ExportGenesis returns params, collections in address order and the per-wallet counters.
func (k Keeper) ExportGenesis(ctx context.Context) (*types.GenesisState, error) {
	p, err := k.Params.Get(ctx)
	if err != nil {
		return nil, err
	}
	gs := &types.GenesisState{Params: p, Collections: []types.Collection{}, MintedBy: []types.MintedByEntry{}}
	if err := k.Collections.Walk(ctx, nil, func(_ string, c types.Collection) (bool, error) {
		gs.Collections = append(gs.Collections, c)
		return false, nil
	}); err != nil {
		return nil, err
	}
	err = k.MintedBy.Walk(ctx, nil, func(key collections.Triple[string, uint32, []byte], n uint32) (bool, error) {
		minter, err := k.addressCodec.BytesToString(key.K3())
		if err != nil {
			return true, err
		}
		gs.MintedBy = append(gs.MintedBy, types.MintedByEntry{
			Collection: key.K1(), PhaseIndex: key.K2(), Minter: minter, Count: n,
		})
		return false, nil
	})
	return gs, err
}
