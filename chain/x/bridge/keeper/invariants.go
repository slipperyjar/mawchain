package keeper

import (
	"context"
	"fmt"
	"strings"

	"cosmossdk.io/collections"
	sdkmath "cosmossdk.io/math"

	"github.com/slipperyjar/degen-chain/chain/invariants"
	"github.com/slipperyjar/degen-chain/chain/x/bridge/types"
	tokentypes "github.com/slipperyjar/degen-chain/chain/x/token/types"
)

// Invariants lists the x/bridge invariants.
func (k Keeper) Invariants() []invariants.Invariant {
	return []invariants.Invariant{
		{Module: types.ModuleName, Name: "supply", Check: k.CheckSupplyInvariant},
		{Module: types.ModuleName, Name: "window", Check: k.CheckWindowInvariant},
		{Module: types.ModuleName, Name: "outbound-index", Check: k.CheckOutboundIndexInvariant},
		{Module: types.ModuleName, Name: "queue-index", Check: k.CheckQueueIndexInvariant},
	}
}

// CheckSupplyInvariant: for every wrapped asset, the x/bank supply equals the module's lifetime
// mints minus burns (P14 §2). Wrapped tokens can only be minted by x/bridge (mint admin) and
// burned through MsgBridgeOut (x/token refuses MsgBurn of bridge tokens).
func (k Keeper) CheckSupplyInvariant(ctx context.Context) error {
	p, err := k.Params.Get(ctx)
	if err != nil {
		return err
	}
	var broken []string
	for _, a := range p.Assets {
		ta, err := tokentypes.ParseTA(a.Ta)
		if err != nil {
			return err
		}
		t, err := k.totals(ctx, ta)
		if err != nil {
			return err
		}
		supply := k.bankKeeper.GetSupply(ctx, tokentypes.DenomFromTA(ta)).Amount
		if want := t.Minted.Sub(t.Burned); !supply.Equal(want) {
			broken = append(broken, fmt.Sprintf("%s (%s): supply %s, minted %s − burned %s = %s", a.Symbol, a.Ta, supply, t.Minted, t.Burned, want))
		}
	}
	if len(broken) > 0 {
		return fmt.Errorf("%s", strings.Join(broken, "; "))
	}
	return nil
}

// CheckWindowInvariant: WindowUsed of every asset equals the sum of its stored window entries.
func (k Keeper) CheckWindowInvariant(ctx context.Context) error {
	sums := map[string]sdkmath.Int{}
	err := k.Window.Walk(ctx, nil, func(key collections.Pair[[]byte, uint64], e types.WindowEntry) (bool, error) {
		ta := string(key.K1())
		if _, ok := sums[ta]; !ok {
			sums[ta] = sdkmath.ZeroInt()
		}
		sums[ta] = sums[ta].Add(e.Amount)
		return false, nil
	})
	if err != nil {
		return err
	}
	var broken []string
	err = k.WindowUsed.Walk(ctx, nil, func(ta []byte, used sdkmath.Int) (bool, error) {
		sum, ok := sums[string(ta)]
		if !ok {
			sum = sdkmath.ZeroInt()
		}
		if !sum.Equal(used) {
			broken = append(broken, fmt.Sprintf("%s: used %s, entries sum to %s", tokentypes.TAString(ta), used, sum))
		}
		delete(sums, string(ta))
		return false, nil
	})
	if err != nil {
		return err
	}
	for ta, sum := range sums {
		if !sum.IsZero() {
			broken = append(broken, fmt.Sprintf("%s: entries sum to %s without a used total", tokentypes.TAString([]byte(ta)), sum))
		}
	}
	if len(broken) > 0 {
		return fmt.Errorf("%s", strings.Join(broken, "; "))
	}
	return nil
}

// CheckOutboundIndexInvariant: every outbound is indexed under its chain and status, and the
// index has nothing else; ids are below next_outbound_id.
func (k Keeper) CheckOutboundIndexInvariant(ctx context.Context) error {
	next, err := k.NextOutboundID.Get(ctx)
	if err != nil {
		return err
	}
	count := 0
	err = k.Outbounds.Walk(ctx, nil, func(id uint64, o types.Outbound) (bool, error) {
		count++
		if id >= next {
			return true, fmt.Errorf("outbound %d ≥ next id %d", id, next)
		}
		has, err := k.OutboundByStatus.Has(ctx, collections.Join3(o.DestChain, int32(o.Status), id))
		if err != nil {
			return true, err
		}
		if !has {
			return true, fmt.Errorf("outbound %d missing from the status index", id)
		}
		return false, nil
	})
	if err != nil {
		return err
	}
	indexed := 0
	if err := k.OutboundByStatus.Walk(ctx, nil, func(collections.Triple[string, int32, uint64]) (bool, error) {
		indexed++
		return false, nil
	}); err != nil {
		return err
	}
	if indexed != count {
		return fmt.Errorf("status index has %d entries for %d outbounds", indexed, count)
	}
	return nil
}

// CheckQueueIndexInvariant: every queue entry is a QUEUED inbound indexed under its asset, and the
// per-asset index holds nothing else.
func (k Keeper) CheckQueueIndexInvariant(ctx context.Context) error {
	count := 0
	err := k.Queue.Walk(ctx, nil, func(seq uint64, key types.InboundKey) (bool, error) {
		count++
		in, err := k.GetInbound(ctx, key.Chain, key.OriginTxId, key.EventIndex)
		if err != nil {
			return true, err
		}
		if in.Status != types.INBOUND_STATUS_QUEUED {
			return true, fmt.Errorf("queue entry %d is %s, not queued", seq, in.Status)
		}
		has, err := k.QueueByTA.Has(ctx, collections.Join(in.Ta, seq))
		if err != nil {
			return true, err
		}
		if !has {
			return true, fmt.Errorf("queue entry %d missing from the per-asset index", seq)
		}
		return false, nil
	})
	if err != nil {
		return err
	}
	indexed := 0
	if err := k.QueueByTA.Walk(ctx, nil, func(collections.Pair[string, uint64]) (bool, error) {
		indexed++
		return false, nil
	}); err != nil {
		return err
	}
	if indexed != count {
		return fmt.Errorf("per-asset queue index has %d entries for %d queued mints", indexed, count)
	}
	return nil
}
