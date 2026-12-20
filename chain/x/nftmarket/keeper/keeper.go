// Package keeper implements x/nftmarket: escrowed fixed-price listings, atomic sweeps, item and
// collection offers with enforced royalties from x/nftlaunch (01 §11).
package keeper

import (
	"context"
	"errors"
	"fmt"
	"time"

	"cosmossdk.io/collections"
	"cosmossdk.io/core/address"
	corestore "cosmossdk.io/core/store"
	sdkmath "cosmossdk.io/math"
	"cosmossdk.io/x/nft"
	"github.com/cosmos/cosmos-sdk/codec"
	sdk "github.com/cosmos/cosmos-sdk/types"
	"github.com/cosmos/gogoproto/proto"

	"github.com/slipperyjar/degen-chain/chain/accounts"
	"github.com/slipperyjar/degen-chain/chain/app/params"
	"github.com/slipperyjar/degen-chain/chain/x/nftmarket/types"
)

// Keeper of x/nftmarket.
type Keeper struct {
	cdc          codec.BinaryCodec
	storeService corestore.KVStoreService
	addressCodec address.Codec
	authority    []byte
	moduleAddr   sdk.AccAddress

	authKeeper      types.AccountKeeper
	bankKeeper      types.BankKeeper
	nftKeeper       types.NFTKeeper
	nftlaunchKeeper types.NFTLaunchKeeper

	Schema     collections.Schema
	Params     collections.Item[types.Params]
	ListingSeq collections.Sequence
	OfferSeq   collections.Sequence
	Listings   collections.Map[uint64, types.Listing]
	Offers     collections.Map[uint64, types.Offer]

	// ListingByNft maps (collection, nft id) → listing id (one listing per NFT).
	ListingByNft collections.Map[collections.Pair[string, string], uint64]
	// ListingsByPrice is the set of (collection, price key, listing id): floor-first order.
	ListingsByPrice collections.KeySet[collections.Triple[string, []byte, uint64]]
	// ListingsBySeller is the set of (seller, listing id).
	ListingsBySeller collections.KeySet[collections.Pair[[]byte, uint64]]
	// ListingExpiry is the set of (ExpiryKey(expires_at), listing id) for the EndBlocker.
	ListingExpiry collections.KeySet[collections.Pair[int64, uint64]]
	// ItemOffersByNft is the set of (collection, nft id, price key, offer id).
	ItemOffersByNft collections.KeySet[collections.Quad[string, string, []byte, uint64]]
	// CollectionOffers is the set of (collection, price key, offer id).
	CollectionOffers collections.KeySet[collections.Triple[string, []byte, uint64]]
	// OffersByBidder is the set of (bidder, offer id).
	OffersByBidder collections.KeySet[collections.Pair[[]byte, uint64]]
	// OfferExpiry is the set of (ExpiryKey(expires_at), offer id) for the EndBlocker.
	OfferExpiry collections.KeySet[collections.Pair[int64, uint64]]
}

// NewKeeper creates the x/nftmarket keeper. authority may send MsgUpdateParams (gov by default).
func NewKeeper(
	cdc codec.BinaryCodec,
	storeService corestore.KVStoreService,
	addressCodec address.Codec,
	authority []byte,
	authKeeper types.AccountKeeper,
	bankKeeper types.BankKeeper,
	nftKeeper types.NFTKeeper,
	nftlaunchKeeper types.NFTLaunchKeeper,
) Keeper {
	if _, err := addressCodec.BytesToString(authority); err != nil {
		panic(fmt.Sprintf("invalid x/nftmarket authority: %v", err))
	}
	moduleAddr := authKeeper.GetModuleAddress(types.ModuleName)
	if moduleAddr == nil {
		panic("the x/nftmarket module account is not registered")
	}

	sb := collections.NewSchemaBuilder(storeService)
	k := Keeper{
		cdc:             cdc,
		storeService:    storeService,
		addressCodec:    addressCodec,
		authority:       authority,
		moduleAddr:      moduleAddr,
		authKeeper:      authKeeper,
		bankKeeper:      bankKeeper,
		nftKeeper:       nftKeeper,
		nftlaunchKeeper: nftlaunchKeeper,

		Params:     collections.NewItem(sb, types.ParamsKey, "params", codec.CollValue[types.Params](cdc)),
		ListingSeq: collections.NewSequence(sb, types.ListingSeqKey, "listing_seq"),
		OfferSeq:   collections.NewSequence(sb, types.OfferSeqKey, "offer_seq"),
		Listings:   collections.NewMap(sb, types.ListingsKey, "listings", collections.Uint64Key, codec.CollValue[types.Listing](cdc)),
		Offers:     collections.NewMap(sb, types.OffersKey, "offers", collections.Uint64Key, codec.CollValue[types.Offer](cdc)),
		ListingByNft: collections.NewMap(sb, types.ListingByNftKey, "listing_by_nft",
			collections.PairKeyCodec(collections.StringKey, collections.StringKey), collections.Uint64Value),
		ListingsByPrice: collections.NewKeySet(sb, types.ListingsByPrice, "listings_by_price",
			collections.TripleKeyCodec(collections.StringKey, collections.BytesKey, collections.Uint64Key)),
		ListingsBySeller: collections.NewKeySet(sb, types.ListingsBySeller, "listings_by_seller",
			collections.PairKeyCodec(collections.BytesKey, collections.Uint64Key)),
		ListingExpiry: collections.NewKeySet(sb, types.ListingExpiry, "listing_expiry",
			collections.PairKeyCodec(collections.Int64Key, collections.Uint64Key)),
		ItemOffersByNft: collections.NewKeySet(sb, types.ItemOffersByNft, "item_offers_by_nft",
			collections.QuadKeyCodec(collections.StringKey, collections.StringKey, collections.BytesKey, collections.Uint64Key)),
		CollectionOffers: collections.NewKeySet(sb, types.CollOffersByColl, "collection_offers",
			collections.TripleKeyCodec(collections.StringKey, collections.BytesKey, collections.Uint64Key)),
		OffersByBidder: collections.NewKeySet(sb, types.OffersByBidder, "offers_by_bidder",
			collections.PairKeyCodec(collections.BytesKey, collections.Uint64Key)),
		OfferExpiry: collections.NewKeySet(sb, types.OfferExpiry, "offer_expiry",
			collections.PairKeyCodec(collections.Int64Key, collections.Uint64Key)),
	}
	schema, err := sb.Build()
	if err != nil {
		panic(err)
	}
	k.Schema = schema
	return k
}

// GetAuthority returns the bech32 authority address.
func (k Keeper) GetAuthority() string {
	s, _ := k.addressCodec.BytesToString(k.authority)
	return s
}

// ModuleAddress returns the escrow account of x/nftmarket.
func (k Keeper) ModuleAddress() sdk.AccAddress {
	return k.moduleAddr
}

func nativeCoins(amount sdkmath.Int) sdk.Coins {
	return sdk.NewCoins(sdk.NewCoin(params.BaseDenom, amount))
}

func blockTime(ctx context.Context) time.Time {
	return sdk.UnwrapSDKContext(ctx).BlockTime()
}

func emit(ctx context.Context, ev proto.Message) error {
	return sdk.UnwrapSDKContext(ctx).EventManager().EmitTypedEvent(ev)
}

// GetListing returns a listing or ErrListingNotFound.
func (k Keeper) GetListing(ctx context.Context, id uint64) (types.Listing, error) {
	l, err := k.Listings.Get(ctx, id)
	if errors.Is(err, collections.ErrNotFound) {
		return l, types.ErrListingNotFound.Wrapf("listing %d", id)
	}
	return l, err
}

// GetOffer returns an offer or ErrOfferNotFound.
func (k Keeper) GetOffer(ctx context.Context, id uint64) (types.Offer, error) {
	o, err := k.Offers.Get(ctx, id)
	if errors.Is(err, collections.ErrNotFound) {
		return o, types.ErrOfferNotFound.Wrapf("offer %d", id)
	}
	return o, err
}

func (k Keeper) addListing(ctx context.Context, l types.Listing) error {
	seller, err := k.addressCodec.StringToBytes(l.Seller)
	if err != nil {
		return err
	}
	if err := k.Listings.Set(ctx, l.Id, l); err != nil {
		return err
	}
	if err := k.ListingByNft.Set(ctx, collections.Join(l.Collection, l.NftId), l.Id); err != nil {
		return err
	}
	if err := k.ListingsByPrice.Set(ctx, collections.Join3(l.Collection, types.PriceKey(l.Price), l.Id)); err != nil {
		return err
	}
	if err := k.ListingsBySeller.Set(ctx, collections.Join(seller, l.Id)); err != nil {
		return err
	}
	if l.ExpiresAt != nil {
		return k.ListingExpiry.Set(ctx, collections.Join(types.ExpiryKey(*l.ExpiresAt), l.Id))
	}
	return nil
}

func (k Keeper) removeListing(ctx context.Context, l types.Listing) error {
	seller, err := k.addressCodec.StringToBytes(l.Seller)
	if err != nil {
		return err
	}
	if err := k.Listings.Remove(ctx, l.Id); err != nil {
		return err
	}
	if err := k.ListingByNft.Remove(ctx, collections.Join(l.Collection, l.NftId)); err != nil {
		return err
	}
	if err := k.ListingsByPrice.Remove(ctx, collections.Join3(l.Collection, types.PriceKey(l.Price), l.Id)); err != nil {
		return err
	}
	if err := k.ListingsBySeller.Remove(ctx, collections.Join(seller, l.Id)); err != nil {
		return err
	}
	if l.ExpiresAt != nil {
		return k.ListingExpiry.Remove(ctx, collections.Join(types.ExpiryKey(*l.ExpiresAt), l.Id))
	}
	return nil
}

func (k Keeper) addOffer(ctx context.Context, o types.Offer) error {
	bidder, err := k.addressCodec.StringToBytes(o.Bidder)
	if err != nil {
		return err
	}
	if err := k.Offers.Set(ctx, o.Id, o); err != nil {
		return err
	}
	price := types.PriceKey(o.PricePerItem)
	if o.Kind == types.OFFER_KIND_ITEM {
		err = k.ItemOffersByNft.Set(ctx, collections.Join4(o.Collection, o.NftId, price, o.Id))
	} else {
		err = k.CollectionOffers.Set(ctx, collections.Join3(o.Collection, price, o.Id))
	}
	if err != nil {
		return err
	}
	if err := k.OffersByBidder.Set(ctx, collections.Join(bidder, o.Id)); err != nil {
		return err
	}
	if o.ExpiresAt != nil {
		return k.OfferExpiry.Set(ctx, collections.Join(types.ExpiryKey(*o.ExpiresAt), o.Id))
	}
	return nil
}

func (k Keeper) removeOffer(ctx context.Context, o types.Offer) error {
	bidder, err := k.addressCodec.StringToBytes(o.Bidder)
	if err != nil {
		return err
	}
	if err := k.Offers.Remove(ctx, o.Id); err != nil {
		return err
	}
	price := types.PriceKey(o.PricePerItem)
	if o.Kind == types.OFFER_KIND_ITEM {
		err = k.ItemOffersByNft.Remove(ctx, collections.Join4(o.Collection, o.NftId, price, o.Id))
	} else {
		err = k.CollectionOffers.Remove(ctx, collections.Join3(o.Collection, price, o.Id))
	}
	if err != nil {
		return err
	}
	if err := k.OffersByBidder.Remove(ctx, collections.Join(bidder, o.Id)); err != nil {
		return err
	}
	if o.ExpiresAt != nil {
		return k.OfferExpiry.Remove(ctx, collections.Join(types.ExpiryKey(*o.ExpiresAt), o.Id))
	}
	return nil
}

// transferNFT moves an NFT through the x/nft keeper and emits the standard
// cosmos.nft.v1beta1.EventSend, which keeper transfers do not emit by themselves: the indexer
// tracks ownership from x/nft events alone.
func (k Keeper) transferNFT(ctx context.Context, classID, nftID string, from, to sdk.AccAddress) error {
	if err := k.nftKeeper.Transfer(ctx, classID, nftID, to); err != nil {
		return err
	}
	fromStr, err := k.addressCodec.BytesToString(from)
	if err != nil {
		return err
	}
	toStr, err := k.addressCodec.BytesToString(to)
	if err != nil {
		return err
	}
	return emit(ctx, &nft.EventSend{ClassId: classID, Id: nftID, Sender: fromStr, Receiver: toStr})
}

func (k Keeper) checkUser(ctx context.Context, addr sdk.AccAddress) error {
	if err := accounts.CheckWallet(ctx, k.authKeeper, k.bankKeeper, addr); err != nil {
		return types.ErrInvalidAddress.Wrap(err.Error())
	}
	return nil
}

func (k Keeper) checkTransferable(ctx context.Context, classID string) error {
	ok, err := k.nftlaunchKeeper.IsTransferable(ctx, classID)
	if err != nil {
		return err
	}
	if !ok {
		return types.ErrNotTransferable.Wrapf("%s is a soulbound collection", classID)
	}
	return nil
}
