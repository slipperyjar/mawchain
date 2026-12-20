package types

import "fmt"

// FirstPoolID is the id of the first pool; 0 means "no pool".
const FirstPoolID = 1

// DefaultGenesis returns the default genesis state: default params, no pools.
func DefaultGenesis() *GenesisState {
	return &GenesisState{Params: DefaultParams(), Pools: []Pool{}, NextPoolId: FirstPoolID}
}

// Validate performs stateless validation of the genesis state.
func (gs GenesisState) Validate() error {
	if err := gs.Params.Validate(); err != nil {
		return err
	}
	if gs.NextPoolId < FirstPoolID {
		return ErrInvalidParams.Wrapf("next_pool_id %d, want ≥ %d", gs.NextPoolId, FirstPoolID)
	}
	ids := make(map[uint64]bool, len(gs.Pools))
	pairs := make(map[string]bool, len(gs.Pools))
	for i, p := range gs.Pools {
		if err := p.Validate(); err != nil {
			return fmt.Errorf("pools[%d]: %w", i, err)
		}
		if p.Id >= gs.NextPoolId {
			return ErrInvalidParams.Wrapf("pools[%d]: id %d ≥ next_pool_id %d", i, p.Id, gs.NextPoolId)
		}
		if ids[p.Id] {
			return ErrPoolExists.Wrapf("pools[%d]: duplicate id %d", i, p.Id)
		}
		pair := fmt.Sprintf("%s|%s|%d", p.Denom0, p.Denom1, p.FeeBps)
		if pairs[pair] {
			return ErrPoolExists.Wrapf("pools[%d]: duplicate pair %s", i, pair)
		}
		ids[p.Id], pairs[pair] = true, true
	}
	return nil
}
