package types

import (
	"fmt"
)

// DefaultGenesis is an inactive bridge with no history.
func DefaultGenesis() *GenesisState {
	return &GenesisState{
		Params:         DefaultParams(),
		Inbounds:       []Inbound{},
		Outbounds:      []Outbound{},
		NextOutboundId: 1,
		Window:         []GenesisWindowEntry{},
		Totals:         []GenesisAssetTotals{},
		Queue:          []InboundKey{},
	}
}

// Validate checks the genesis state on its own; InitGenesis checks it against x/token.
func (gs GenesisState) Validate() error {
	if err := gs.Params.Validate(); err != nil {
		return err
	}
	if gs.NextOutboundId == 0 {
		return fmt.Errorf("next_outbound_id must be at least 1")
	}
	seenIn := make(map[string]bool, len(gs.Inbounds))
	for _, in := range gs.Inbounds {
		k := InboundKey{Chain: in.Chain, OriginTxId: in.OriginTxId, EventIndex: in.EventIndex}.Label()
		if seenIn[k] {
			return fmt.Errorf("duplicate inbound %s", k)
		}
		seenIn[k] = true
		if in.Status == INBOUND_STATUS_UNSPECIFIED {
			return fmt.Errorf("inbound %s has no status", k)
		}
	}
	seenOut := make(map[uint64]bool, len(gs.Outbounds))
	for _, o := range gs.Outbounds {
		if o.Id == 0 || o.Id >= gs.NextOutboundId {
			return fmt.Errorf("outbound id %d outside [1, next_outbound_id)", o.Id)
		}
		if seenOut[o.Id] {
			return fmt.Errorf("duplicate outbound %d", o.Id)
		}
		seenOut[o.Id] = true
		if o.Status == OUTBOUND_STATUS_UNSPECIFIED {
			return fmt.Errorf("outbound %d has no status", o.Id)
		}
	}
	for _, q := range gs.Queue {
		if !seenIn[q.Label()] {
			return fmt.Errorf("queued inbound %s is not in inbounds", q.Label())
		}
	}
	for _, w := range gs.Window {
		if _, ok := gs.Params.AssetByTA(w.Ta); !ok {
			return fmt.Errorf("window entry of unknown asset %s", w.Ta)
		}
		if w.Entry.Amount.IsNil() || !w.Entry.Amount.IsPositive() {
			return fmt.Errorf("window entry of %s has a non-positive amount", w.Ta)
		}
	}
	for _, t := range gs.Totals {
		if _, ok := gs.Params.AssetByTA(t.Ta); !ok {
			return fmt.Errorf("totals of unknown asset %s", t.Ta)
		}
		if t.Totals.Burned.GT(t.Totals.Minted) {
			return fmt.Errorf("totals of %s: burned > minted", t.Ta)
		}
	}
	return nil
}
