//go:build !pre_v0_2_0

package app

import (
	"github.com/slipperyjar/degen-chain/chain/app/upgrades"
	"github.com/slipperyjar/degen-chain/chain/app/upgrades/v0_2_0"
	"github.com/slipperyjar/degen-chain/chain/app/upgrades/v0_3_0"
)

// Upgrades lists every upgrade handler of this binary, oldest first.
var Upgrades = []upgrades.Upgrade{
	v0_2_0.Upgrade,
	v0_3_0.Upgrade,
}
