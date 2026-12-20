// Package nfttest builds NFT collections on an apptesting app for the tests of x/nftlaunch,
// x/nftmarket and x/names.
package nfttest

import (
	"testing"
	"time"

	sdkmath "cosmossdk.io/math"
	sdk "github.com/cosmos/cosmos-sdk/types"
	"github.com/stretchr/testify/require"

	"github.com/slipperyjar/degen-chain/chain/testutil/apptesting"
	"github.com/slipperyjar/degen-chain/chain/x/nftlaunch/keeper"
	"github.com/slipperyjar/degen-chain/chain/x/nftlaunch/types"
)

// Salt returns a salt whose last byte is b.
func Salt(b byte) []byte {
	s := make([]byte, types.SaltLength)
	s[types.SaltLength-1] = b
	return s
}

// CollectionMsg is a valid MsgCreateCollection: 100 NFTs, 5% royalty to the creator,
// transferable, one open public phase at price that starts at start.
func CollectionMsg(creator sdk.AccAddress, saltByte byte, start time.Time, price sdkmath.Int) *types.MsgCreateCollection {
	return &types.MsgCreateCollection{
		Creator:        creator.String(),
		Salt:           Salt(saltByte),
		Symbol:         "RATS",
		Name:           "Trench Rats",
		Description:    "Testnet rats",
		ImageUri:       "https://img.example/rats.png",
		PlaceholderUri: "ipfs://bafyhidden/placeholder.json",
		MaxSupply:      100,
		RoyaltyBps:     500,
		Transferable:   true,
		Phases: []types.Phase{{
			Name:      "Public",
			StartTime: start,
			Price:     price,
		}},
	}
}

// Create creates the collection of msg and returns its address.
func Create(t testing.TB, a *apptesting.TestApp, msg *types.MsgCreateCollection) string {
	t.Helper()
	res, err := keeper.NewMsgServerImpl(a.NFTLaunchKeeper).CreateCollection(a.Ctx(), msg)
	require.NoError(t, err)
	return res.Address
}

// PublicCollection creates a public collection (price 1 DEGEN-base unit × price) that is open
// now, owned by creator.
func PublicCollection(t testing.TB, a *apptesting.TestApp, creator sdk.AccAddress, saltByte byte, price sdkmath.Int) string {
	t.Helper()
	return Create(t, a, CollectionMsg(creator, saltByte, a.Now(), price))
}

// Mint mints quantity NFTs of phase 0 to minter and returns their ids.
func Mint(t testing.TB, a *apptesting.TestApp, collection string, minter sdk.AccAddress, quantity uint32) []string {
	t.Helper()
	res, err := keeper.NewMsgServerImpl(a.NFTLaunchKeeper).Mint(a.Ctx(), &types.MsgMint{
		Minter:     minter.String(),
		Collection: collection,
		PhaseIndex: 0,
		Quantity:   quantity,
	})
	require.NoError(t, err)
	return res.Ids
}
