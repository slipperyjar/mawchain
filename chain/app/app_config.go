package app

import (
	runtimev1alpha1 "cosmossdk.io/api/cosmos/app/runtime/v1alpha1"
	appv1alpha1 "cosmossdk.io/api/cosmos/app/v1alpha1"
	authmodulev1 "cosmossdk.io/api/cosmos/auth/module/v1"
	authzmodulev1 "cosmossdk.io/api/cosmos/authz/module/v1"
	bankmodulev1 "cosmossdk.io/api/cosmos/bank/module/v1"
	circuitmodulev1 "cosmossdk.io/api/cosmos/circuit/module/v1"
	consensusmodulev1 "cosmossdk.io/api/cosmos/consensus/module/v1"
	distrmodulev1 "cosmossdk.io/api/cosmos/distribution/module/v1"
	evidencemodulev1 "cosmossdk.io/api/cosmos/evidence/module/v1"
	feegrantmodulev1 "cosmossdk.io/api/cosmos/feegrant/module/v1"
	genutilmodulev1 "cosmossdk.io/api/cosmos/genutil/module/v1"
	govmodulev1 "cosmossdk.io/api/cosmos/gov/module/v1"
	mintmodulev1 "cosmossdk.io/api/cosmos/mint/module/v1"
	nftmodulev1 "cosmossdk.io/api/cosmos/nft/module/v1"
	slashingmodulev1 "cosmossdk.io/api/cosmos/slashing/module/v1"
	stakingmodulev1 "cosmossdk.io/api/cosmos/staking/module/v1"
	txconfigv1 "cosmossdk.io/api/cosmos/tx/config/v1"
	upgrademodulev1 "cosmossdk.io/api/cosmos/upgrade/module/v1"
	"cosmossdk.io/depinject/appconfig"
	_ "cosmossdk.io/x/circuit" // import for side-effects
	circuittypes "cosmossdk.io/x/circuit/types"
	_ "cosmossdk.io/x/evidence" // import for side-effects
	evidencetypes "cosmossdk.io/x/evidence/types"
	"cosmossdk.io/x/feegrant"
	_ "cosmossdk.io/x/feegrant/module" // import for side-effects
	"cosmossdk.io/x/nft"
	_ "cosmossdk.io/x/nft/module" // import for side-effects
	_ "cosmossdk.io/x/upgrade"    // import for side-effects
	upgradetypes "cosmossdk.io/x/upgrade/types"
	"github.com/cosmos/cosmos-sdk/runtime"
	_ "github.com/cosmos/cosmos-sdk/x/auth/tx/config" // import for side-effects
	authtypes "github.com/cosmos/cosmos-sdk/x/auth/types"
	"github.com/cosmos/cosmos-sdk/x/authz"
	_ "github.com/cosmos/cosmos-sdk/x/authz/module" // import for side-effects
	_ "github.com/cosmos/cosmos-sdk/x/bank"         // import for side-effects
	banktypes "github.com/cosmos/cosmos-sdk/x/bank/types"
	_ "github.com/cosmos/cosmos-sdk/x/consensus" // import for side-effects
	consensustypes "github.com/cosmos/cosmos-sdk/x/consensus/types"
	_ "github.com/cosmos/cosmos-sdk/x/distribution" // import for side-effects
	distrtypes "github.com/cosmos/cosmos-sdk/x/distribution/types"
	genutiltypes "github.com/cosmos/cosmos-sdk/x/genutil/types"
	_ "github.com/cosmos/cosmos-sdk/x/gov" // import for side-effects
	govtypes "github.com/cosmos/cosmos-sdk/x/gov/types"
	_ "github.com/cosmos/cosmos-sdk/x/mint" // import for side-effects
	minttypes "github.com/cosmos/cosmos-sdk/x/mint/types"
	_ "github.com/cosmos/cosmos-sdk/x/slashing" // import for side-effects
	slashingtypes "github.com/cosmos/cosmos-sdk/x/slashing/types"
	_ "github.com/cosmos/cosmos-sdk/x/staking" // import for side-effects
	stakingtypes "github.com/cosmos/cosmos-sdk/x/staking/types"
	ibctransfertypes "github.com/cosmos/ibc-go/v10/modules/apps/transfer/types"
	ibcexported "github.com/cosmos/ibc-go/v10/modules/core/exported"

	"github.com/slipperyjar/degen-chain/chain/accounts"
	"github.com/slipperyjar/degen-chain/chain/app/params"
	_ "github.com/slipperyjar/degen-chain/chain/x/amm/module" // import for side-effects
	ammtypes "github.com/slipperyjar/degen-chain/chain/x/amm/types"
	_ "github.com/slipperyjar/degen-chain/chain/x/bridge/module" // import for side-effects
	bridgetypes "github.com/slipperyjar/degen-chain/chain/x/bridge/types"
	_ "github.com/slipperyjar/degen-chain/chain/x/launchpad/module" // import for side-effects
	launchpadtypes "github.com/slipperyjar/degen-chain/chain/x/launchpad/types"
	_ "github.com/slipperyjar/degen-chain/chain/x/names/module" // import for side-effects
	namestypes "github.com/slipperyjar/degen-chain/chain/x/names/types"
	_ "github.com/slipperyjar/degen-chain/chain/x/nftlaunch/module" // import for side-effects
	nftlaunchtypes "github.com/slipperyjar/degen-chain/chain/x/nftlaunch/types"
	_ "github.com/slipperyjar/degen-chain/chain/x/nftmarket/module" // import for side-effects
	nftmarkettypes "github.com/slipperyjar/degen-chain/chain/x/nftmarket/types"
	_ "github.com/slipperyjar/degen-chain/chain/x/token/module" // import for side-effects
	tokentypes "github.com/slipperyjar/degen-chain/chain/x/token/types"
)

// moduleAccPerms lists every module account and its permissions: the SDK/IBC accounts plus the
// protocol accounts of 01 §2.5 (accounts.Protocol). Accounts of modules that arrive later
// (launchpad, amm, names, nftlaunch, nftmarket, bridge) are registered now so that the
// permission table lives in one place and matches the spec from genesis on.
var moduleAccPerms = func() []*authmodulev1.ModuleAccountPermission {
	perms := []*authmodulev1.ModuleAccountPermission{
		{Account: authtypes.FeeCollectorName},
		{Account: distrtypes.ModuleName},
		{Account: minttypes.ModuleName, Permissions: []string{authtypes.Minter}},
		{Account: stakingtypes.BondedPoolName, Permissions: []string{authtypes.Burner, stakingtypes.ModuleName}},
		{Account: stakingtypes.NotBondedPoolName, Permissions: []string{authtypes.Burner, stakingtypes.ModuleName}},
		{Account: govtypes.ModuleName, Permissions: []string{authtypes.Burner}},
		{Account: ibctransfertypes.ModuleName, Permissions: []string{authtypes.Minter, authtypes.Burner}},
		// x/nft (cosmossdk.io/x/nft) refuses to start without its (unused) module account.
		{Account: nft.ModuleName},
	}
	for _, p := range accounts.Protocol() {
		perms = append(perms, &authmodulev1.ModuleAccountPermission{Account: p.Account, Permissions: p.Permissions})
	}
	return perms
}()

// blockAccAddrs are module accounts that cannot receive funds through MsgSend: every module
// account except gov (proposal deposits), as in the ibc-go simapp. Coins sent there by mistake
// would be stuck forever. Modules still move funds in with SendCoinsFromAccountToModule.
var blockAccAddrs = func() []string {
	var out []string
	for _, p := range moduleAccPerms {
		if p.Account == govtypes.ModuleName {
			continue
		}
		out = append(out, p.Account)
	}
	return out
}()

// appConfig is the depinject configuration of the modules listed in 01 §5 (standard part)
// plus the Degen modules (x/token, x/amm, x/launchpad, x/nftlaunch, x/nftmarket, x/names, x/bridge). IBC core and transfer do not support depinject and are wired in ibc.go.
var appConfig = appconfig.Compose(&appv1alpha1.Config{
	Modules: []*appv1alpha1.ModuleConfig{
		{
			Name: runtime.ModuleName,
			Config: appconfig.WrapAny(&runtimev1alpha1.Module{
				AppName: Name,
				// upgrade must run first.
				PreBlockers: []string{
					upgradetypes.ModuleName,
					authtypes.ModuleName,
				},
				// slashing after distribution so the validator fee pool is empty (CanWithdrawInvariant);
				// staking is needed when HistoricalEntries > 0.
				BeginBlockers: []string{
					minttypes.ModuleName,
					distrtypes.ModuleName,
					slashingtypes.ModuleName,
					evidencetypes.ModuleName,
					stakingtypes.ModuleName,
					authz.ModuleName,
					ibcexported.ModuleName,
				},
				// nftmarket removes expired listings and offers (01 §11); bridge mints queued
				// inbound transfers once the daily window has room (P14).
				EndBlockers: []string{
					govtypes.ModuleName,
					stakingtypes.ModuleName,
					feegrant.ModuleName,
					nftmarkettypes.ModuleName,
					bridgetypes.ModuleName,
				},
				OverrideStoreKeys: []*runtimev1alpha1.StoreKeyConfig{
					{ModuleName: authtypes.ModuleName, KvStoreKey: "acc"},
				},
				// genutil after staking (pools get funded from genesis accounts) and after auth.
				// x/token after bank: it writes bank denom metadata for registered tokens.
				// x/amm after x/token (LP metadata in bank), x/launchpad after both.
				// x/nft before x/nftlaunch (collections are x/nft classes) and x/nftmarket
				// (listed NFTs must already be owned by the module account).
				// x/bridge after x/token: genesis assets get their wrapped token created.
				InitGenesis: []string{
					consensustypes.ModuleName,
					authtypes.ModuleName,
					banktypes.ModuleName,
					distrtypes.ModuleName,
					stakingtypes.ModuleName,
					slashingtypes.ModuleName,
					govtypes.ModuleName,
					minttypes.ModuleName,
					genutiltypes.ModuleName,
					evidencetypes.ModuleName,
					authz.ModuleName,
					feegrant.ModuleName,
					upgradetypes.ModuleName,
					circuittypes.ModuleName,
					ibcexported.ModuleName,
					ibctransfertypes.ModuleName,
					tokentypes.ModuleName,
					ammtypes.ModuleName,
					launchpadtypes.ModuleName,
					nft.ModuleName,
					nftlaunchtypes.ModuleName,
					nftmarkettypes.ModuleName,
					namestypes.ModuleName,
					bridgetypes.ModuleName,
				},
			}),
		},
		{
			Name: authtypes.ModuleName,
			Config: appconfig.WrapAny(&authmodulev1.Module{
				Bech32Prefix:             params.Bech32Prefix,
				ModuleAccountPermissions: moduleAccPerms,
				// Authority of every module is gov (01 §4).
			}),
		},
		{
			Name: banktypes.ModuleName,
			Config: appconfig.WrapAny(&bankmodulev1.Module{
				BlockedModuleAccountsOverride: blockAccAddrs,
			}),
		},
		{
			Name: stakingtypes.ModuleName,
			Config: appconfig.WrapAny(&stakingmodulev1.Module{
				Bech32PrefixValidator: params.Bech32PrefixValAddr,
				Bech32PrefixConsensus: params.Bech32PrefixConsAddr,
			}),
		},
		{Name: slashingtypes.ModuleName, Config: appconfig.WrapAny(&slashingmodulev1.Module{})},
		{Name: "tx", Config: appconfig.WrapAny(&txconfigv1.Config{})},
		{Name: genutiltypes.ModuleName, Config: appconfig.WrapAny(&genutilmodulev1.Module{})},
		{Name: authz.ModuleName, Config: appconfig.WrapAny(&authzmodulev1.Module{})},
		{Name: upgradetypes.ModuleName, Config: appconfig.WrapAny(&upgrademodulev1.Module{})},
		{Name: distrtypes.ModuleName, Config: appconfig.WrapAny(&distrmodulev1.Module{})},
		{Name: evidencetypes.ModuleName, Config: appconfig.WrapAny(&evidencemodulev1.Module{})},
		{Name: minttypes.ModuleName, Config: appconfig.WrapAny(&mintmodulev1.Module{})},
		{Name: feegrant.ModuleName, Config: appconfig.WrapAny(&feegrantmodulev1.Module{})},
		{Name: govtypes.ModuleName, Config: appconfig.WrapAny(&govmodulev1.Module{})},
		{Name: consensustypes.ModuleName, Config: appconfig.WrapAny(&consensusmodulev1.Module{})},
		// x/circuit is the emergency stop of every module (01 §4): gov, and the accounts gov
		// authorizes, disable Msg type URLs one by one; baseapp refuses disabled messages, nested
		// ones in authz.MsgExec included. See CircuitBreakableMsgURLs and
		// infra/runbooks/module-vulnerability.md.
		{Name: circuittypes.ModuleName, Config: appconfig.WrapAny(&circuitmodulev1.Module{})},
		{Name: tokentypes.ModuleName, Config: appconfig.WrapAny(&tokentypes.Module{})},
		{Name: ammtypes.ModuleName, Config: appconfig.WrapAny(&ammtypes.Module{})},
		{Name: launchpadtypes.ModuleName, Config: appconfig.WrapAny(&launchpadtypes.Module{})},
		{Name: nft.ModuleName, Config: appconfig.WrapAny(&nftmodulev1.Module{})},
		{Name: nftlaunchtypes.ModuleName, Config: appconfig.WrapAny(&nftlaunchtypes.Module{})},
		{Name: nftmarkettypes.ModuleName, Config: appconfig.WrapAny(&nftmarkettypes.Module{})},
		{Name: namestypes.ModuleName, Config: appconfig.WrapAny(&namestypes.Module{})},
		{Name: bridgetypes.ModuleName, Config: appconfig.WrapAny(&bridgetypes.Module{})},
	},
})
