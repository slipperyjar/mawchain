package keeper_test

import (
	"testing"
	"time"

	sdkmath "cosmossdk.io/math"
	"cosmossdk.io/x/nft"
	sdk "github.com/cosmos/cosmos-sdk/types"
	"github.com/cosmos/cosmos-sdk/types/query"
	authtypes "github.com/cosmos/cosmos-sdk/x/auth/types"
	"github.com/cosmos/gogoproto/proto"
	"github.com/stretchr/testify/require"

	"github.com/slipperyjar/degen-chain/chain/accounts"
	"github.com/slipperyjar/degen-chain/chain/app/params"
	"github.com/slipperyjar/degen-chain/chain/testutil/apptesting"
	"github.com/slipperyjar/degen-chain/chain/testutil/nfttest"
	nftlaunchkeeper "github.com/slipperyjar/degen-chain/chain/x/nftlaunch/keeper"
	nftlaunchtypes "github.com/slipperyjar/degen-chain/chain/x/nftlaunch/types"
	"github.com/slipperyjar/degen-chain/chain/x/nftmarket/keeper"
	"github.com/slipperyjar/degen-chain/chain/x/nftmarket/types"
	tokentypes "github.com/slipperyjar/degen-chain/chain/x/token/types"
)

type fixture struct {
	*apptesting.TestApp
	msg   types.MsgServer
	query types.QueryServer
}

func setup(t testing.TB, nAccounts int) fixture {
	t.Helper()
	a := apptesting.Setup(t, nAccounts)
	return fixture{TestApp: a, msg: keeper.NewMsgServerImpl(a.NFTMarketKeeper), query: keeper.NewQueryServerImpl(a.NFTMarketKeeper)}
}

func degen(n int64) sdkmath.Int { return tokentypes.DisplayToBase(n) }

func countEvents(ctx sdk.Context, ev proto.Message) int {
	name := proto.MessageName(ev)
	n := 0
	for _, e := range ctx.EventManager().Events() {
		if e.Type == name {
			n++
		}
	}
	return n
}

func (f fixture) list(t *testing.T, seller sdk.AccAddress, coll, id string, price sdkmath.Int, exp *time.Time) uint64 {
	t.Helper()
	res, err := f.msg.List(f.Ctx(), &types.MsgList{Seller: seller.String(), Collection: coll, NftId: id, Price: price, ExpiresAt: exp})
	require.NoError(t, err)
	return res.ListingId
}

func (f fixture) owner(coll, id string) sdk.AccAddress {
	return f.NFTKeeper.GetOwner(f.Ctx(), coll, id)
}

// TestSweepCollectionOfferAndCancel: listing → sweep of 5 → collection offer → accept 3 →
// cancel the rest (P03 §5). Royalty rounds down, the fee up, the seller gets the remainder.
func TestSweepCollectionOfferAndCancel(t *testing.T) {
	f := setup(t, 4)
	creator, alice, bob, carol := f.Accounts[0], f.Accounts[1], f.Accounts[2], f.Accounts[3]
	coll := nfttest.PublicCollection(t, f.TestApp, creator.Address, 1, sdkmath.ZeroInt())
	ids := nfttest.Mint(t, f.TestApp, coll, alice.Address, 8)

	// Alice lists 1..6 at 10..60 DEGEN plus 7 wei-level odd prices to exercise rounding.
	module := authtypes.NewModuleAddress(types.ModuleName)
	prices := []sdkmath.Int{degen(10), degen(20), degen(30).AddRaw(7), degen(40), degen(50).AddRaw(1), degen(60)}
	listingIDs := make([]uint64, len(prices))
	ctx := f.Ctx()
	for i, p := range prices {
		res, err := f.msg.List(ctx, &types.MsgList{Seller: alice.Address.String(), Collection: coll, NftId: ids[i], Price: p})
		require.NoError(t, err)
		listingIDs[i] = res.ListingId
		require.Equal(t, module, f.owner(coll, ids[i]), "listed NFT is escrowed by the module")
	}
	require.Equal(t, 6, countEvents(ctx, &types.EventListed{}))
	require.Equal(t, 6, countEvents(ctx, &nft.EventSend{}))
	require.Equal(t, []uint64{1, 2, 3, 4, 5, 6}, listingIDs)

	// Double listing, foreign NFT, zero price.
	_, err := f.msg.List(f.Ctx(), &types.MsgList{Seller: alice.Address.String(), Collection: coll, NftId: ids[0], Price: degen(1)})
	require.ErrorIs(t, err, types.ErrAlreadyListed)
	_, err = f.msg.List(f.Ctx(), &types.MsgList{Seller: bob.Address.String(), Collection: coll, NftId: ids[6], Price: degen(1)})
	require.ErrorIs(t, err, types.ErrNotOwner)
	_, err = f.msg.List(f.Ctx(), &types.MsgList{Seller: alice.Address.String(), Collection: coll, NftId: ids[6], Price: sdkmath.ZeroInt()})
	require.ErrorIs(t, err, types.ErrInvalidPrice)
	f.CheckInvariants()

	// Cheapest first; pagination.reverse gives the most expensive first.
	byColl, err := f.query.ListingsByCollection(f.Ctx(), &types.QueryListingsByCollectionRequest{Collection: coll})
	require.NoError(t, err)
	require.Len(t, byColl.Listings, 6)
	require.Equal(t, uint64(1), byColl.Listings[0].Id)
	rev, err := f.query.ListingsByCollection(f.Ctx(), &types.QueryListingsByCollectionRequest{Collection: coll, Pagination: &query.PageRequest{Reverse: true, Limit: 2}})
	require.NoError(t, err)
	require.Equal(t, []uint64{6, 5}, []uint64{rev.Listings[0].Id, rev.Listings[1].Id})

	// Sweep the 5 cheapest: max_total one unit short fails atomically, then succeeds.
	sweep := listingIDs[:5]
	total := sdkmath.ZeroInt()
	for _, p := range prices[:5] {
		total = total.Add(p)
	}
	_, err = f.msg.Buy(f.Ctx(), &types.MsgBuy{Buyer: bob.Address.String(), ListingIds: sweep, MaxTotal: total.SubRaw(1)})
	require.ErrorIs(t, err, types.ErrMaxTotalExceeded)
	_, err = f.msg.Buy(f.Ctx(), &types.MsgBuy{Buyer: bob.Address.String(), ListingIds: []uint64{1, 1}, MaxTotal: total})
	require.ErrorIs(t, err, types.ErrDuplicateListing)
	_, err = f.msg.Buy(f.Ctx(), &types.MsgBuy{Buyer: alice.Address.String(), ListingIds: []uint64{1}, MaxTotal: total})
	require.ErrorIs(t, err, types.ErrSelfTrade)

	treasury := authtypes.NewModuleAddress(accounts.Treasury)
	before := map[string]sdkmath.Int{}
	for name, addr := range map[string]sdk.AccAddress{"creator": creator.Address, "alice": alice.Address, "bob": bob.Address, "treasury": treasury} {
		before[name] = f.Balance(addr, params.BaseDenom)
	}
	ctx = f.Ctx()
	buy, err := f.msg.Buy(ctx, &types.MsgBuy{Buyer: bob.Address.String(), ListingIds: sweep, MaxTotal: total})
	require.NoError(t, err)
	require.Equal(t, total, buy.Total)
	require.Equal(t, 5, countEvents(ctx, &types.EventSale{}))
	require.Equal(t, 5, countEvents(ctx, &nft.EventSend{}))

	royalty, fee := sdkmath.ZeroInt(), sdkmath.ZeroInt()
	for _, p := range prices[:5] {
		s := types.SettleSale(p, 500, types.DefaultMarketFeeBps)
		royalty, fee = royalty.Add(s.Royalty), fee.Add(s.Fee)
	}
	require.Equal(t, before["bob"].Sub(total), f.Balance(bob.Address, params.BaseDenom))
	require.Equal(t, before["creator"].Add(royalty), f.Balance(creator.Address, params.BaseDenom))
	require.Equal(t, before["treasury"].Add(fee), f.Balance(treasury, params.BaseDenom))
	require.Equal(t, before["alice"].Add(total).Sub(royalty).Sub(fee), f.Balance(alice.Address, params.BaseDenom))
	for _, id := range ids[:5] {
		require.Equal(t, bob.Address, f.owner(coll, id))
	}
	_, err = f.query.Listing(f.Ctx(), &types.QueryListingRequest{Id: 1})
	require.Error(t, err, "sold listing is gone")
	f.CheckInvariants()

	// Carol bids 25 DEGEN each for up to 5 NFTs of the collection.
	carolBefore := f.Balance(carol.Address, params.BaseDenom)
	offer, err := f.msg.MakeCollectionOffer(f.Ctx(), &types.MsgMakeCollectionOffer{Bidder: carol.Address.String(), Collection: coll, PricePerItem: degen(25), Quantity: 5})
	require.NoError(t, err)
	require.Equal(t, carolBefore.Sub(degen(125)), f.Balance(carol.Address, params.BaseDenom))
	require.Equal(t, degen(125), f.ModuleBalance(types.ModuleName, params.BaseDenom))
	f.CheckInvariants()

	// Accept 3: bob sells two he bought, alice sells #6 that is still listed (auto-delisted).
	_, err = f.msg.AcceptOffer(f.Ctx(), &types.MsgAcceptOffer{Seller: bob.Address.String(), OfferId: offer.OfferId})
	require.ErrorIs(t, err, types.ErrWrongOfferKind)
	_, err = f.msg.AcceptCollectionOffer(f.Ctx(), &types.MsgAcceptCollectionOffer{Seller: bob.Address.String(), OfferId: offer.OfferId, NftId: ids[7]})
	require.ErrorIs(t, err, types.ErrNotOwner)
	for _, id := range ids[:2] {
		_, err = f.msg.AcceptCollectionOffer(f.Ctx(), &types.MsgAcceptCollectionOffer{Seller: bob.Address.String(), OfferId: offer.OfferId, NftId: id})
		require.NoError(t, err)
		require.Equal(t, carol.Address, f.owner(coll, id))
	}
	ctx = f.Ctx()
	_, err = f.msg.AcceptCollectionOffer(ctx, &types.MsgAcceptCollectionOffer{Seller: alice.Address.String(), OfferId: offer.OfferId, NftId: ids[5]})
	require.NoError(t, err)
	require.Equal(t, 1, countEvents(ctx, &types.EventListingCancelled{}))
	require.Equal(t, carol.Address, f.owner(coll, ids[5]))
	_, err = f.query.Listing(f.Ctx(), &types.QueryListingRequest{Id: 6})
	require.Error(t, err, "auto-delisted")
	o, err := f.query.Offer(f.Ctx(), &types.QueryOfferRequest{Id: offer.OfferId})
	require.NoError(t, err)
	require.Equal(t, uint32(2), o.Offer.Remaining)
	require.Equal(t, degen(50), f.ModuleBalance(types.ModuleName, params.BaseDenom))
	f.CheckInvariants()

	// Cancel the rest: only the bidder; the refund is the escrow of the remaining 2.
	_, err = f.msg.CancelOffer(f.Ctx(), &types.MsgCancelOffer{Bidder: bob.Address.String(), OfferId: offer.OfferId})
	require.ErrorIs(t, err, types.ErrUnauthorized)
	carolBefore = f.Balance(carol.Address, params.BaseDenom)
	_, err = f.msg.CancelOffer(f.Ctx(), &types.MsgCancelOffer{Bidder: carol.Address.String(), OfferId: offer.OfferId})
	require.NoError(t, err)
	require.Equal(t, carolBefore.Add(degen(50)), f.Balance(carol.Address, params.BaseDenom))
	require.True(t, f.ModuleBalance(types.ModuleName, params.BaseDenom).IsZero())
	_, err = f.msg.AcceptCollectionOffer(f.Ctx(), &types.MsgAcceptCollectionOffer{Seller: bob.Address.String(), OfferId: offer.OfferId, NftId: ids[2]})
	require.ErrorIs(t, err, types.ErrOfferNotFound)
	f.CheckInvariants()
}

func TestItemOfferAndCancelListing(t *testing.T) {
	f := setup(t, 3)
	creator, alice, bob := f.Accounts[0], f.Accounts[1], f.Accounts[2]
	coll := nfttest.PublicCollection(t, f.TestApp, creator.Address, 2, sdkmath.ZeroInt())
	ids := nfttest.Mint(t, f.TestApp, coll, alice.Address, 2)

	_, err := f.msg.MakeOffer(f.Ctx(), &types.MsgMakeOffer{Bidder: alice.Address.String(), Collection: coll, NftId: ids[0], Price: degen(5)})
	require.ErrorIs(t, err, types.ErrSelfTrade)
	_, err = f.msg.MakeOffer(f.Ctx(), &types.MsgMakeOffer{Bidder: bob.Address.String(), Collection: coll, NftId: "99", Price: degen(5)})
	require.ErrorIs(t, err, types.ErrNftNotFound)
	_, err = f.msg.MakeOffer(f.Ctx(), &types.MsgMakeOffer{Bidder: bob.Address.String(), Collection: "unknown", NftId: "1", Price: degen(5)})
	require.Error(t, err)
	low, err := f.msg.MakeOffer(f.Ctx(), &types.MsgMakeOffer{Bidder: bob.Address.String(), Collection: coll, NftId: ids[0], Price: degen(5)})
	require.NoError(t, err)
	high, err := f.msg.MakeOffer(f.Ctx(), &types.MsgMakeOffer{Bidder: bob.Address.String(), Collection: coll, NftId: ids[0], Price: degen(7)})
	require.NoError(t, err)
	byNft, err := f.query.OffersByNft(f.Ctx(), &types.QueryOffersByNftRequest{Collection: coll, NftId: ids[0]})
	require.NoError(t, err)
	require.Equal(t, []uint64{high.OfferId, low.OfferId}, []uint64{byNft.Offers[0].Id, byNft.Offers[1].Id}, "highest first")

	// List, then cancel the listing: the NFT comes back.
	lid := f.list(t, alice.Address, coll, ids[0], degen(100), nil)
	_, err = f.msg.CancelListing(f.Ctx(), &types.MsgCancelListing{Seller: bob.Address.String(), ListingId: lid})
	require.ErrorIs(t, err, types.ErrUnauthorized)
	_, err = f.msg.CancelListing(f.Ctx(), &types.MsgCancelListing{Seller: alice.Address.String(), ListingId: lid})
	require.NoError(t, err)
	require.Equal(t, alice.Address, f.owner(coll, ids[0]))

	// Accept the high offer; bob pays from escrow, the low offer stays (bob may cancel it).
	aliceBefore := f.Balance(alice.Address, params.BaseDenom)
	_, err = f.msg.AcceptOffer(f.Ctx(), &types.MsgAcceptOffer{Seller: bob.Address.String(), OfferId: high.OfferId})
	require.ErrorIs(t, err, types.ErrSelfTrade)
	_, err = f.msg.AcceptOffer(f.Ctx(), &types.MsgAcceptOffer{Seller: alice.Address.String(), OfferId: high.OfferId})
	require.NoError(t, err)
	s := types.SettleSale(degen(7), 500, types.DefaultMarketFeeBps)
	require.Equal(t, aliceBefore.Add(s.Seller), f.Balance(alice.Address, params.BaseDenom), "seller is also not the royalty recipient here")
	require.Equal(t, bob.Address, f.owner(coll, ids[0]))
	require.Equal(t, degen(5), f.ModuleBalance(types.ModuleName, params.BaseDenom))
	_, err = f.msg.AcceptOffer(f.Ctx(), &types.MsgAcceptOffer{Seller: alice.Address.String(), OfferId: low.OfferId})
	require.ErrorIs(t, err, types.ErrNotOwner)
	f.CheckInvariants()
}

// TestExpiryCleanup: expired listings and offers cannot be filled and are closed by the
// EndBlocker: the NFT returns to the seller, the escrow to the bidder.
func TestExpiryCleanup(t *testing.T) {
	f := setup(t, 3)
	creator, alice, bob := f.Accounts[0], f.Accounts[1], f.Accounts[2]
	coll := nfttest.PublicCollection(t, f.TestApp, creator.Address, 3, sdkmath.ZeroInt())
	ids := nfttest.Mint(t, f.TestApp, coll, alice.Address, 2)

	past := f.Now()
	_, err := f.msg.List(f.Ctx(), &types.MsgList{Seller: alice.Address.String(), Collection: coll, NftId: ids[0], Price: degen(1), ExpiresAt: &past})
	require.ErrorIs(t, err, types.ErrInvalidExpiry)

	exp := f.Now().Add(time.Hour)
	lid := f.list(t, alice.Address, coll, ids[0], degen(10), &exp)
	off, err := f.msg.MakeOffer(f.Ctx(), &types.MsgMakeOffer{Bidder: bob.Address.String(), Collection: coll, NftId: ids[1], Price: degen(3), ExpiresAt: &exp})
	require.NoError(t, err)
	f.NextBlock()
	bobBefore := f.Balance(bob.Address, params.BaseDenom)

	f.AdvanceTime(time.Hour)
	// Before the EndBlocker ran: expired entries are refused and hidden from list queries.
	_, err = f.msg.Buy(f.Ctx(), &types.MsgBuy{Buyer: bob.Address.String(), ListingIds: []uint64{lid}, MaxTotal: degen(10)})
	require.ErrorIs(t, err, types.ErrListingExpired)
	_, err = f.msg.AcceptOffer(f.Ctx(), &types.MsgAcceptOffer{Seller: alice.Address.String(), OfferId: off.OfferId})
	require.ErrorIs(t, err, types.ErrOfferExpired)
	byColl, err := f.query.ListingsByCollection(f.Ctx(), &types.QueryListingsByCollectionRequest{Collection: coll})
	require.NoError(t, err)
	require.Empty(t, byColl.Listings)

	f.NextBlock() // EndBlocker
	_, err = f.query.Listing(f.Ctx(), &types.QueryListingRequest{Id: lid})
	require.Error(t, err)
	_, err = f.query.Offer(f.Ctx(), &types.QueryOfferRequest{Id: off.OfferId})
	require.Error(t, err)
	require.Equal(t, alice.Address, f.owner(coll, ids[0]))
	require.Equal(t, bobBefore.Add(degen(3)), f.Balance(bob.Address, params.BaseDenom))
	require.True(t, f.ModuleBalance(types.ModuleName, params.BaseDenom).IsZero())
	f.CheckInvariants()
}

func TestEndBlockerBatchLimit(t *testing.T) {
	f := setup(t, 2)
	creator, alice := f.Accounts[0], f.Accounts[1]
	coll := nfttest.PublicCollection(t, f.TestApp, creator.Address, 4, sdkmath.ZeroInt())

	p := types.DefaultParams()
	p.CleanupPerBlock = 3
	_, err := f.msg.UpdateParams(f.Ctx(), &types.MsgUpdateParams{Authority: alice.Address.String(), Params: p})
	require.ErrorIs(t, err, types.ErrUnauthorized)
	_, err = f.msg.UpdateParams(f.Ctx(), &types.MsgUpdateParams{Authority: f.NFTMarketKeeper.GetAuthority(), Params: p})
	require.NoError(t, err)

	ids := nfttest.Mint(t, f.TestApp, coll, alice.Address, 7)
	exp := f.Now().Add(time.Minute)
	for _, id := range ids {
		f.list(t, alice.Address, coll, id, degen(1), &exp)
	}
	f.AdvanceTime(time.Minute)
	f.NextBlock()
	bySeller, err := f.query.ListingsBySeller(f.Ctx(), &types.QueryListingsBySellerRequest{Seller: alice.Address.String()})
	require.NoError(t, err)
	require.Empty(t, bySeller.Listings, "expired listings are hidden even before cleanup")
	count := func() int {
		n := 0
		require.NoError(t, f.NFTMarketKeeper.Listings.Walk(f.Ctx(), nil, func(uint64, types.Listing) (bool, error) { n++; return false, nil }))
		return n
	}
	require.Equal(t, 4, count(), "3 per block")
	f.NextBlock()
	require.Equal(t, 1, count())
	f.NextBlock()
	require.Equal(t, 0, count())
	f.CheckInvariants()
}

func TestSoulboundCannotBeListed(t *testing.T) {
	f := setup(t, 2)
	creator, alice := f.Accounts[0], f.Accounts[1]
	msg := nfttest.CollectionMsg(creator.Address, 5, f.Now(), sdkmath.ZeroInt())
	msg.Transferable = false
	msg.AdminMint = true
	coll := nfttest.Create(t, f.TestApp, msg)
	_, err := nftlaunchkeeper.NewMsgServerImpl(f.NFTLaunchKeeper).AdminMint(f.Ctx(), &nftlaunchtypes.MsgAdminMint{
		Creator: creator.Address.String(), Collection: coll, Recipients: []string{alice.Address.String()},
	})
	require.NoError(t, err)
	_, err = f.msg.List(f.Ctx(), &types.MsgList{Seller: alice.Address.String(), Collection: coll, NftId: "1", Price: degen(1)})
	require.ErrorIs(t, err, types.ErrNotTransferable)
	_, err = f.msg.MakeCollectionOffer(f.Ctx(), &types.MsgMakeCollectionOffer{Bidder: creator.Address.String(), Collection: coll, PricePerItem: degen(1), Quantity: 1})
	require.ErrorIs(t, err, types.ErrNotTransferable)
}

func TestGenesisRoundTrip(t *testing.T) {
	f := setup(t, 3)
	creator, alice, bob := f.Accounts[0], f.Accounts[1], f.Accounts[2]
	coll := nfttest.PublicCollection(t, f.TestApp, creator.Address, 6, sdkmath.ZeroInt())
	ids := nfttest.Mint(t, f.TestApp, coll, alice.Address, 2)
	f.list(t, alice.Address, coll, ids[0], degen(4), nil)
	_, err := f.msg.MakeCollectionOffer(f.Ctx(), &types.MsgMakeCollectionOffer{Bidder: bob.Address.String(), Collection: coll, PricePerItem: degen(2), Quantity: 3})
	require.NoError(t, err)

	gs, err := f.NFTMarketKeeper.ExportGenesis(f.Ctx())
	require.NoError(t, err)
	require.NoError(t, gs.Validate())
	require.Len(t, gs.Listings, 1)
	require.Len(t, gs.Offers, 1)
	require.Equal(t, uint64(2), gs.NextListingId)
	require.Equal(t, uint64(2), gs.NextOfferId)
}
