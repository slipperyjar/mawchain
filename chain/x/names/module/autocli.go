package names

import (
	autocliv1 "cosmossdk.io/api/cosmos/autocli/v1"

	"github.com/slipperyjar/degen-chain/chain/x/names/types"
)

// AutoCLIOptions implements autocli.HasAutoCLIConfig. `set-records` is hand-written
// (client/cli) and merged via EnhanceCustomCommand.
func (AppModule) AutoCLIOptions() *autocliv1.ModuleOptions {
	return &autocliv1.ModuleOptions{
		Query: &autocliv1.ServiceCommandDescriptor{
			Service: types.Query_serviceDesc.ServiceName,
			RpcCommandOptions: []*autocliv1.RpcCommandOptions{
				{RpcMethod: "Params", Use: "params", Short: "Show the x/names parameters"},
				{
					RpcMethod:      "Resolve",
					Use:            "resolve [name]",
					Short:          "Resolve a name (with or without the TLD) to its owner",
					PositionalArgs: []*autocliv1.PositionalArgDescriptor{{ProtoField: "name"}},
				},
				{
					RpcMethod:      "Reverse",
					Use:            "reverse [address]",
					Short:          "Show the primary name of an address",
					PositionalArgs: []*autocliv1.PositionalArgDescriptor{{ProtoField: "address"}},
				},
				{
					RpcMethod:      "NamesByOwner",
					Use:            "by-owner [owner]",
					Short:          "List the active and in-grace names of an owner",
					PositionalArgs: []*autocliv1.PositionalArgDescriptor{{ProtoField: "owner"}},
				},
				{
					RpcMethod:      "Price",
					Use:            "price [name] [years]",
					Short:          "Show the registration price of a name and whether it is available",
					PositionalArgs: []*autocliv1.PositionalArgDescriptor{{ProtoField: "name"}, {ProtoField: "years"}},
				},
			},
		},
		Tx: &autocliv1.ServiceCommandDescriptor{
			Service:              types.Msg_serviceDesc.ServiceName,
			EnhanceCustomCommand: true,
			RpcCommandOptions: []*autocliv1.RpcCommandOptions{
				{
					RpcMethod:      "Register",
					Use:            "register [name] [years]",
					Short:          "Register an available name (without the TLD); the price goes to the treasury",
					PositionalArgs: []*autocliv1.PositionalArgDescriptor{{ProtoField: "name"}, {ProtoField: "years"}},
				},
				{
					RpcMethod:      "Renew",
					Use:            "renew [name] [years]",
					Short:          "Extend a name (anyone while active, only the owner during grace)",
					PositionalArgs: []*autocliv1.PositionalArgDescriptor{{ProtoField: "name"}, {ProtoField: "years"}},
				},
				{
					RpcMethod:      "Transfer",
					Use:            "transfer [name] [to]",
					Short:          "Give a name to another address (records and primary flag are cleared)",
					PositionalArgs: []*autocliv1.PositionalArgDescriptor{{ProtoField: "name"}, {ProtoField: "to"}},
				},
				{
					RpcMethod:      "SetPrimary",
					Use:            "set-primary [name]",
					Short:          "Set your primary (reverse) name; pass \"\" to clear it",
					PositionalArgs: []*autocliv1.PositionalArgDescriptor{{ProtoField: "name"}},
				},
				{RpcMethod: "SetRecords", Skip: true},   // client/cli: one flag per record
				{RpcMethod: "UpdateParams", Skip: true}, // governance only
			},
		},
	}
}
