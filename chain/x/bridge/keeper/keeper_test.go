package keeper_test

import (
	"crypto/ed25519"
	"testing"
	"time"

	sdkmath "cosmossdk.io/math"
	"github.com/stretchr/testify/require"

	"github.com/slipperyjar/degen-chain/chain/x/bridge/keeper"
	"github.com/slipperyjar/degen-chain/chain/x/bridge/types"
	tokenkeeper "github.com/slipperyjar/degen-chain/chain/x/token/keeper"
	tokentypes "github.com/slipperyjar/degen-chain/chain/x/token/types"
)

func TestAssetRegistrationCreatesWrappedTokens(t *testing.T) {
	f := setup(t, 1)
	p := f.currentParams(t)
	require.Len(t, p.Assets, 4)
	for _, a := range p.Assets {
		ta, err := tokentypes.ParseTA(a.Ta)
		require.NoError(t, err)
		require.Equal(t, types.WrappedTA(a.OriginChain, a.OriginAddress), ta)
		token, err := f.TokenKeeper.GetToken(f.Ctx(), ta)
		require.NoError(t, err)
		require.Equal(t, tokentypes.ORIGIN_BRIDGE, token.Origin)
		require.Equal(t, types.BridgeModuleAddress().String(), token.MintAdmin)
		require.Equal(t, f.gov, token.MetadataAdmin)
		require.Equal(t, a.Decimals, token.Decimals)
		require.Equal(t, a.OriginChain, token.OriginChain)
		require.Equal(t, a.OriginAddress, token.OriginAddress)
		require.True(t, token.TotalSupply.IsZero())
	}
	f.checkInvariants(t)
}

func TestParamsValidation(t *testing.T) {
	f := setup(t, 1)
	update := func(mut func(*types.Params)) error {
		p := f.currentParams(t)
		mut(&p)
		_, err := f.msg.UpdateBridgeParams(f.Ctx(), &types.MsgUpdateBridgeParams{Authority: f.gov, Params: p})
		return err
	}
	cases := map[string]func(*types.Params){
		"threshold 1 of 3 is not a majority": func(p *types.Params) { p.Threshold = 1 },
		"threshold above attesters":          func(p *types.Params) { p.Threshold = 4 },
		"duplicate evm signer":               func(p *types.Params) { p.Attesters[1].EvmSigner = p.Attesters[0].EvmSigner },
		"lowercase evm signer": func(p *types.Params) {
			p.Attesters[0].EvmSigner = "0x" + p.Attesters[0].EvmSigner[2:12] + "abcdefabcdefabcdefabcdefabcdefab"
		},
		"bad solana signer":      func(p *types.Params) { p.Attesters[0].SolanaSigner = "0OIl" },
		"remove an asset":        func(p *types.Params) { p.Assets = p.Assets[1:] },
		"change decimals":        func(p *types.Params) { p.Assets[0].Decimals = 9 },
		"change symbol":          func(p *types.Params) { p.Assets[1].Symbol = "USDT" },
		"wrong ta":               func(p *types.Params) { p.Assets[0].Ta = p.Assets[1].Ta },
		"min above max":          func(p *types.Params) { p.Assets[1].MinAmount = p.Assets[1].MaxPerTx.AddRaw(1) },
		"max above daily":        func(p *types.Params) { p.Assets[1].MaxPerTx = p.Assets[1].DailyLimit.AddRaw(1) },
		"solana confirmations":   func(p *types.Params) { p.Chains[1].Confirmations = 32 },
		"evm without chain id":   func(p *types.Params) { p.Chains[0].EvmChainId = 0 },
		"asset on unknown chain": func(p *types.Params) { p.Assets[0].OriginChain = "nowhere" },
	}
	for name, mut := range cases {
		t.Run(name, func(t *testing.T) {
			require.ErrorIs(t, update(mut), types.ErrInvalidParams)
		})
	}
	_, err := f.msg.UpdateBridgeParams(f.Ctx(), &types.MsgUpdateBridgeParams{Authority: f.users0(t), Params: f.currentParams(t)})
	require.ErrorIs(t, err, types.ErrUnauthorized)

	// Allowed: disable an asset, tune limits, rotate an attester key, add an asset.
	require.NoError(t, update(func(p *types.Params) {
		p.Assets[0].Enabled = false
		p.Assets[1].DailyLimit = p.Assets[1].DailyLimit.MulRaw(2)
		p.Attesters[2].EvmSigner = newAttesterKeys("rotated").evmAddr()
		p.Assets = append(p.Assets, asset(evmChain, types.EVMChecksum(seqBytes(0x20, 20)), "WETH", "Wrapped Ether", 18,
			sdkmath.OneInt(), sdkmath.NewInt(10), sdkmath.NewInt(100)))
	}))
	p := f.currentParams(t)
	require.NotEmpty(t, p.Assets[4].Ta)
	f.checkInvariants(t)
}

func (f *fixture) users0(t testing.TB) string {
	t.Helper()
	require.NotEmpty(t, f.users)
	return f.users[0].Address.String()
}

func TestInboundThresholdMintsOnce(t *testing.T) {
	f := setup(t, 1)
	user := f.users[0].Address
	ta := f.assetTA(t, evmChain, types.EVMNativeAsset)
	amount := display(2, 18)
	tx := evmTx(1)

	res, err := f.msg.SubmitInbound(f.Ctx(), f.inbound(0, evmChain, tx, 3, types.EVMNativeAsset, amount, user, 7))
	require.NoError(t, err)
	require.Equal(t, types.INBOUND_STATUS_PENDING, res.Status)
	require.EqualValues(t, 1, res.Votes)
	require.True(t, f.Balance(user, tokentypes.DenomFromTA(ta)).IsZero())

	_, err = f.msg.SubmitInbound(f.Ctx(), f.inbound(0, evmChain, tx, 3, types.EVMNativeAsset, amount, user, 7))
	require.ErrorIs(t, err, types.ErrDuplicateVote)

	ctx := f.Ctx()
	res, err = f.msg.SubmitInbound(ctx, f.inbound(1, evmChain, tx, 3, types.EVMNativeAsset, amount, user, 7))
	require.NoError(t, err)
	require.Equal(t, types.INBOUND_STATUS_MINTED, res.Status)
	require.EqualValues(t, 2, res.Votes)
	require.Equal(t, amount, f.Balance(user, tokentypes.DenomFromTA(ta)))
	minted := typedEvents[*types.EventInboundMinted](t, ctxEvents(ctx))
	require.Len(t, minted, 1)
	require.Equal(t, user.String(), minted[0].Recipient)
	require.Equal(t, amount.String(), minted[0].Amount)
	require.EqualValues(t, 3, minted[0].EventIndex)

	// The third attester's late vote and any replay are refused: processed forever.
	_, err = f.msg.SubmitInbound(f.Ctx(), f.inbound(2, evmChain, tx, 3, types.EVMNativeAsset, amount, user, 7))
	require.ErrorIs(t, err, types.ErrAlreadyProcessed)
	require.Equal(t, amount, f.Balance(user, tokentypes.DenomFromTA(ta)))

	q, err := f.query.Inbound(f.Ctx(), &types.QueryInboundRequest{Chain: evmChain, OriginTxId: tx, EventIndex: 3})
	require.NoError(t, err)
	require.Equal(t, types.INBOUND_STATUS_MINTED, q.Inbound.Status)
	require.EqualValues(t, 2, q.Votes)
	require.EqualValues(t, 2, q.Threshold)
	// The same tx with another event index is a different deposit.
	res = f.deposit(t, evmChain, tx, types.EVMNativeAsset, amount, user, 8)
	require.Equal(t, types.INBOUND_STATUS_MINTED, res.Status)
	f.checkInvariants(t)
}

func TestInboundRejects(t *testing.T) {
	f := setup(t, 1)
	user := f.users[0].Address
	amt := display(1, 6)
	cases := map[string]struct {
		msg  *types.MsgSubmitInbound
		want error
	}{
		"not an attester": {func() *types.MsgSubmitInbound {
			m := f.inbound(0, evmChain, evmTx(1), 0, evmUSDC, amt, user, 1)
			m.Attester = user.String()
			return m
		}(), types.ErrNotAttester},
		"unknown chain":      {f.inbound(0, "nowhere", evmTx(1), 0, evmUSDC, amt, user, 1), types.ErrUnknownChain},
		"unknown asset":      {f.inbound(0, evmChain, evmTx(1), 0, types.EVMChecksum(seqBytes(0x99, 20)), amt, user, 1), types.ErrUnknownAsset},
		"uppercase tx hash":  {f.inbound(0, evmChain, "0x"+evmTx(1)[2:10]+"ABCDEF"+evmTx(1)[16:], 0, evmUSDC, amt, user, 1), types.ErrInvalidOriginTx},
		"evm hash on solana": {f.inbound(0, solChain, evmTx(1), 0, solUSDC, amt, user, 1), types.ErrInvalidOriginTx},
		"zero amount":        {f.inbound(0, evmChain, evmTx(1), 0, evmUSDC, sdkmath.ZeroInt(), user, 1), types.ErrInvalidAmount},
		"module recipient":   {f.inbound(0, evmChain, evmTx(1), 0, evmUSDC, amt, types.BridgeModuleAddress(), 1), types.ErrInvalidRecipient},
		"token address recipient": {func() *types.MsgSubmitInbound {
			m := f.inbound(0, evmChain, evmTx(1), 0, evmUSDC, amt, user, 1)
			m.Recipient = f.currentParams(t).Assets[0].Ta
			return m
		}(), types.ErrInvalidRecipient},
	}
	for name, c := range cases {
		t.Run(name, func(t *testing.T) {
			_, err := f.msg.SubmitInbound(f.Ctx(), c.msg)
			require.ErrorIs(t, err, c.want)
		})
	}
}

func TestInboundConflictNeedsThresholdIdenticalVotes(t *testing.T) {
	f := setup(t, 1)
	user := f.users[0].Address
	ta := f.assetTA(t, solChain, solUSDC)
	tx := solTx(1)

	_, err := f.msg.SubmitInbound(f.Ctx(), f.inbound(0, solChain, tx, 0, solUSDC, display(5, 6), user, 1))
	require.NoError(t, err)
	ctx := f.Ctx()
	res, err := f.msg.SubmitInbound(ctx, f.inbound(1, solChain, tx, 0, solUSDC, display(500, 6), user, 1))
	require.NoError(t, err)
	require.Equal(t, types.INBOUND_STATUS_PENDING, res.Status)
	require.EqualValues(t, 1, res.Votes)
	conflicts := typedEvents[*types.EventInboundConflict](t, ctxEvents(ctx))
	require.Len(t, conflicts, 1)
	require.Len(t, conflicts[0].Hashes, 2)
	require.True(t, f.Balance(user, tokentypes.DenomFromTA(ta)).IsZero())

	// The third attester agrees with the first: that payload mints.
	res, err = f.msg.SubmitInbound(f.Ctx(), f.inbound(2, solChain, tx, 0, solUSDC, display(5, 6), user, 1))
	require.NoError(t, err)
	require.Equal(t, types.INBOUND_STATUS_MINTED, res.Status)
	require.Equal(t, display(5, 6), f.Balance(user, tokentypes.DenomFromTA(ta)))
	f.checkInvariants(t)
}

func TestPauseStopsEverythingButUnpause(t *testing.T) {
	f := setup(t, 1)
	user := f.users[0].Address
	ta := f.assetTA(t, evmChain, evmUSDC)
	f.deposit(t, evmChain, evmTx(1), evmUSDC, display(100, 6), user, 1)
	out, err := f.msg.BridgeOut(f.Ctx(), &types.MsgBridgeOut{Sender: user.String(), Ta: tokentypes.TAString(ta), Amount: display(10, 6), DestChain: evmChain, DestAddress: evmUSDC})
	require.NoError(t, err)

	_, err = f.msg.Pause(f.Ctx(), &types.MsgPause{Guardian: user.String(), Reason: "test"})
	require.ErrorIs(t, err, types.ErrUnauthorized)
	_, err = f.msg.Pause(f.Ctx(), &types.MsgPause{Guardian: f.guardian.Address.String(), Reason: "bad\u202ereason"})
	require.ErrorIs(t, err, types.ErrInvalidParams)
	ctx := f.Ctx()
	_, err = f.msg.Pause(ctx, &types.MsgPause{Guardian: f.guardian.Address.String(), Reason: "reconciliation mismatch"})
	require.NoError(t, err)
	require.Len(t, typedEvents[*types.EventBridgePaused](t, ctxEvents(ctx)), 1)

	_, err = f.msg.SubmitInbound(f.Ctx(), f.inbound(0, evmChain, evmTx(2), 0, evmUSDC, display(1, 6), user, 2))
	require.ErrorIs(t, err, types.ErrBridgePaused)
	_, err = f.msg.BridgeOut(f.Ctx(), &types.MsgBridgeOut{Sender: user.String(), Ta: tokentypes.TAString(ta), Amount: display(10, 6), DestChain: evmChain, DestAddress: evmUSDC})
	require.ErrorIs(t, err, types.ErrBridgePaused)
	_, err = f.msg.SubmitOutboundSig(f.Ctx(), &types.MsgSubmitOutboundSig{Attester: f.attesters[0].Address.String(), OutboundId: out.OutboundId, Signature: f.sign(t, 0, out.OutboundId)})
	require.ErrorIs(t, err, types.ErrBridgePaused)
	_, err = f.msg.Pause(f.Ctx(), &types.MsgPause{Guardian: f.guardian.Address.String()})
	require.ErrorIs(t, err, types.ErrBridgePaused)

	status, err := f.query.Status(f.Ctx(), &types.QueryStatusRequest{})
	require.NoError(t, err)
	require.True(t, status.Paused)
	require.EqualValues(t, 1, status.RequestedOutbound)

	_, err = f.msg.Unpause(f.Ctx(), &types.MsgUnpause{Guardian: user.String()})
	require.ErrorIs(t, err, types.ErrUnauthorized)
	_, err = f.msg.Unpause(f.Ctx(), &types.MsgUnpause{Guardian: f.guardian.Address.String()})
	require.NoError(t, err)
	_, err = f.msg.Unpause(f.Ctx(), &types.MsgUnpause{Guardian: f.guardian.Address.String()})
	require.ErrorIs(t, err, types.ErrNotPaused)
	_, err = f.msg.SubmitOutboundSig(f.Ctx(), &types.MsgSubmitOutboundSig{Attester: f.attesters[0].Address.String(), OutboundId: out.OutboundId, Signature: f.sign(t, 0, out.OutboundId)})
	require.NoError(t, err)
}

func TestBridgeOutChecks(t *testing.T) {
	f := setup(t, 1)
	user := f.users[0].Address
	usdc := tokentypes.TAString(f.assetTA(t, evmChain, evmUSDC))
	sol := tokentypes.TAString(f.assetTA(t, solChain, types.SolanaNativeAsset))
	f.deposit(t, evmChain, evmTx(1), evmUSDC, display(20_000, 6), user, 1)
	f.deposit(t, solChain, solTx(1), types.SolanaNativeAsset, display(50, 9), user, 1)
	recipientEVM := types.EVMChecksum(seqBytes(0xc0, 20))
	recipientSol := f.keys[0].solAddr()
	out := func(ta string, amount sdkmath.Int, chain, dest string) error {
		_, err := f.msg.BridgeOut(f.Ctx(), &types.MsgBridgeOut{Sender: user.String(), Ta: ta, Amount: amount, DestChain: chain, DestAddress: dest})
		return err
	}
	require.ErrorIs(t, out(usdc, sdkmath.NewInt(999_999), evmChain, recipientEVM), types.ErrAmountTooSmall)
	require.ErrorIs(t, out(usdc, display(10_001, 6), evmChain, recipientEVM), types.ErrLimitExceeded)
	require.ErrorIs(t, out(usdc, display(1, 6), solChain, recipientSol), types.ErrWrongChain)
	require.ErrorIs(t, out(usdc, display(1, 6), evmChain, "0x"+recipientEVM[2:]+"0"), types.ErrInvalidDestAddress)
	lower := "0x" + string([]byte(recipientEVM[2:]))
	require.ErrorIs(t, out(usdc, display(1, 6), evmChain, toLower(lower)), types.ErrInvalidDestAddress)
	require.ErrorIs(t, out(usdc, display(1, 6), evmChain, types.EVMNativeAsset), types.ErrInvalidDestAddress)
	require.ErrorIs(t, out(sol, display(1, 9), solChain, recipientEVM), types.ErrInvalidDestAddress)
	require.ErrorIs(t, out(sol, display(1, 9), solChain, types.SolanaNativeAsset), types.ErrInvalidDestAddress)
	// ETH: 10^6 wei is below the 0.001 ETH minimum.
	require.ErrorIs(t, out(f.currentParams(t).Assets[0].Ta, display(1, 6), evmChain, recipientEVM), types.ErrAmountTooSmall)
	require.ErrorIs(t, out(usdc, display(30_001, 6), evmChain, recipientEVM), types.ErrLimitExceeded)

	// Happy path: burn, event, outbound state; a TA or its denom both work.
	supplyBefore := f.BankKeeper.GetSupply(f.Ctx(), "t/"+usdc).Amount
	ctx := f.Ctx()
	res, err := f.msg.BridgeOut(ctx, &types.MsgBridgeOut{Sender: user.String(), Ta: "t/" + usdc, Amount: display(10_000, 6), DestChain: evmChain, DestAddress: recipientEVM})
	require.NoError(t, err)
	require.EqualValues(t, 1, res.OutboundId)
	require.Equal(t, supplyBefore.Sub(display(10_000, 6)), f.BankKeeper.GetSupply(f.Ctx(), "t/"+usdc).Amount)
	ev := typedEvents[*types.EventOutboundRequested](t, ctxEvents(ctx))
	require.Len(t, ev, 1)
	require.Equal(t, "1", ev[0].OutboundId)
	require.Equal(t, recipientEVM, ev[0].DestAddress)
	require.Equal(t, evmUSDC, ev[0].OriginAsset)
	res, err = f.msg.BridgeOut(f.Ctx(), &types.MsgBridgeOut{Sender: user.String(), Ta: sol, Amount: display(1, 9), DestChain: solChain, DestAddress: recipientSol})
	require.NoError(t, err)
	require.EqualValues(t, 2, res.OutboundId)

	// The rolling window counts the 20 000 minted and 10 000 burned: 20 000 left of 50 000.
	lim, err := f.query.Limits(f.Ctx(), &types.QueryLimitsRequest{Ta: usdc})
	require.NoError(t, err)
	require.Equal(t, display(30_000, 6), lim.Used)
	require.Equal(t, display(20_000, 6), lim.Remaining)
	require.Equal(t, display(20_000, 6), lim.Totals.Minted)
	require.Equal(t, display(10_000, 6), lim.Totals.Burned)
	require.Equal(t, display(10_000, 6), lim.Supply)
	require.False(t, lim.NextRelease.IsZero())

	pending, err := f.query.PendingOutbound(f.Ctx(), &types.QueryPendingOutboundRequest{Chain: evmChain})
	require.NoError(t, err)
	require.Len(t, pending.Outbounds, 1)
	require.EqualValues(t, 1, pending.Outbounds[0].Id)
	f.checkInvariants(t)
}

func toLower(s string) string {
	b := []byte(s)
	for i, c := range b {
		if c >= 'A' && c <= 'F' {
			b[i] = c + 'a' - 'A'
		}
	}
	return string(b)
}

func TestRollingWindowAndQueue(t *testing.T) {
	f := setup(t, 2)
	alice, bob := f.users[0].Address, f.users[1].Address
	ta := f.assetTA(t, evmChain, evmUSDC)
	denom := tokentypes.DenomFromTA(ta)

	// 50 000 daily limit: 30 000 + 15 000 mint, the next 10 000 deposit queues.
	f.deposit(t, evmChain, evmTx(1), evmUSDC, display(30_000, 6), alice, 1)
	f.AdvanceTime(6 * time.Hour)
	f.NextBlock()
	f.deposit(t, evmChain, evmTx(2), evmUSDC, display(15_000, 6), alice, 2)
	ctx := f.Ctx()
	var res *types.MsgSubmitInboundResponse
	for i := 0; i < 2; i++ {
		var err error
		res, err = f.msg.SubmitInbound(ctx, f.inbound(i, evmChain, evmTx(3), 0, evmUSDC, display(10_000, 6), bob, 3))
		require.NoError(t, err)
	}
	require.Equal(t, types.INBOUND_STATUS_QUEUED, res.Status)
	require.Len(t, typedEvents[*types.EventInboundQueued](t, ctxEvents(ctx)), 1)
	require.True(t, f.Balance(bob, denom).IsZero())
	_, err := f.msg.SubmitInbound(f.Ctx(), f.inbound(2, evmChain, evmTx(3), 0, evmUSDC, display(10_000, 6), bob, 3))
	require.ErrorIs(t, err, types.ErrAlreadyProcessed)
	// Outbound burns obey the same window.
	_, err = f.msg.BridgeOut(f.Ctx(), &types.MsgBridgeOut{Sender: alice.String(), Ta: tokentypes.TAString(ta), Amount: display(6_000, 6), DestChain: evmChain, DestAddress: types.EVMChecksum(seqBytes(0xc0, 20))})
	require.ErrorIs(t, err, types.ErrLimitExceeded)

	// Still inside 24 h of the first deposit: the queue waits.
	f.AdvanceTime(17 * time.Hour)
	f.NextBlock()
	require.True(t, f.Balance(bob, denom).IsZero())
	st, err := f.query.Status(f.Ctx(), &types.QueryStatusRequest{})
	require.NoError(t, err)
	require.EqualValues(t, 1, st.QueuedInbound)

	// 24 h after the first deposit its 30 000 leaves the window: the end blocker mints.
	f.AdvanceTime(time.Hour)
	f.NextBlock()
	require.Equal(t, display(10_000, 6), f.Balance(bob, denom))
	q, err := f.query.Inbound(f.Ctx(), &types.QueryInboundRequest{Chain: evmChain, OriginTxId: evmTx(3)})
	require.NoError(t, err)
	require.Equal(t, types.INBOUND_STATUS_MINTED, q.Inbound.Status)
	st, err = f.query.Status(f.Ctx(), &types.QueryStatusRequest{})
	require.NoError(t, err)
	require.Zero(t, st.QueuedInbound)
	lim, err := f.query.Limits(f.Ctx(), &types.QueryLimitsRequest{Ta: tokentypes.TAString(ta)})
	require.NoError(t, err)
	require.Equal(t, display(25_000, 6), lim.Used)
	f.checkInvariants(t)
}

func TestOversizedDepositMintsAloneOnEmptyWindow(t *testing.T) {
	f := setup(t, 1)
	user := f.users[0].Address
	ta := f.assetTA(t, solChain, types.SolanaNativeAsset)
	denom := tokentypes.DenomFromTA(ta)
	f.deposit(t, solChain, solTx(1), types.SolanaNativeAsset, display(1, 9), user, 1)
	// 600 SOL > the 500 SOL daily limit: it waits until the window is empty, then mints alone.
	res := f.deposit(t, solChain, solTx(2), types.SolanaNativeAsset, display(600, 9), user, 2)
	require.Equal(t, types.INBOUND_STATUS_QUEUED, res.Status)
	f.AdvanceTime(24 * time.Hour)
	f.NextBlock()
	require.Equal(t, display(601, 9), f.Balance(user, denom))
	// Paused: queued mints wait too.
	f.deposit(t, solChain, solTx(3), types.SolanaNativeAsset, display(1, 9), user, 3)
	require.Equal(t, display(601, 9), f.Balance(user, denom))
	_, err := f.msg.Pause(f.Ctx(), &types.MsgPause{Guardian: f.guardian.Address.String()})
	require.NoError(t, err)
	f.AdvanceTime(25 * time.Hour)
	f.NextBlock()
	require.Equal(t, display(601, 9), f.Balance(user, denom))
	_, err = f.msg.Unpause(f.Ctx(), &types.MsgUnpause{Guardian: f.guardian.Address.String()})
	require.NoError(t, err)
	f.NextBlock()
	require.Equal(t, display(602, 9), f.Balance(user, denom))
	f.checkInvariants(t)
}

func TestOutboundSignatures(t *testing.T) {
	for _, chain := range []string{evmChain, solChain} {
		t.Run(chain, func(t *testing.T) {
			f := setup(t, 1)
			user := f.users[0].Address
			origin, dest, tx := evmUSDC, types.EVMChecksum(seqBytes(0xc0, 20)), evmTx(1)
			if chain == solChain {
				origin, dest, tx = solUSDC, f.keys[1].solAddr(), solTx(1)
			}
			ta := f.assetTA(t, chain, origin)
			f.deposit(t, chain, tx, origin, display(100, 6), user, 1)
			res, err := f.msg.BridgeOut(f.Ctx(), &types.MsgBridgeOut{Sender: user.String(), Ta: tokentypes.TAString(ta), Amount: display(40, 6), DestChain: chain, DestAddress: dest})
			require.NoError(t, err)
			id := res.OutboundId
			submit := func(attester int, sig []byte) (*types.MsgSubmitOutboundSigResponse, error) {
				return f.msg.SubmitOutboundSig(f.Ctx(), &types.MsgSubmitOutboundSig{Attester: f.attesters[attester].Address.String(), OutboundId: id, Signature: sig})
			}

			// Attester 0 submits attester 1's signature: wrong key.
			_, err = submit(0, f.sign(t, 1, id))
			require.ErrorIs(t, err, types.ErrInvalidSignature)
			// A signature of another payload.
			bad := f.sign(t, 0, id)
			bad[3] ^= 0x01
			_, err = submit(0, bad)
			require.ErrorIs(t, err, types.ErrInvalidSignature)
			_, err = f.msg.SubmitOutboundSig(f.Ctx(), &types.MsgSubmitOutboundSig{Attester: user.String(), OutboundId: id, Signature: f.sign(t, 0, id)})
			require.ErrorIs(t, err, types.ErrNotAttester)
			_, err = submit(0, nil)
			require.ErrorIs(t, err, types.ErrInvalidSignature)
			_, err = f.msg.SubmitOutboundSig(f.Ctx(), &types.MsgSubmitOutboundSig{Attester: f.attesters[0].Address.String(), OutboundId: 99, Signature: f.sign(t, 0, id)})
			require.ErrorIs(t, err, types.ErrOutboundNotFound)

			r, err := submit(0, f.sign(t, 0, id))
			require.NoError(t, err)
			require.Equal(t, types.OUTBOUND_STATUS_REQUESTED, r.Status)
			_, err = submit(0, f.sign(t, 0, id))
			require.ErrorIs(t, err, types.ErrDuplicateSignature)
			ctx := f.Ctx()
			r, err = f.msg.SubmitOutboundSig(ctx, &types.MsgSubmitOutboundSig{Attester: f.attesters[2].Address.String(), OutboundId: id, Signature: f.sign(t, 2, id)})
			require.NoError(t, err)
			require.Equal(t, types.OUTBOUND_STATUS_SIGNED, r.Status)
			signed := typedEvents[*types.EventOutboundSigned](t, ctxEvents(ctx))
			require.Len(t, signed, 1)
			require.Len(t, signed[0].Signatures, 2)
			// A late third signature is stored but does not emit Signed again.
			ctx = f.Ctx()
			_, err = f.msg.SubmitOutboundSig(ctx, &types.MsgSubmitOutboundSig{Attester: f.attesters[1].Address.String(), OutboundId: id, Signature: f.sign(t, 1, id)})
			require.NoError(t, err)
			require.Empty(t, typedEvents[*types.EventOutboundSigned](t, ctxEvents(ctx)))

			q, err := f.query.Outbound(f.Ctx(), &types.QueryOutboundRequest{Id: id})
			require.NoError(t, err)
			require.EqualValues(t, 3, q.Signatures)
			p := f.currentParams(t)
			c, _ := p.FindChain(chain)
			for _, s := range q.Outbound.Signatures {
				a, ok := p.FindAttester(s.Attester)
				require.True(t, ok)
				if c.Kind == types.CHAIN_KIND_EVM {
					got, err := types.RecoverEVMSigner(q.ReleasePayload, s.Signature)
					require.NoError(t, err)
					require.Equal(t, a.EvmSigner, types.EVMChecksum(got))
				} else {
					pub, err := types.ParseSolanaKey(a.SolanaSigner)
					require.NoError(t, err)
					require.True(t, ed25519.Verify(pub, q.ReleasePayload, s.Signature))
				}
			}
			signedList, err := f.query.PendingOutbound(f.Ctx(), &types.QueryPendingOutboundRequest{Chain: chain, Status: types.OUTBOUND_STATUS_SIGNED})
			require.NoError(t, err)
			require.Len(t, signedList.Outbounds, 1)
			requested, err := f.query.PendingOutbound(f.Ctx(), &types.QueryPendingOutboundRequest{Chain: chain})
			require.NoError(t, err)
			require.Empty(t, requested.Outbounds)

			// Rotating attester 2's key invalidates its signature for counting.
			p.Attesters[2].EvmSigner = newAttesterKeys("rotated").evmAddr()
			p.Attesters[2].SolanaSigner = newAttesterKeys("rotated").solAddr()
			_, err = f.msg.UpdateBridgeParams(f.Ctx(), &types.MsgUpdateBridgeParams{Authority: f.gov, Params: p})
			require.NoError(t, err)
			q, err = f.query.Outbound(f.Ctx(), &types.QueryOutboundRequest{Id: id})
			require.NoError(t, err)
			require.EqualValues(t, 2, q.Signatures)
			f.checkInvariants(t)
		})
	}
}

func TestTokenBurnOfBridgedAssetIsRefused(t *testing.T) {
	f := setup(t, 1)
	user := f.users[0].Address
	ta := f.assetTA(t, evmChain, evmUSDC)
	f.deposit(t, evmChain, evmTx(1), evmUSDC, display(10, 6), user, 1)
	_, err := tokenkeeper.NewMsgServerImpl(f.TokenKeeper).Burn(f.Ctx(), &tokentypes.MsgBurn{Owner: user.String(), Ta: tokentypes.TAString(ta), Amount: display(1, 6)})
	require.ErrorIs(t, err, tokentypes.ErrInvalidOrigin)
	f.checkInvariants(t)
}

func TestGenesisRoundTrip(t *testing.T) {
	f := setup(t, 1)
	user := f.users[0].Address
	ta := f.assetTA(t, evmChain, evmUSDC)
	f.deposit(t, evmChain, evmTx(1), evmUSDC, display(40_000, 6), user, 1)
	f.deposit(t, evmChain, evmTx(2), evmUSDC, display(20_000, 6), user, 2) // queued
	_, err := f.msg.SubmitInbound(f.Ctx(), f.inbound(0, evmChain, evmTx(3), 0, evmUSDC, display(1, 6), user, 3))
	require.NoError(t, err)
	_, err = f.msg.BridgeOut(f.Ctx(), &types.MsgBridgeOut{Sender: user.String(), Ta: tokentypes.TAString(ta), Amount: display(5_000, 6), DestChain: evmChain, DestAddress: types.EVMChecksum(seqBytes(0xc0, 20))})
	require.NoError(t, err)

	gs, err := f.BridgeKeeper.ExportGenesis(f.Ctx())
	require.NoError(t, err)
	require.NoError(t, gs.Validate())
	require.Len(t, gs.Inbounds, 3)
	require.Len(t, gs.Outbounds, 1)
	require.Len(t, gs.Queue, 1)
	require.EqualValues(t, 2, gs.NextOutboundId)

	g := setup(t, 1) // fresh app: assets already registered with the same TAs
	require.NoError(t, g.BridgeKeeper.InitGenesis(g.Ctx(), *gs))
	again, err := g.BridgeKeeper.ExportGenesis(g.Ctx())
	require.NoError(t, err)
	require.Equal(t, gs, again)
}

func TestReleasePayloadMatchesQuery(t *testing.T) {
	f := setup(t, 1)
	user := f.users[0].Address
	ta := f.assetTA(t, evmChain, types.EVMNativeAsset)
	f.deposit(t, evmChain, evmTx(1), types.EVMNativeAsset, display(1, 18), user, 1)
	dest := types.EVMChecksum(seqBytes(0xc0, 20))
	res, err := f.msg.BridgeOut(f.Ctx(), &types.MsgBridgeOut{Sender: user.String(), Ta: tokentypes.TAString(ta), Amount: display(1, 17), DestChain: evmChain, DestAddress: dest})
	require.NoError(t, err)
	q, err := f.query.Outbound(f.Ctx(), &types.QueryOutboundRequest{Id: res.OutboundId})
	require.NoError(t, err)
	bridge, _ := types.ParseEVMAddress(evmBridge)
	recipient, _ := types.ParseEVMAddress(dest)
	want, err := types.EVMReleaseDigest(types.EVMRelease{
		ChainID: evmID, Bridge: bridge, OutboundID: res.OutboundId, Token: make([]byte, 20), Recipient: recipient, Amount: display(1, 17),
	})
	require.NoError(t, err)
	require.Equal(t, want, q.ReleasePayload)
	chain, _ := f.currentParams(t).FindChain(evmChain)
	direct, err := keeper.ReleasePayload(chain, q.Outbound)
	require.NoError(t, err)
	require.Equal(t, want, direct)
}
