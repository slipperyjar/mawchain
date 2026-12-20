//go:build pre_v0_2_0

package app

import "github.com/slipperyjar/degen-chain/chain/app/upgrades"

// Upgrades is empty in a binary built with -tags pre_v0_2_0. Such a binary plays the "old
// version" in scripts/upgrade-test.sh: it halts at the v0.2.0 upgrade height, and Cosmovisor
// switches to the normal build, which has the handler.
var Upgrades = []upgrades.Upgrade{}
