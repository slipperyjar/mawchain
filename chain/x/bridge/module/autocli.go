package bridge

import (
	autocliv1 "cosmossdk.io/api/cosmos/autocli/v1"

	"github.com/slipperyjar/degen-chain/chain/x/bridge/types"
)

// AutoCLIOptions implements autocli.HasAutoCLIConfig.
func (AppModule) AutoCLIOptions() *autocliv1.ModuleOptions {
	return &autocliv1.ModuleOptions{
		Query: &autocliv1.ServiceCommandDescriptor{
			Service: types.Query_serviceDesc.ServiceName,
			RpcCommandOptions: []*autocliv1.RpcCommandOptions{
				{RpcMethod: "Params", Use: "params", Short: "Show the bridge parameters: attesters, chains, assets, pause flag"},
				{
					RpcMethod: "Inbound",
					Use:       "inbound [chain] [origin-tx-id] [event-index]",
					Short:     "Show a deposit event and its attester votes",
					PositionalArgs: []*autocliv1.PositionalArgDescriptor{
						{ProtoField: "chain"}, {ProtoField: "origin_tx_id"}, {ProtoField: "event_index"},
					},
				},
				{
					RpcMethod:      "Outbound",
					Use:            "outbound [id]",
					Short:          "Show a withdrawal, its signatures and the release payload",
					PositionalArgs: []*autocliv1.PositionalArgDescriptor{{ProtoField: "id"}},
				},
				{
					RpcMethod:      "PendingOutbound",
					Use:            "pending-outbound [chain]",
					Short:          "List withdrawals to a chain (--status OUTBOUND_STATUS_REQUESTED|OUTBOUND_STATUS_SIGNED)",
					PositionalArgs: []*autocliv1.PositionalArgDescriptor{{ProtoField: "chain"}},
				},
				{
					RpcMethod:      "Limits",
					Use:            "limits [ta]",
					Short:          "Show the limits and the used 24 h window of a bridged token",
					PositionalArgs: []*autocliv1.PositionalArgDescriptor{{ProtoField: "ta"}},
				},
				{RpcMethod: "Status", Use: "status", Short: "Show the pause flag and the backlog"},
			},
		},
		Tx: &autocliv1.ServiceCommandDescriptor{
			Service: types.Msg_serviceDesc.ServiceName,
			RpcCommandOptions: []*autocliv1.RpcCommandOptions{
				{
					RpcMethod: "SubmitInbound",
					Use:       "submit-inbound [chain] [origin-tx-id] [event-index] [origin-asset] [amount] [recipient] [deposit-nonce]",
					Short:     "Attester: vote on a deposit event",
					PositionalArgs: []*autocliv1.PositionalArgDescriptor{
						{ProtoField: "chain"}, {ProtoField: "origin_tx_id"}, {ProtoField: "event_index"},
						{ProtoField: "origin_asset"}, {ProtoField: "amount"}, {ProtoField: "recipient"}, {ProtoField: "deposit_nonce"},
					},
				},
				{
					RpcMethod: "BridgeOut",
					Use:       "bridge-out [ta] [amount] [dest-chain] [dest-address]",
					Short:     "Burn a bridged token and withdraw it to its origin network",
					PositionalArgs: []*autocliv1.PositionalArgDescriptor{
						{ProtoField: "ta"}, {ProtoField: "amount"}, {ProtoField: "dest_chain"}, {ProtoField: "dest_address"},
					},
				},
				{
					RpcMethod: "SubmitOutboundSig",
					Use:       "submit-outbound-sig [outbound-id] [signature-base64]",
					Short:     "Attester: submit a release signature",
					PositionalArgs: []*autocliv1.PositionalArgDescriptor{
						{ProtoField: "outbound_id"}, {ProtoField: "signature"},
					},
				},
				{
					RpcMethod:      "Pause",
					Use:            "pause [reason]",
					Short:          "Guardian: pause the bridge",
					PositionalArgs: []*autocliv1.PositionalArgDescriptor{{ProtoField: "reason"}},
				},
				{RpcMethod: "Unpause", Use: "unpause", Short: "Guardian: resume the bridge"},
				{RpcMethod: "UpdateBridgeParams", Skip: true}, // governance only
			},
		},
	}
}
