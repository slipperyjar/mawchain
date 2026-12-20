package amm

import (
	autocliv1 "cosmossdk.io/api/cosmos/autocli/v1"

	"github.com/slipperyjar/degen-chain/chain/x/amm/types"
)

// AutoCLIOptions implements autocli.HasAutoCLIConfig. `create-pool`, `swap-in` and `swap-out`
// are hand-written (client/cli: coins and routes) and merged in via EnhanceCustomCommand.
func (AppModule) AutoCLIOptions() *autocliv1.ModuleOptions {
	return &autocliv1.ModuleOptions{
		Query: &autocliv1.ServiceCommandDescriptor{
			Service: types.Query_serviceDesc.ServiceName,
			RpcCommandOptions: []*autocliv1.RpcCommandOptions{
				{RpcMethod: "Params", Use: "params", Short: "Show the x/amm parameters"},
				{
					RpcMethod:      "Pool",
					Use:            "pool [pool-id]",
					Short:          "Show a pool",
					PositionalArgs: []*autocliv1.PositionalArgDescriptor{{ProtoField: "pool_id"}},
				},
				{RpcMethod: "Pools", Use: "pools", Short: "List all pools"},
				{
					RpcMethod:      "PoolsByDenom",
					Use:            "pools-by-denom [denom]",
					Short:          "List the pools that trade a denom",
					PositionalArgs: []*autocliv1.PositionalArgDescriptor{{ProtoField: "denom"}},
				},
				{
					RpcMethod: "PoolByPair",
					Use:       "pool-by-pair [denom-a] [denom-b] [fee-bps]",
					Short:     "Show the pool of a pair and fee tier",
					PositionalArgs: []*autocliv1.PositionalArgDescriptor{
						{ProtoField: "denom_a"}, {ProtoField: "denom_b"}, {ProtoField: "fee_bps"},
					},
				},
				{
					RpcMethod: "QuoteExactIn",
					Use:       "quote-in [denom-in] [amount-in] [pool-id...]",
					Short:     "Simulate selling amount-in of denom-in through the pools in order",
					PositionalArgs: []*autocliv1.PositionalArgDescriptor{
						{ProtoField: "denom_in"}, {ProtoField: "amount_in"}, {ProtoField: "pool_ids", Varargs: true},
					},
				},
				{
					RpcMethod: "QuoteExactOut",
					Use:       "quote-out [denom-out] [amount-out] [pool-id...]",
					Short:     "Simulate buying amount-out of denom-out through the pools in order",
					PositionalArgs: []*autocliv1.PositionalArgDescriptor{
						{ProtoField: "denom_out"}, {ProtoField: "amount_out"}, {ProtoField: "pool_ids", Varargs: true},
					},
				},
			},
		},
		Tx: &autocliv1.ServiceCommandDescriptor{
			Service:              types.Msg_serviceDesc.ServiceName,
			EnhanceCustomCommand: true,
			RpcCommandOptions: []*autocliv1.RpcCommandOptions{
				{RpcMethod: "CreatePool", Skip: true},   // client/cli: coins
				{RpcMethod: "SwapExactIn", Skip: true},  // client/cli: --route
				{RpcMethod: "SwapExactOut", Skip: true}, // client/cli: --route
				{
					RpcMethod: "AddLiquidity",
					Use:       "add [pool-id] [max-amount0] [max-amount1] [min-shares]",
					Short:     "Deposit at most max-amount0 of denom0 and max-amount1 of denom1 (pool order) for LP shares",
					PositionalArgs: []*autocliv1.PositionalArgDescriptor{
						{ProtoField: "pool_id"}, {ProtoField: "max_a"}, {ProtoField: "max_b"}, {ProtoField: "min_shares"},
					},
				},
				{
					RpcMethod: "RemoveLiquidity",
					Use:       "remove [pool-id] [shares] [min-amount0] [min-amount1]",
					Short:     "Burn LP shares for both pool denoms (pool order)",
					PositionalArgs: []*autocliv1.PositionalArgDescriptor{
						{ProtoField: "pool_id"}, {ProtoField: "shares"}, {ProtoField: "min_a"}, {ProtoField: "min_b"},
					},
				},
				{RpcMethod: "UpdateParams", Skip: true}, // governance only
			},
		},
	}
}
