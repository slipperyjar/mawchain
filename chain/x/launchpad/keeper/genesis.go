package keeper

import (
	"context"

	"github.com/slipperyjar/degen-chain/chain/x/launchpad/types"
	tokentypes "github.com/slipperyjar/degen-chain/chain/x/token/types"
)

// InitGenesis stores params and curves and rebuilds the indexes.
func (k Keeper) InitGenesis(ctx context.Context, gs types.GenesisState) error {
	if err := k.Params.Set(ctx, gs.Params); err != nil {
		return err
	}
	for _, c := range gs.Curves {
		ta, err := tokentypes.ParseTA(c.Ta)
		if err != nil {
			return err
		}
		creator, err := k.addressCodec.StringToBytes(c.Creator)
		if err != nil {
			return types.ErrInvalidAddress.Wrapf("creator of %s: %v", c.Ta, err)
		}
		if err := k.addCurve(ctx, ta, creator, c); err != nil {
			return err
		}
	}
	return nil
}

// ExportGenesis returns params and all curves in TA order.
func (k Keeper) ExportGenesis(ctx context.Context) (*types.GenesisState, error) {
	p, err := k.Params.Get(ctx)
	if err != nil {
		return nil, err
	}
	gs := &types.GenesisState{Params: p, Curves: []types.Curve{}}
	err = k.Curves.Walk(ctx, nil, func(_ []byte, c types.Curve) (bool, error) {
		gs.Curves = append(gs.Curves, c)
		return false, nil
	})
	return gs, err
}
