package amm

import (
	"cosmossdk.io/core/address"
	"cosmossdk.io/core/appmodule"
	"cosmossdk.io/core/store"
	"cosmossdk.io/depinject"
	"cosmossdk.io/depinject/appconfig"
	"github.com/cosmos/cosmos-sdk/codec"
	authtypes "github.com/cosmos/cosmos-sdk/x/auth/types"

	"github.com/slipperyjar/degen-chain/chain/x/amm/keeper"
	"github.com/slipperyjar/degen-chain/chain/x/amm/types"
)

func init() {
	appconfig.Register(&types.Module{}, appconfig.Provide(ProvideModule))
}

// ModuleInputs are the depinject inputs of x/amm.
type ModuleInputs struct {
	depinject.In

	Config       *types.Module
	StoreService store.KVStoreService
	Cdc          codec.Codec
	AddressCodec address.Codec

	AuthKeeper  types.AccountKeeper
	BankKeeper  types.BankKeeper
	TokenKeeper types.TokenKeeper
}

// ModuleOutputs are the depinject outputs of x/amm.
type ModuleOutputs struct {
	depinject.Out

	AMMKeeper keeper.Keeper
	Module    appmodule.AppModule
}

// ProvideModule builds the keeper and the AppModule.
func ProvideModule(in ModuleInputs) ModuleOutputs {
	authority := authtypes.NewModuleAddress(types.GovModuleName)
	if in.Config.Authority != "" {
		authority = authtypes.NewModuleAddressOrBech32Address(in.Config.Authority)
	}
	k := keeper.NewKeeper(in.Cdc, in.StoreService, in.AddressCodec, authority, in.AuthKeeper, in.BankKeeper, in.TokenKeeper)
	return ModuleOutputs{AMMKeeper: k, Module: NewAppModule(in.Cdc, k)}
}
