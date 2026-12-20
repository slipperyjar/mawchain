// Package upgrades holds the shape of a software upgrade; each upgrade lives in its own
// subpackage named after it (01 §15: v0.2.0 → upgrades/v0_2_0).
package upgrades

import (
	"context"

	storetypes "cosmossdk.io/store/types"
	upgradetypes "cosmossdk.io/x/upgrade/types"
	"github.com/cosmos/cosmos-sdk/types/module"
)

// Upgrade describes one x/upgrade plan the binary knows how to apply.
type Upgrade struct {
	// Name must equal the name of the governance plan (MsgSoftwareUpgrade).
	Name string
	// CreateHandler builds the handler that runs at the upgrade height.
	CreateHandler func(mm *module.Manager, cfg module.Configurator) upgradetypes.UpgradeHandler
	// StoreUpgrades lists KV stores added, renamed or deleted at the upgrade height.
	StoreUpgrades storetypes.StoreUpgrades
}

// RunMigrations is the default handler body: run every module's registered store migrations.
func RunMigrations(mm *module.Manager, cfg module.Configurator) upgradetypes.UpgradeHandler {
	return func(ctx context.Context, _ upgradetypes.Plan, fromVM module.VersionMap) (module.VersionMap, error) {
		return mm.RunMigrations(ctx, cfg, fromVM)
	}
}
