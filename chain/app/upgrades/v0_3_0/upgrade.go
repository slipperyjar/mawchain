// Package v0_3_0 is the security upgrade after the public testnet review: it adds the x/circuit
// store (the emergency stop of every module, 01 §4) and runs the module migrations, among them the
// per-asset index of the x/bridge mint queue (x/bridge consensus version 2).
package v0_3_0

import (
	storetypes "cosmossdk.io/store/types"
	circuittypes "cosmossdk.io/x/circuit/types"

	"github.com/slipperyjar/degen-chain/chain/app/upgrades"
)

// UpgradeName is the name of the governance upgrade plan.
const UpgradeName = "v0.3.0"

// Upgrade adds the x/circuit store; RunMigrations then calls InitGenesis of x/circuit (it is not
// in the old version map) with its default genesis: no disabled messages and no authorized
// accounts. Governance grants the breaker accounts afterwards (MsgAuthorizeCircuitBreaker).
var Upgrade = upgrades.Upgrade{
	Name:          UpgradeName,
	CreateHandler: upgrades.RunMigrations,
	StoreUpgrades: storetypes.StoreUpgrades{Added: []string{circuittypes.StoreKey}},
}
