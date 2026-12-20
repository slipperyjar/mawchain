package nftlaunch

import (
	autocliv1 "cosmossdk.io/api/cosmos/autocli/v1"

	"github.com/slipperyjar/degen-chain/chain/x/nftlaunch/types"
)

// AutoCLIOptions implements autocli.HasAutoCLIConfig. `create-collection`, `update-phases`,
// `mint` and the offline helpers are hand-written (client/cli) and merged via EnhanceCustomCommand.
func (AppModule) AutoCLIOptions() *autocliv1.ModuleOptions {
	return &autocliv1.ModuleOptions{
		Query: &autocliv1.ServiceCommandDescriptor{
			Service:              types.Query_serviceDesc.ServiceName,
			EnhanceCustomCommand: true,
			RpcCommandOptions: []*autocliv1.RpcCommandOptions{
				{RpcMethod: "Params", Use: "params", Short: "Show the x/nftlaunch parameters"},
				{
					RpcMethod:      "Collection",
					Use:            "collection [address]",
					Short:          "Show a collection, its active phase and reveal state",
					PositionalArgs: []*autocliv1.PositionalArgDescriptor{{ProtoField: "address"}},
				},
				{RpcMethod: "Collections", Use: "collections", Short: "List all collections"},
				{
					RpcMethod:      "CollectionsByCreator",
					Use:            "by-creator [creator]",
					Short:          "List the collections created by an address",
					PositionalArgs: []*autocliv1.PositionalArgDescriptor{{ProtoField: "creator"}},
				},
				{
					RpcMethod: "MintedBy",
					Use:       "minted-by [collection] [phase-index] [address]",
					Short:     "Show how many NFTs an address minted in a phase",
					PositionalArgs: []*autocliv1.PositionalArgDescriptor{
						{ProtoField: "collection"}, {ProtoField: "phase_index"}, {ProtoField: "address"},
					},
				},
				{
					RpcMethod:      "TokenURI",
					Use:            "token-uri [collection] [id]",
					Short:          "Show the metadata URI of an NFT",
					PositionalArgs: []*autocliv1.PositionalArgDescriptor{{ProtoField: "collection"}, {ProtoField: "id"}},
				},
			},
		},
		Tx: &autocliv1.ServiceCommandDescriptor{
			Service:              types.Msg_serviceDesc.ServiceName,
			EnhanceCustomCommand: true,
			RpcCommandOptions: []*autocliv1.RpcCommandOptions{
				{RpcMethod: "CreateCollection", Skip: true}, // client/cli: JSON spec, random salt
				{RpcMethod: "UpdatePhases", Skip: true},     // client/cli: JSON phases
				{RpcMethod: "Mint", Skip: true},             // client/cli: allowlist proof
				{
					RpcMethod: "AdminMint",
					Use:       "admin-mint [collection] [recipient...]",
					Short:     "Mint one NFT to each recipient for free (creator of an admin_mint collection)",
					PositionalArgs: []*autocliv1.PositionalArgDescriptor{
						{ProtoField: "collection"}, {ProtoField: "recipients", Varargs: true},
					},
				},
				{
					RpcMethod:      "Reveal",
					Use:            "reveal [collection] [base-uri]",
					Short:          "Set the base URI (token_uri = base_uri + id + .json) until the metadata is frozen",
					PositionalArgs: []*autocliv1.PositionalArgDescriptor{{ProtoField: "collection"}, {ProtoField: "base_uri"}},
				},
				{
					RpcMethod:      "FreezeMetadata",
					Use:            "freeze-metadata [collection]",
					Short:          "Make the collection metadata immutable (irreversible)",
					PositionalArgs: []*autocliv1.PositionalArgDescriptor{{ProtoField: "collection"}},
				},
				{
					RpcMethod:      "WithdrawProceeds",
					Use:            "withdraw-proceeds [collection]",
					Short:          "Send the collected mint proceeds to the creator",
					PositionalArgs: []*autocliv1.PositionalArgDescriptor{{ProtoField: "collection"}},
				},
				{RpcMethod: "UpdateParams", Skip: true}, // governance only
			},
		},
	}
}
