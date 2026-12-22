package keeper

import (
	"context"
	"errors"

	"cosmossdk.io/collections"

	"github.com/slipperyjar/degen-chain/chain/x/bridge/types"
	tokentypes "github.com/slipperyjar/degen-chain/chain/x/token/types"
)

// InitGenesis stores the state. Assets in the params get their wrapped token created in x/token
// unless the x/token genesis already holds it (export → import), so a network can start with a
// configured bridge (localnet E2E stand, devnet).
func (k Keeper) InitGenesis(ctx context.Context, gs types.GenesisState) error {
	p, err := k.registerAssets(ctx, types.DefaultParams(), gs.Params)
	if err != nil {
		return err
	}
	if err := k.Params.Set(ctx, p); err != nil {
		return err
	}
	if err := k.NextOutboundID.Set(ctx, gs.NextOutboundId); err != nil {
		return err
	}
	for _, in := range gs.Inbounds {
		if err := k.Inbounds.Set(ctx, inboundKey(in.Chain, in.OriginTxId, in.EventIndex), in); err != nil {
			return err
		}
	}
	for _, o := range gs.Outbounds {
		if err := k.setOutbound(ctx, o, types.OUTBOUND_STATUS_UNSPECIFIED); err != nil {
			return err
		}
	}
	for _, q := range gs.Queue {
		in, err := k.GetInbound(ctx, q.Chain, q.OriginTxId, q.EventIndex)
		if err != nil {
			return err
		}
		if err := k.enqueue(ctx, in.Ta, q); err != nil {
			return err
		}
	}
	for _, w := range gs.Window {
		ta, err := tokentypes.ParseTA(w.Ta)
		if err != nil {
			return err
		}
		seq, err := k.WindowSeq.Next(ctx)
		if err != nil {
			return err
		}
		if err := k.Window.Set(ctx, collections.Join(ta, seq), w.Entry); err != nil {
			return err
		}
		used, err := k.windowUsed(ctx, ta)
		if err != nil {
			return err
		}
		if err := k.WindowUsed.Set(ctx, ta, used.Add(w.Entry.Amount)); err != nil {
			return err
		}
	}
	for _, t := range gs.Totals {
		ta, err := tokentypes.ParseTA(t.Ta)
		if err != nil {
			return err
		}
		if err := k.Totals.Set(ctx, ta, t.Totals); err != nil {
			return err
		}
	}
	return nil
}

// ExportGenesis exports the whole state. Window entries keep their order.
func (k Keeper) ExportGenesis(ctx context.Context) (*types.GenesisState, error) {
	p, err := k.Params.Get(ctx)
	if err != nil {
		return nil, err
	}
	next, err := k.NextOutboundID.Get(ctx)
	if errors.Is(err, collections.ErrNotFound) {
		next = 1
	} else if err != nil {
		return nil, err
	}
	gs := &types.GenesisState{
		Params: p, NextOutboundId: next, Inbounds: []types.Inbound{}, Outbounds: []types.Outbound{},
		Window: []types.GenesisWindowEntry{}, Totals: []types.GenesisAssetTotals{}, Queue: []types.InboundKey{},
	}
	if err := k.Inbounds.Walk(ctx, nil, func(_ collections.Triple[string, string, uint32], in types.Inbound) (bool, error) {
		gs.Inbounds = append(gs.Inbounds, in)
		return false, nil
	}); err != nil {
		return nil, err
	}
	if err := k.Outbounds.Walk(ctx, nil, func(_ uint64, o types.Outbound) (bool, error) {
		gs.Outbounds = append(gs.Outbounds, o)
		return false, nil
	}); err != nil {
		return nil, err
	}
	if err := k.Queue.Walk(ctx, nil, func(_ uint64, q types.InboundKey) (bool, error) {
		gs.Queue = append(gs.Queue, q)
		return false, nil
	}); err != nil {
		return nil, err
	}
	if err := k.Window.Walk(ctx, nil, func(key collections.Pair[[]byte, uint64], e types.WindowEntry) (bool, error) {
		gs.Window = append(gs.Window, types.GenesisWindowEntry{Ta: tokentypes.TAString(key.K1()), Entry: e})
		return false, nil
	}); err != nil {
		return nil, err
	}
	err = k.Totals.Walk(ctx, nil, func(ta []byte, t types.AssetTotals) (bool, error) {
		gs.Totals = append(gs.Totals, types.GenesisAssetTotals{Ta: tokentypes.TAString(ta), Totals: t})
		return false, nil
	})
	return gs, err
}
