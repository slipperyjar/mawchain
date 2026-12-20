package keeper

import (
	"context"

	"github.com/slipperyjar/degen-chain/chain/x/token/types"
)

// InitGenesis stores params and tokens, rebuilds the indexes and the x/bank metadata.
func (k Keeper) InitGenesis(ctx context.Context, gs types.GenesisState) error {
	if err := k.Params.Set(ctx, gs.Params); err != nil {
		return err
	}
	for _, t := range gs.Tokens {
		ta, err := types.ParseTA(t.Ta)
		if err != nil {
			return err
		}
		creator, err := k.addressCodec.StringToBytes(t.Creator)
		if err != nil {
			return types.ErrInvalidAddress.Wrapf("creator of %s: %v", t.Ta, err)
		}
		if err := k.ensureFree(ctx, ta, t.Denom); err != nil {
			return err
		}
		if err := k.addToken(ctx, ta, creator, t); err != nil {
			return err
		}
	}
	return nil
}

// ExportGenesis returns params and all tokens in TA order.
func (k Keeper) ExportGenesis(ctx context.Context) (*types.GenesisState, error) {
	p, err := k.Params.Get(ctx)
	if err != nil {
		return nil, err
	}
	gs := &types.GenesisState{Params: p, Tokens: []types.Token{}}
	err = k.Tokens.Walk(ctx, nil, func(_ []byte, t types.Token) (bool, error) {
		gs.Tokens = append(gs.Tokens, t)
		return false, nil
	})
	return gs, err
}
