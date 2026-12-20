package types

import (
	"fmt"

	sdk "github.com/cosmos/cosmos-sdk/types"
)

// DefaultGenesis returns the default genesis state: default params, no collections.
func DefaultGenesis() *GenesisState {
	return &GenesisState{Params: DefaultParams(), Collections: []Collection{}, MintedBy: []MintedByEntry{}}
}

// Validate performs stateless validation of the genesis state.
func (gs GenesisState) Validate() error {
	if err := gs.Params.Validate(); err != nil {
		return err
	}
	byAddr := make(map[string]Collection, len(gs.Collections))
	for i, c := range gs.Collections {
		if err := c.Validate(); err != nil {
			return fmt.Errorf("collections[%d]: %w", i, err)
		}
		if _, dup := byAddr[c.Address]; dup {
			return ErrCollectionExists.Wrapf("collections[%d]: duplicate address %s", i, c.Address)
		}
		byAddr[c.Address] = c
	}
	type key struct {
		collection string
		phase      uint32
		minter     string
	}
	seen := make(map[key]bool, len(gs.MintedBy))
	for i, e := range gs.MintedBy {
		c, ok := byAddr[e.Collection]
		if !ok {
			return ErrCollectionNotFound.Wrapf("minted_by[%d]: unknown collection %s", i, e.Collection)
		}
		if int(e.PhaseIndex) >= len(c.Phases) {
			return ErrInvalidPhases.Wrapf("minted_by[%d]: phase %d of %d", i, e.PhaseIndex, len(c.Phases))
		}
		if _, err := sdk.AccAddressFromBech32(e.Minter); err != nil {
			return ErrInvalidAddress.Wrapf("minted_by[%d]: %v", i, err)
		}
		if e.Count == 0 || e.Count > c.PhaseMinted[e.PhaseIndex] {
			return ErrInvalidCollection.Wrapf("minted_by[%d]: count %d", i, e.Count)
		}
		k := key{e.Collection, e.PhaseIndex, e.Minter}
		if seen[k] {
			return ErrInvalidCollection.Wrapf("minted_by[%d]: duplicate entry", i)
		}
		seen[k] = true
	}
	return nil
}
