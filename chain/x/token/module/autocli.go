package token

import (
	autocliv1 "cosmossdk.io/api/cosmos/autocli/v1"

	"github.com/slipperyjar/degen-chain/chain/x/token/types"
)

// AutoCLIOptions implements autocli.HasAutoCLIConfig. `create`, `update-metadata` and
// `derive-ta` are hand-written (client/cli) and merged in via EnhanceCustomCommand.
func (AppModule) AutoCLIOptions() *autocliv1.ModuleOptions {
	return &autocliv1.ModuleOptions{
		Query: &autocliv1.ServiceCommandDescriptor{
			Service:              types.Query_serviceDesc.ServiceName,
			EnhanceCustomCommand: true,
			RpcCommandOptions: []*autocliv1.RpcCommandOptions{
				{
					RpcMethod: "Params",
					Use:       "params",
					Short:     "Show the x/token parameters",
				},
				{
					RpcMethod:      "Token",
					Use:            "show [ta|denom]",
					Short:          "Show a token by Token Address or denom (t/{TA}, ibc/{HASH})",
					PositionalArgs: []*autocliv1.PositionalArgDescriptor{{ProtoField: "id"}},
				},
				{
					RpcMethod: "Tokens",
					Use:       "list",
					Short:     "List all tokens",
				},
				{
					RpcMethod:      "TokensByCreator",
					Use:            "by-creator [creator]",
					Short:          "List the tokens created by an address",
					PositionalArgs: []*autocliv1.PositionalArgDescriptor{{ProtoField: "creator"}},
				},
			},
		},
		Tx: &autocliv1.ServiceCommandDescriptor{
			Service:              types.Msg_serviceDesc.ServiceName,
			EnhanceCustomCommand: true,
			RpcCommandOptions: []*autocliv1.RpcCommandOptions{
				{RpcMethod: "CreateToken", Skip: true},    // client/cli: random salt, metadata flags
				{RpcMethod: "UpdateMetadata", Skip: true}, // client/cli: metadata flags
				{
					RpcMethod: "RenounceAdmin",
					Use:       "renounce-admin [ta] [metadata|mint]",
					Short:     "Give up the metadata or mint admin right of a token (irreversible)",
					PositionalArgs: []*autocliv1.PositionalArgDescriptor{
						{ProtoField: "ta"}, {ProtoField: "kind"},
					},
				},
				{
					RpcMethod: "Mint",
					Use:       "mint [ta] [amount]",
					Short:     "Mint base units of a mintable token (mint admin only; --recipient defaults to the signer)",
					PositionalArgs: []*autocliv1.PositionalArgDescriptor{
						{ProtoField: "ta"}, {ProtoField: "amount"},
					},
				},
				{
					RpcMethod: "Burn",
					Use:       "burn [ta] [amount]",
					Short:     "Burn base units of a token from the signer's balance",
					PositionalArgs: []*autocliv1.PositionalArgDescriptor{
						{ProtoField: "ta"}, {ProtoField: "amount"},
					},
				},
				{
					RpcMethod:   "RegisterExternal",
					Use:         "register-external [denom] [symbol] [name] [decimals]",
					Short:       "Submit a governance proposal that registers an external (IBC) denom",
					GovProposal: true,
					PositionalArgs: []*autocliv1.PositionalArgDescriptor{
						{ProtoField: "denom"}, {ProtoField: "symbol"}, {ProtoField: "name"}, {ProtoField: "decimals"},
					},
					// --metadata belongs to the gov proposal; the token metadata gets its own flag.
					FlagOptions: map[string]*autocliv1.FlagOptions{
						"metadata": {Name: "token-metadata", Usage: "token metadata as JSON, e.g. {\"description\":\"…\"}"},
					},
				},
				{RpcMethod: "UpdateParams", Skip: true}, // governance only
			},
		},
	}
}
