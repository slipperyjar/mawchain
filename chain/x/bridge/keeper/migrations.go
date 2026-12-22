package keeper

import (
	"cosmossdk.io/collections"
	sdk "github.com/cosmos/cosmos-sdk/types"

	"github.com/slipperyjar/degen-chain/chain/x/bridge/types"
)

// Migrator runs the x/bridge store migrations.
type Migrator struct {
	k Keeper
}

// NewMigrator returns a Migrator over k.
func NewMigrator(k Keeper) Migrator {
	return Migrator{k: k}
}

// Migrate1to2 builds the per-asset index of the mint queue (QueueByTA) from the existing queue,
// keeping every entry's sequence, so queue order inside each asset does not change.
func (m Migrator) Migrate1to2(ctx sdk.Context) error {
	return m.k.Queue.Walk(ctx, nil, func(seq uint64, key types.InboundKey) (bool, error) {
		in, err := m.k.GetInbound(ctx, key.Chain, key.OriginTxId, key.EventIndex)
		if err != nil {
			return true, err
		}
		return false, m.k.QueueByTA.Set(ctx, collections.Join(in.Ta, seq))
	})
}
