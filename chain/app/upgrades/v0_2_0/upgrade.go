// Package v0_2_0 is the first software upgrade of the chain and the template for the next ones.
// It changes no state by itself: it runs the store migrations of every module whose consensus
// version was bumped. The procedure (proposal → vote → Cosmovisor) is in chain/SETUP.md.
package v0_2_0

import (
	storetypes "cosmossdk.io/store/types"

	"github.com/slipperyjar/degen-chain/chain/app/upgrades"
)

// UpgradeName is the governance plan name (01 §15).
const UpgradeName = "v0.2.0"

// Upgrade is registered in app/upgrades.go.
var Upgrade = upgrades.Upgrade{
	Name:          UpgradeName,
	CreateHandler: upgrades.RunMigrations,
	// New modules (x/amm, x/launchpad…) shipped by an upgrade instead of genesis go here:
	// StoreUpgrades: storetypes.StoreUpgrades{Added: []string{"amm"}},
	StoreUpgrades: storetypes.StoreUpgrades{},
}
