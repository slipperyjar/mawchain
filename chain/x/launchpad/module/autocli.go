package launchpad

import (
	autocliv1 "cosmossdk.io/api/cosmos/autocli/v1"

	"github.com/slipperyjar/degen-chain/chain/x/launchpad/types"
)

// AutoCLIOptions implements autocli.HasAutoCLIConfig. `create` is hand-written (client/cli: salt
// search for the TA suffix, metadata flags) and merged in via EnhanceCustomCommand.
func (AppModule) AutoCLIOptions() *autocliv1.ModuleOptions {
	return &autocliv1.ModuleOptions{
		Query: &autocliv1.ServiceCommandDescriptor{
			Service: types.Query_serviceDesc.ServiceName,
			RpcCommandOptions: []*autocliv1.RpcCommandOptions{
				{RpcMethod: "Params", Use: "params", Short: "Show the x/launchpad parameters"},
				{
					RpcMethod:      "Curve",
					Use:            "curve [ta|denom]",
					Short:          "Show the curve of a launchpad token with its progress",
					PositionalArgs: []*autocliv1.PositionalArgDescriptor{{ProtoField: "id"}},
				},
				{
					RpcMethod: "Curves",
					Use:       "curves",
					Short:     "List curves (--filter CURVE_FILTER_ACTIVE|CURVE_FILTER_COMPLETE)",
				},
				{
					RpcMethod:      "CurvesByCreator",
					Use:            "by-creator [creator]",
					Short:          "List the curves created by an address",
					PositionalArgs: []*autocliv1.PositionalArgDescriptor{{ProtoField: "creator"}},
				},
				{
					RpcMethod:      "QuoteBuy",
					Use:            "quote-buy [ta] [quote-in]",
					Short:          "Simulate a buy that spends at most quote-in (fee included)",
					PositionalArgs: []*autocliv1.PositionalArgDescriptor{{ProtoField: "ta"}, {ProtoField: "quote_in"}},
				},
				{
					RpcMethod:      "QuoteSell",
					Use:            "quote-sell [ta] [tokens-in]",
					Short:          "Simulate selling tokens-in base units back to the curve",
					PositionalArgs: []*autocliv1.PositionalArgDescriptor{{ProtoField: "ta"}, {ProtoField: "tokens_in"}},
				},
			},
		},
		Tx: &autocliv1.ServiceCommandDescriptor{
			Service:              types.Msg_serviceDesc.ServiceName,
			EnhanceCustomCommand: true,
			RpcCommandOptions: []*autocliv1.RpcCommandOptions{
				{RpcMethod: "Create", Skip: true}, // client/cli: salt search, metadata flags
				{
					RpcMethod: "Buy",
					Use:       "buy [ta] [quote-in] [min-tokens-out]",
					Short:     "Buy from a curve for at most quote-in base units of the native coin (fee included)",
					PositionalArgs: []*autocliv1.PositionalArgDescriptor{
						{ProtoField: "ta"}, {ProtoField: "quote_in"}, {ProtoField: "min_tokens_out"},
					},
				},
				{
					RpcMethod: "Sell",
					Use:       "sell [ta] [tokens-in] [min-quote-out]",
					Short:     "Sell tokens-in base units back to a curve",
					PositionalArgs: []*autocliv1.PositionalArgDescriptor{
						{ProtoField: "ta"}, {ProtoField: "tokens_in"}, {ProtoField: "min_quote_out"},
					},
				},
				{
					RpcMethod:      "ClaimCreatorFees",
					Use:            "claim-creator-fees [ta]",
					Short:          "Withdraw the accrued creator fees of your coin",
					PositionalArgs: []*autocliv1.PositionalArgDescriptor{{ProtoField: "ta"}},
				},
				{RpcMethod: "UpdateParams", Skip: true}, // governance only
			},
		},
	}
}
