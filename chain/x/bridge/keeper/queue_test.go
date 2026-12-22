package keeper_test

import (
	"testing"
	"time"

	"cosmossdk.io/collections"
	"github.com/stretchr/testify/require"

	"github.com/slipperyjar/degen-chain/chain/x/bridge/keeper"
	"github.com/slipperyjar/degen-chain/chain/x/bridge/types"
	tokentypes "github.com/slipperyjar/degen-chain/chain/x/token/types"
)

// A long queue of one asset must not hold back the queued mints of another asset: each asset has
// its own FIFO and the assets take turns inside the per-block cap.
func TestQueuePerAssetNoHeadOfLineBlocking(t *testing.T) {
	f := setup(t, 2)
	alice, bob := f.users[0].Address, f.users[1].Address
	usdc := tokentypes.DenomFromTA(f.assetTA(t, evmChain, evmUSDC))
	sol := tokentypes.DenomFromTA(f.assetTA(t, solChain, types.SolanaNativeAsset))

	// Fill both daily windows, then queue 60 USDC mints first and one SOL mint last.
	f.deposit(t, evmChain, evmTx(1000), evmUSDC, display(50_000, 6), alice, 1000)
	f.deposit(t, solChain, solTx(1000), types.SolanaNativeAsset, display(500, 9), bob, 1000)
	for i := range 60 {
		res := f.deposit(t, evmChain, evmTx(i), evmUSDC, display(1, 6), alice, uint64(i))
		require.Equal(t, types.INBOUND_STATUS_QUEUED, res.Status)
	}
	res := f.deposit(t, solChain, solTx(1), types.SolanaNativeAsset, display(1, 9), bob, 1)
	require.Equal(t, types.INBOUND_STATUS_QUEUED, res.Status)

	f.AdvanceTime(24*time.Hour + time.Second)
	f.NextBlock()
	// One block: the SOL mint is not stuck behind the 60 USDC entries; USDC gets the rest of the cap.
	require.Equal(t, display(501, 9), f.Balance(bob, sol))
	require.Equal(t, display(50_000+49, 6), f.Balance(alice, usdc))
	f.NextBlock()
	require.Equal(t, display(50_000+60, 6), f.Balance(alice, usdc))
	st, err := f.query.Status(f.Ctx(), &types.QueryStatusRequest{})
	require.NoError(t, err)
	require.Zero(t, st.QueuedInbound)
	f.checkInvariants(t)
}

// While older mints of an asset wait, a new one queues behind them even if it alone would fit.
func TestQueueFIFOWithinAsset(t *testing.T) {
	f := setup(t, 2)
	alice, bob := f.users[0].Address, f.users[1].Address
	denom := tokentypes.DenomFromTA(f.assetTA(t, evmChain, evmUSDC))

	f.deposit(t, evmChain, evmTx(1), evmUSDC, display(45_000, 6), alice, 1)
	res := f.deposit(t, evmChain, evmTx(2), evmUSDC, display(10_000, 6), alice, 2)
	require.Equal(t, types.INBOUND_STATUS_QUEUED, res.Status)
	// 5 000 would fit the window, but the 10 000 deposit is older.
	res = f.deposit(t, evmChain, evmTx(3), evmUSDC, display(5_000, 6), bob, 3)
	require.Equal(t, types.INBOUND_STATUS_QUEUED, res.Status)
	f.NextBlock()
	require.True(t, f.Balance(bob, denom).IsZero())

	f.AdvanceTime(24*time.Hour + time.Second)
	f.NextBlock()
	require.Equal(t, display(55_000, 6), f.Balance(alice, denom))
	require.Equal(t, display(5_000, 6), f.Balance(bob, denom))
	f.checkInvariants(t)
}

// Migrate1to2 indexes a queue written by consensus version 1 (no per-asset index).
func TestMigrate1to2IndexesQueue(t *testing.T) {
	f := setup(t, 1)
	user := f.users[0].Address
	usdcTA := tokentypes.TAString(f.assetTA(t, evmChain, evmUSDC))
	f.deposit(t, evmChain, evmTx(1), evmUSDC, display(50_000, 6), user, 1)
	for i := 2; i < 5; i++ {
		f.deposit(t, evmChain, evmTx(i), evmUSDC, display(1, 6), user, uint64(i))
	}
	ctx := f.Ctx()
	require.NoError(t, f.BridgeKeeper.QueueByTA.Clear(ctx, nil))
	require.NoError(t, keeper.NewMigrator(f.BridgeKeeper).Migrate1to2(ctx))

	var seqs []uint64
	require.NoError(t, f.BridgeKeeper.QueueByTA.Walk(ctx, collections.NewPrefixedPairRange[string, uint64](usdcTA),
		func(k collections.Pair[string, uint64]) (bool, error) {
			seqs = append(seqs, k.K2())
			return false, nil
		}))
	require.Len(t, seqs, 3)
	require.IsIncreasing(t, seqs)

	f.AdvanceTime(24*time.Hour + time.Second)
	f.NextBlock()
	require.Equal(t, display(50_003, 6), f.Balance(user, tokentypes.DenomFromTA(f.assetTA(t, evmChain, evmUSDC))))
	f.checkInvariants(t)
}
