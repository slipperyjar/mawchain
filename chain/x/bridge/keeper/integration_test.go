package keeper_test

import (
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/slipperyjar/degen-chain/chain/x/bridge/types"
	tokentypes "github.com/slipperyjar/degen-chain/chain/x/token/types"
)

// gasCeilings are the gas limits the SDK seeds its cache with for x/bridge messages (packages/sdk
// src/gas.ts DEFAULT_GAS): the attester votes and the app withdrawal skip simulate, so a message
// above its ceiling here would run out of gas in production. The stand measured 172k for the
// minting vote, 88k for a signature and 162k for a withdrawal (DECISIONS.md, P14).
var gasCeilings = map[string]int64{
	"MsgSubmitInbound":     250_000,
	"MsgSubmitOutboundSig": 150_000,
	"MsgBridgeOut":         250_000,
}

// TestSignedTxRoundTrip runs a full round trip through signed transactions (ante handler, fees,
// gas, events in the tx result): two of three attesters vote a deposit in (the third is
// offline), the user withdraws half, two attesters sign and the outbound becomes SIGNED.
func TestSignedTxRoundTrip(t *testing.T) {
	f := setup(t, 1)
	user := f.users[0]
	ta := f.assetTA(t, evmChain, evmUSDC)
	denom := tokentypes.DenomFromTA(ta)
	amount := display(250, 6)
	tx := evmTx(42)

	maxGas := map[string]int64{}
	track := func(name string, used int64) {
		maxGas[name] = max(maxGas[name], used)
	}
	for i := 0; i < 2; i++ {
		res := f.DeliverTx(f.attesters[i], 300_000, f.inbound(i, evmChain, tx, 1, evmUSDC, amount, user.Address, 9))
		require.Zero(t, res.Code, res.Log)
		track("MsgSubmitInbound", res.GasUsed)
		if i == 1 {
			minted := typedEvents[*types.EventInboundMinted](t, res.Events)
			require.Len(t, minted, 1)
			require.Equal(t, denom, minted[0].Denom)
		}
	}
	require.Equal(t, amount, f.Balance(user.Address, denom))

	// A replay by the offline attester coming back fails in DeliverTx with the module error.
	res := f.DeliverTx(f.attesters[2], 300_000, f.inbound(2, evmChain, tx, 1, evmUSDC, amount, user.Address, 9))
	require.Equal(t, types.ErrAlreadyProcessed.ABCICode(), res.Code)
	require.Equal(t, types.ModuleName, res.Codespace)

	dest := types.EVMChecksum(seqBytes(0xd0, 20))
	res = f.DeliverTx(user, 300_000, &types.MsgBridgeOut{
		Sender: user.Address.String(), Ta: tokentypes.TAString(ta), Amount: display(125, 6), DestChain: evmChain, DestAddress: dest,
	})
	require.Zero(t, res.Code, res.Log)
	track("MsgBridgeOut", res.GasUsed)
	req := typedEvents[*types.EventOutboundRequested](t, res.Events)
	require.Len(t, req, 1)
	require.Equal(t, "1", req[0].OutboundId)
	require.Equal(t, display(125, 6), f.Balance(user.Address, denom))

	for _, i := range []int{0, 2} {
		res = f.DeliverTx(f.attesters[i], 300_000, &types.MsgSubmitOutboundSig{
			Attester: f.attesters[i].Address.String(), OutboundId: 1, Signature: f.sign(t, i, 1),
		})
		require.Zero(t, res.Code, res.Log)
		track("MsgSubmitOutboundSig", res.GasUsed)
	}
	signed := typedEvents[*types.EventOutboundSigned](t, res.Events)
	require.Len(t, signed, 1)
	require.Equal(t, dest, signed[0].DestAddress)

	// Limits exceeded through a tx: the module error reaches the client.
	res = f.DeliverTx(user, 300_000, &types.MsgBridgeOut{
		Sender: user.Address.String(), Ta: tokentypes.TAString(ta), Amount: display(10_001, 6), DestChain: evmChain, DestAddress: dest,
	})
	require.Equal(t, types.ErrLimitExceeded.ABCICode(), res.Code)
	f.CheckInvariants()

	for name, ceiling := range gasCeilings {
		t.Logf("%s: %d gas (ceiling %d)", name, maxGas[name], ceiling)
		require.NotZero(t, maxGas[name], "%s was not measured", name)
		require.LessOrEqual(t, maxGas[name], ceiling, "%s uses more gas than its ceiling", name)
	}
}
