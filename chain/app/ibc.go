package app

import (
	"cosmossdk.io/core/appmodule"
	storetypes "cosmossdk.io/store/types"
	"github.com/cosmos/cosmos-sdk/codec"
	"github.com/cosmos/cosmos-sdk/runtime"
	sdk "github.com/cosmos/cosmos-sdk/types"
	authtypes "github.com/cosmos/cosmos-sdk/x/auth/types"
	govtypes "github.com/cosmos/cosmos-sdk/x/gov/types"
	paramtypes "github.com/cosmos/cosmos-sdk/x/params/types"
	ibctransfer "github.com/cosmos/ibc-go/v10/modules/apps/transfer"
	ibctransferkeeper "github.com/cosmos/ibc-go/v10/modules/apps/transfer/keeper"
	ibctransfertypes "github.com/cosmos/ibc-go/v10/modules/apps/transfer/types"
	ibctransferv2 "github.com/cosmos/ibc-go/v10/modules/apps/transfer/v2"
	ibc "github.com/cosmos/ibc-go/v10/modules/core"
	ibcclienttypes "github.com/cosmos/ibc-go/v10/modules/core/02-client/types"
	porttypes "github.com/cosmos/ibc-go/v10/modules/core/05-port/types"
	ibcapi "github.com/cosmos/ibc-go/v10/modules/core/api"
	ibcexported "github.com/cosmos/ibc-go/v10/modules/core/exported"
	ibckeeper "github.com/cosmos/ibc-go/v10/modules/core/keeper"
	ibctm "github.com/cosmos/ibc-go/v10/modules/light-clients/07-tendermint"
)

// noLegacyParams satisfies the legacy x/params subspace argument of the ibc-go keepers.
// It is only read by store migrations from pre-v7 IBC params, which never run on this chain:
// it starts at the current consensus versions (the version map is set in InitChainer), and the
// app has no x/params module (01 §5 "params-less authority").
type noLegacyParams struct{}

func (noLegacyParams) GetParamSet(sdk.Context, paramtypes.ParamSet) {}

// registerIBCModules wires IBC core, the 07-tendermint light client and ICS-20 transfer
// (v1 channels and IBC v2) — ibc-go does not support depinject yet. IBC is compiled in from
// genesis but only used once relayers and channels exist (P14).
func (app *App) registerIBCModules() error {
	if err := app.RegisterStores(
		storetypes.NewKVStoreKey(ibcexported.StoreKey),
		storetypes.NewKVStoreKey(ibctransfertypes.StoreKey),
	); err != nil {
		return err
	}

	govModuleAddr, err := app.AuthKeeper.AddressCodec().BytesToString(authtypes.NewModuleAddress(govtypes.ModuleName))
	if err != nil {
		return err
	}

	app.IBCKeeper = ibckeeper.NewKeeper(
		app.appCodec,
		runtime.NewKVStoreService(app.GetKey(ibcexported.StoreKey)),
		noLegacyParams{},
		app.UpgradeKeeper,
		govModuleAddr,
	)

	app.TransferKeeper = ibctransferkeeper.NewKeeper(
		app.appCodec,
		runtime.NewKVStoreService(app.GetKey(ibctransfertypes.StoreKey)),
		noLegacyParams{},
		app.IBCKeeper.ChannelKeeper, // ICS4Wrapper
		app.IBCKeeper.ChannelKeeper,
		app.MsgServiceRouter(),
		app.AuthKeeper,
		app.BankKeeper,
		govModuleAddr,
	)

	var (
		transferStack   porttypes.IBCModule = ibctransfer.NewIBCModule(app.TransferKeeper)
		transferStackV2 ibcapi.IBCModule    = ibctransferv2.NewIBCModule(app.TransferKeeper)
	)
	app.IBCKeeper.SetRouter(porttypes.NewRouter().AddRoute(ibctransfertypes.ModuleName, transferStack))
	app.IBCKeeper.SetRouterV2(ibcapi.NewRouter().AddRoute(ibctransfertypes.PortID, transferStackV2))

	clientKeeper := app.IBCKeeper.ClientKeeper
	tmLightClientModule := ibctm.NewLightClientModule(app.appCodec, clientKeeper.GetStoreProvider())
	clientKeeper.AddRoute(ibctm.ModuleName, &tmLightClientModule)

	return app.RegisterModules(
		ibc.NewAppModule(app.IBCKeeper),
		ibctransfer.NewAppModule(app.TransferKeeper),
		ibctm.NewAppModule(tmLightClientModule),
	)
}

// ibcClientModules returns keeper-less IBC modules for the client side (codec, CLI).
func ibcClientModules(cdc codec.Codec) map[string]appmodule.AppModule {
	return map[string]appmodule.AppModule{
		ibcexported.ModuleName:      ibc.NewAppModule(&ibckeeper.Keeper{}),
		ibctransfertypes.ModuleName: ibctransfer.NewAppModule(ibctransferkeeper.Keeper{}),
		ibctm.ModuleName:            ibctm.NewAppModule(ibctm.NewLightClientModule(cdc, ibcclienttypes.StoreProvider{})),
	}
}

// GetIBCKeeper returns the IBC keeper.
func (app *App) GetIBCKeeper() *ibckeeper.Keeper {
	return app.IBCKeeper
}
