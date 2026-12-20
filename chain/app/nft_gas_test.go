package app_test

import (
	"fmt"
	"strings"
	"testing"
	"time"

	storetypes "cosmossdk.io/store/types"
	"github.com/cosmos/cosmos-sdk/crypto/keys/secp256k1"
	sdk "github.com/cosmos/cosmos-sdk/types"
	"github.com/stretchr/testify/require"

	"github.com/slipperyjar/degen-chain/chain/app"
	"github.com/slipperyjar/degen-chain/chain/testutil/apptesting"
	"github.com/slipperyjar/degen-chain/chain/testutil/nfttest"
	namestypes "github.com/slipperyjar/degen-chain/chain/x/names/types"
	nftlaunchtypes "github.com/slipperyjar/degen-chain/chain/x/nftlaunch/types"
	nftmarkettypes "github.com/slipperyjar/degen-chain/chain/x/nftmarket/types"
	tokentypes "github.com/slipperyjar/degen-chain/chain/x/token/types"
)

// nftGasCeilings are the P19 §2 gas ceilings of the heaviest NFT and names messages and of the
// x/nftmarket expiry EndBlocker. P03 left the 20-listing sweep and the cleanup unmeasured; this
// test measures them through DeliverTx and fails when one grows past its ceiling. Every ceiling
// is far below the block gas limit (app.BlockMaxGas), so a full sweep always fits a block.
var nftGasCeilings = map[string]int64{
	"nftlaunch.MsgCreateCollection":           250_000,
	"nftlaunch.MsgMint (10)":                  500_000,
	"nftlaunch.MsgAdminMint (100 recipients)": 4_000_000,
	"nftmarket.MsgList":                       150_000,
	"nftmarket.MsgList ×20 (one tx)":          2_000_000,
	"nftmarket.MsgBuy (sweep 20)":             2_000_000,
	"nftmarket.MsgMakeCollectionOffer":        150_000,
	"nftmarket.EndBlocker (50 expired)":       2_000_000,
	"names.MsgRegister":                       150_000,
}

// TestNFTGas measures the gas of the heaviest x/nftlaunch, x/nftmarket and x/names operations.
func TestNFTGas(t *testing.T) {
	a := apptesting.Setup(t, 4)
	alice, bob, carol := a.Accounts[0], a.Accounts[1], a.Accounts[2]
	const limit = 20_000_000
	var order []string
	used := map[string]int64{}
	measure := func(name string, signer apptesting.Account, msgs ...sdk.Msg) {
		t.Helper()
		res := deliverOK(t, a, signer, limit, msgs...)
		used[name] = res.GasUsed
		order = append(order, name)
	}

	// A public collection of 200 items with admin mint, 1 DEGEN per mint.
	create := nfttest.CollectionMsg(alice.Address, 1, a.Now(), tokentypes.DisplayToBase(1))
	create.MaxSupply = 200
	create.AdminMint = true
	res := deliverOK(t, a, alice, limit, create)
	used["nftlaunch.MsgCreateCollection"] = res.GasUsed
	order = append(order, "nftlaunch.MsgCreateCollection")
	created := typedEvents[*nftlaunchtypes.EventCollectionCreated](t, res.Events)
	require.Len(t, created, 1)
	collection := created[0].Collection

	mint := func(n uint32) *nftlaunchtypes.MsgMint {
		return &nftlaunchtypes.MsgMint{Minter: bob.Address.String(), Collection: collection, Quantity: n}
	}
	measure("nftlaunch.MsgMint (10)", bob, mint(10))
	for range 7 {
		deliverOK(t, a, bob, limit, mint(10)) // bob holds ids 1…80
	}

	recipients := make([]string, 100)
	for i := range recipients {
		recipients[i] = sdk.AccAddress(secp256k1.GenPrivKey().PubKey().Address()).String()
	}
	measure("nftlaunch.MsgAdminMint (100 recipients)", alice, &nftlaunchtypes.MsgAdminMint{
		Creator: alice.Address.String(), Collection: collection, Recipients: recipients,
	})

	price := tokentypes.DisplayToBase(2)
	list := func(id int, expires *time.Time) *nftmarkettypes.MsgList {
		return &nftmarkettypes.MsgList{
			Seller: bob.Address.String(), Collection: collection, NftId: fmt.Sprint(id), Price: price, ExpiresAt: expires,
		}
	}
	measure("nftmarket.MsgList", bob, list(1, nil))
	batch := make([]sdk.Msg, 0, 20)
	for id := 2; id <= 21; id++ {
		batch = append(batch, list(id, nil))
	}
	measure("nftmarket.MsgList ×20 (one tx)", bob, batch...)

	ids := make([]uint64, 20)
	for i := range ids {
		ids[i] = uint64(i + 2) // listings 2…21 hold NFTs 2…21
	}
	measure("nftmarket.MsgBuy (sweep 20)", carol, &nftmarkettypes.MsgBuy{
		Buyer: carol.Address.String(), ListingIds: ids, MaxTotal: price.MulRaw(20),
	})

	measure("nftmarket.MsgMakeCollectionOffer", carol, &nftmarkettypes.MsgMakeCollectionOffer{
		Bidder: carol.Address.String(), Collection: collection, PricePerItem: tokentypes.DisplayToBase(1), Quantity: 5,
	})

	// 50 listings (cleanup_per_block) that expire together, then one end blocker with a metered context.
	mp, err := a.NFTMarketKeeper.Params.Get(a.Ctx())
	require.NoError(t, err)
	require.EqualValues(t, 50, mp.CleanupPerBlock)
	exp := a.Now().Add(30 * time.Second)
	expiring := make([]sdk.Msg, 0, 50)
	for id := 22; id < 22+int(mp.CleanupPerBlock); id++ {
		expiring = append(expiring, list(id, &exp))
	}
	deliverOK(t, a, bob, limit, expiring...)
	a.AdvanceTime(time.Minute)
	ctx := a.Ctx().WithGasMeter(storetypes.NewGasMeter(1 << 40))
	require.NoError(t, a.NFTMarketKeeper.EndBlocker(ctx))
	used["nftmarket.EndBlocker (50 expired)"] = int64(ctx.GasMeter().GasConsumed()) //nolint:gosec // far below 2^63
	order = append(order, "nftmarket.EndBlocker (50 expired)")
	for id := 22; id < 22+int(mp.CleanupPerBlock); id++ {
		require.True(t, a.NFTKeeper.GetOwner(ctx, collection, fmt.Sprint(id)).Equals(bob.Address), "nft %d back to the seller", id)
	}

	measure("names.MsgRegister", carol, &namestypes.MsgRegister{Owner: carol.Address.String(), Name: "sapper", Years: 1})

	var report strings.Builder
	report.WriteString("\n| Operation | Gas used | Ceiling |\n|---|---|---|\n")
	for _, name := range order {
		fmt.Fprintf(&report, "| `%s` | %d | %d |\n", name, used[name], nftGasCeilings[name])
	}
	t.Log(report.String())
	require.Len(t, order, len(nftGasCeilings))
	for _, name := range order {
		ceiling, ok := nftGasCeilings[name]
		require.True(t, ok, "no ceiling for %s", name)
		require.LessOrEqual(t, used[name], ceiling, "%s uses more gas than its ceiling", name)
		require.Less(t, ceiling, app.BlockMaxGas/10, "%s ceiling must leave a block room for other txs", name)
	}
	require.NoError(t, a.App.CheckInvariants(a.Ctx()))
}
