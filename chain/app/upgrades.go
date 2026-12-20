package app

import (
	"fmt"

	upgradetypes "cosmossdk.io/x/upgrade/types"
)

// registerUpgrades installs the handlers of every upgrade this binary knows (see upgrades_list.go)
// and, when the node restarts at a planned upgrade height, the store loader for that upgrade.
func (app *App) registerUpgrades() {
	for _, u := range Upgrades {
		app.UpgradeKeeper.SetUpgradeHandler(u.Name, u.CreateHandler(app.ModuleManager, app.Configurator()))
	}

	plan, err := app.UpgradeKeeper.ReadUpgradeInfoFromDisk()
	if err != nil {
		panic(fmt.Errorf("read upgrade info from disk: %w", err))
	}
	if plan.Name == "" || app.UpgradeKeeper.IsSkipHeight(plan.Height) {
		return
	}
	for _, u := range Upgrades {
		if u.Name == plan.Name {
			storeUpgrades := u.StoreUpgrades
			app.SetStoreLoader(upgradetypes.UpgradeStoreLoader(plan.Height, &storeUpgrades))
		}
	}
}
