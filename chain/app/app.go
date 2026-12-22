// Package app wires the degend application: the standard Cosmos SDK modules of 01 §5,
// IBC core + transfer, x/nft and the Degen modules (x/token in P01; x/amm and x/launchpad in P02;
// x/nftlaunch, x/nftmarket and x/names in P03).
package app

import (
	"context"
	"fmt"
	"io"

	clienthelpers "cosmossdk.io/client/v2/helpers"
	"cosmossdk.io/core/appmodule"
	"cosmossdk.io/depinject"
	"cosmossdk.io/log"
	storetypes "cosmossdk.io/store/types"
	circuitante "cosmossdk.io/x/circuit/ante"
	circuitkeeper "cosmossdk.io/x/circuit/keeper"
	nftkeeper "cosmossdk.io/x/nft/keeper"
	upgradekeeper "cosmossdk.io/x/upgrade/keeper"
	abci "github.com/cometbft/cometbft/abci/types"
	dbm "github.com/cosmos/cosmos-db"
	"github.com/cosmos/cosmos-sdk/baseapp"
	"github.com/cosmos/cosmos-sdk/client"
	"github.com/cosmos/cosmos-sdk/codec"
	codectypes "github.com/cosmos/cosmos-sdk/codec/types"
	"github.com/cosmos/cosmos-sdk/runtime"
	"github.com/cosmos/cosmos-sdk/server"
	"github.com/cosmos/cosmos-sdk/server/api"
	"github.com/cosmos/cosmos-sdk/server/config"
	servertypes "github.com/cosmos/cosmos-sdk/server/types"
	sdk "github.com/cosmos/cosmos-sdk/types"
	"github.com/cosmos/cosmos-sdk/types/module"
	"github.com/cosmos/cosmos-sdk/x/auth"
	authkeeper "github.com/cosmos/cosmos-sdk/x/auth/keeper"
	authsims "github.com/cosmos/cosmos-sdk/x/auth/simulation"
	authtypes "github.com/cosmos/cosmos-sdk/x/auth/types"
	authzkeeper "github.com/cosmos/cosmos-sdk/x/authz/keeper"
	bankkeeper "github.com/cosmos/cosmos-sdk/x/bank/keeper"
	consensuskeeper "github.com/cosmos/cosmos-sdk/x/consensus/keeper"
	distrkeeper "github.com/cosmos/cosmos-sdk/x/distribution/keeper"
	"github.com/cosmos/cosmos-sdk/x/genutil"
	genutiltypes "github.com/cosmos/cosmos-sdk/x/genutil/types"
	govkeeper "github.com/cosmos/cosmos-sdk/x/gov/keeper"
	mintkeeper "github.com/cosmos/cosmos-sdk/x/mint/keeper"
	slashingkeeper "github.com/cosmos/cosmos-sdk/x/slashing/keeper"
	stakingkeeper "github.com/cosmos/cosmos-sdk/x/staking/keeper"
	ibctransferkeeper "github.com/cosmos/ibc-go/v10/modules/apps/transfer/keeper"
	ibckeeper "github.com/cosmos/ibc-go/v10/modules/core/keeper"

	"github.com/slipperyjar/degen-chain/chain/app/params"
	"github.com/slipperyjar/degen-chain/chain/invariants"
	ammkeeper "github.com/slipperyjar/degen-chain/chain/x/amm/keeper"
	bridgekeeper "github.com/slipperyjar/degen-chain/chain/x/bridge/keeper"
	launchpadkeeper "github.com/slipperyjar/degen-chain/chain/x/launchpad/keeper"
	nameskeeper "github.com/slipperyjar/degen-chain/chain/x/names/keeper"
	nftlaunchante "github.com/slipperyjar/degen-chain/chain/x/nftlaunch/ante"
	nftlaunchkeeper "github.com/slipperyjar/degen-chain/chain/x/nftlaunch/keeper"
	nftmarketkeeper "github.com/slipperyjar/degen-chain/chain/x/nftmarket/keeper"
	tokenkeeper "github.com/slipperyjar/degen-chain/chain/x/token/keeper"
)

// Name is the application name: the internal code name (binary degend, home ~/.degen).
const Name = params.CodeName

// DefaultNodeHome is the default home directory of degend (~/.degen).
var DefaultNodeHome string

var (
	_ runtime.AppI            = (*App)(nil)
	_ servertypes.Application = (*App)(nil)
)

// App is the degend application.
type App struct {
	*runtime.App
	legacyAmino       *codec.LegacyAmino
	appCodec          codec.Codec
	txConfig          client.TxConfig
	interfaceRegistry codectypes.InterfaceRegistry
	appOpts           servertypes.AppOptions

	// Standard modules (depinject).
	AuthKeeper            authkeeper.AccountKeeper
	BankKeeper            bankkeeper.Keeper
	StakingKeeper         *stakingkeeper.Keeper
	SlashingKeeper        slashingkeeper.Keeper
	MintKeeper            mintkeeper.Keeper
	DistrKeeper           distrkeeper.Keeper
	GovKeeper             *govkeeper.Keeper
	UpgradeKeeper         *upgradekeeper.Keeper
	AuthzKeeper           authzkeeper.Keeper
	ConsensusParamsKeeper consensuskeeper.Keeper
	NFTKeeper             nftkeeper.Keeper
	CircuitBreakerKeeper  circuitkeeper.Keeper

	// IBC (manual wiring, see ibc.go).
	IBCKeeper      *ibckeeper.Keeper
	TransferKeeper ibctransferkeeper.Keeper

	// Degen modules.
	TokenKeeper     tokenkeeper.Keeper
	AMMKeeper       ammkeeper.Keeper
	LaunchpadKeeper launchpadkeeper.Keeper
	NFTLaunchKeeper nftlaunchkeeper.Keeper
	NFTMarketKeeper nftmarketkeeper.Keeper
	NamesKeeper     nameskeeper.Keeper
	BridgeKeeper    bridgekeeper.Keeper

	sm *module.SimulationManager
}

func init() {
	var err error
	clienthelpers.EnvPrefix = Name
	DefaultNodeHome, err = clienthelpers.GetNodeHomeDirectory("." + Name)
	if err != nil {
		panic(err)
	}
}

// AppConfig returns the depinject configuration of the app.
func AppConfig() depinject.Config {
	return depinject.Configs(
		appConfig,
		depinject.Supply(
			map[string]module.AppModuleBasic{
				genutiltypes.ModuleName: genutil.NewAppModuleBasic(genutiltypes.DefaultMessageValidator),
			},
		),
	)
}

// New returns an initialized App.
func New(
	logger log.Logger,
	db dbm.DB,
	traceStore io.Writer,
	loadLatest bool,
	appOpts servertypes.AppOptions,
	baseAppOptions ...func(*baseapp.BaseApp),
) *App {
	var (
		app        = &App{appOpts: appOpts}
		appBuilder *runtime.AppBuilder
	)

	if err := depinject.Inject(
		depinject.Configs(AppConfig(), depinject.Supply(appOpts, logger)),
		&appBuilder,
		&app.appCodec,
		&app.legacyAmino,
		&app.txConfig,
		&app.interfaceRegistry,
		&app.AuthKeeper,
		&app.BankKeeper,
		&app.StakingKeeper,
		&app.SlashingKeeper,
		&app.MintKeeper,
		&app.DistrKeeper,
		&app.GovKeeper,
		&app.UpgradeKeeper,
		&app.AuthzKeeper,
		&app.ConsensusParamsKeeper,
		&app.NFTKeeper,
		&app.CircuitBreakerKeeper,
		&app.TokenKeeper,
		&app.AMMKeeper,
		&app.LaunchpadKeeper,
		&app.NFTLaunchKeeper,
		&app.NFTMarketKeeper,
		&app.NamesKeeper,
		&app.BridgeKeeper,
	); err != nil {
		panic(err)
	}

	app.App = appBuilder.Build(db, traceStore, baseAppOptions...)

	// After the default ante chain built by the tx config module: Msg type URLs disabled in
	// x/circuit are refused before they reach the mempool (baseapp refuses them at execution too,
	// nested ones included), then soulbound NFTs and module-account escrow are guarded on x/nft
	// MsgSend (01 §10).
	app.SetAnteHandler(nftlaunchante.WrapAnteHandler(app.AnteHandler(),
		circuitante.NewCircuitBreakerDecorator(&app.CircuitBreakerKeeper),
		nftlaunchante.NewSoulboundDecorator(app.NFTLaunchKeeper, app.AuthKeeper, app.BankKeeper)))

	if err := app.registerIBCModules(); err != nil {
		panic(err)
	}

	// Simulation manager (deterministic order of modules for `go test` simulations).
	app.sm = module.NewSimulationManagerFromAppModules(app.ModuleManager.Modules, map[string]module.AppModuleSimulation{
		authtypes.ModuleName: auth.NewAppModule(app.appCodec, app.AuthKeeper, authsims.RandomGenesisAccounts, nil),
	})
	app.sm.RegisterStoreDecoders()

	// Funds sent to a Token Address are unrecoverable: refuse them in x/bank.
	app.BankKeeper.AppendSendRestriction(app.TokenKeeper.SendRestriction)

	app.registerUpgrades()

	// Manually registered (non-depinject) modules need their versions in the version map.
	app.SetInitChainer(func(ctx sdk.Context, req *abci.RequestInitChain) (*abci.ResponseInitChain, error) {
		if err := app.UpgradeKeeper.SetModuleVersionMap(ctx, app.ModuleManager.GetVersionMap()); err != nil {
			return nil, err
		}
		return app.App.InitChainer(ctx, req) //nolint:staticcheck // explicit: the embedded runtime.App initializer, not a recursive call
	})

	if err := app.Load(loadLatest); err != nil {
		panic(err)
	}
	return app
}

// LegacyAmino returns the amino codec.
func (app *App) LegacyAmino() *codec.LegacyAmino { return app.legacyAmino }

// AppCodec returns the app codec.
func (app *App) AppCodec() codec.Codec { return app.appCodec }

// InterfaceRegistry returns the interface registry.
func (app *App) InterfaceRegistry() codectypes.InterfaceRegistry { return app.interfaceRegistry }

// TxConfig returns the tx config.
func (app *App) TxConfig() client.TxConfig { return app.txConfig }

// GetKey returns the KV store key of a module.
func (app *App) GetKey(storeKey string) *storetypes.KVStoreKey {
	kvStoreKey, ok := app.UnsafeFindStoreKey(storeKey).(*storetypes.KVStoreKey)
	if !ok {
		return nil
	}
	return kvStoreKey
}

// RegisterAPIRoutes registers the REST routes, Swagger and the CORS allowlist (see cors.go).
func (app *App) RegisterAPIRoutes(apiSvr *api.Server, apiConfig config.APIConfig) {
	app.App.RegisterAPIRoutes(apiSvr, apiConfig)
	if err := server.RegisterSwaggerAPI(apiSvr.ClientCtx, apiSvr.Router, apiConfig.Swagger); err != nil {
		panic(err)
	}
	if !apiConfig.EnableUnsafeCORS {
		origins, err := CORSAllowedOriginsFromAppOpts(app.appOpts)
		if err != nil {
			panic(fmt.Errorf("app.toml [%s]: %w", CORSConfigSection, err))
		}
		apiSvr.Router.Use(CORSMiddleware(origins))
	}
}

// CheckInvariants runs the invariants of every module that provides some (invariants.Provider):
// x/token supply, x/amm reserves and shares, x/launchpad balances, NFT escrows and name indexes
// (01 §6–§11). Tests call it after every block; x/crisis is not part of SDK 0.53 apps, so the
// chain itself does not run them.
func (app *App) CheckInvariants(ctx context.Context) error {
	var all []invariants.Invariant
	for _, name := range app.ModuleManager.ModuleNames() {
		if m, ok := app.ModuleManager.Modules[name].(invariants.Provider); ok {
			all = append(all, m.Invariants()...)
		}
	}
	return invariants.Run(ctx, all)
}

// SimulationManager implements runtime.AppI.
func (app *App) SimulationManager() *module.SimulationManager { return app.sm }

// GetMaccPerms returns a copy of the module account permissions.
func GetMaccPerms() map[string][]string {
	dup := make(map[string][]string, len(moduleAccPerms))
	for _, perms := range moduleAccPerms {
		dup[perms.GetAccount()] = perms.GetPermissions()
	}
	return dup
}

// BlockedAddresses returns the module accounts that cannot receive funds through MsgSend.
func BlockedAddresses() map[string]bool {
	result := make(map[string]bool, len(blockAccAddrs))
	for _, name := range blockAccAddrs {
		result[name] = true
	}
	return result
}

// RegisterIBC registers the IBC modules on the client side (CLI, autocli), because they do not
// support depinject.
func RegisterIBC(cdc codec.Codec) map[string]appmodule.AppModule {
	modules := ibcClientModules(cdc)
	for _, m := range modules {
		if mr, ok := m.(module.AppModuleBasic); ok {
			mr.RegisterInterfaces(cdc.InterfaceRegistry())
		}
	}
	return modules
}
