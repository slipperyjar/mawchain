package keeper

import (
	"context"
	"time"

	"cosmossdk.io/collections"
	sdkmath "cosmossdk.io/math"
	sdk "github.com/cosmos/cosmos-sdk/types"

	"github.com/slipperyjar/degen-chain/chain/accounts"
	"github.com/slipperyjar/degen-chain/chain/x/nftmarket/types"
)

// List moves an NFT the seller owns into escrow and creates a listing (01 §11).
func (k Keeper) List(ctx context.Context, seller sdk.AccAddress, classID, nftID string, price sdkmath.Int, expiresAt *time.Time) (uint64, error) {
	if err := k.checkUser(ctx, seller); err != nil {
		return 0, err
	}
	if err := types.ValidatePrice(price); err != nil {
		return 0, err
	}
	if err := types.ValidateExpiry(expiresAt, blockTime(ctx)); err != nil {
		return 0, err
	}
	owner := k.nftKeeper.GetOwner(ctx, classID, nftID)
	switch {
	case owner == nil:
		return 0, types.ErrNftNotFound.Wrapf("%s/%s", classID, nftID)
	case owner.Equals(k.moduleAddr):
		return 0, types.ErrAlreadyListed.Wrapf("%s/%s", classID, nftID)
	case !owner.Equals(seller):
		return 0, types.ErrNotOwner.Wrapf("%s/%s", classID, nftID)
	}
	if err := k.checkTransferable(ctx, classID); err != nil {
		return 0, err
	}
	sellerStr, err := k.addressCodec.BytesToString(seller)
	if err != nil {
		return 0, err
	}
	id, err := k.ListingSeq.Next(ctx)
	if err != nil {
		return 0, err
	}
	l := types.Listing{
		Id:            id,
		Collection:    classID,
		NftId:         nftID,
		Seller:        sellerStr,
		Price:         price,
		ExpiresAt:     expiresAt,
		CreatedHeight: sdk.UnwrapSDKContext(ctx).BlockHeight(),
	}
	if err := k.transferNFT(ctx, classID, nftID, seller, k.moduleAddr); err != nil {
		return 0, err
	}
	if err := k.addListing(ctx, l); err != nil {
		return 0, err
	}
	return id, emit(ctx, &types.EventListed{
		ListingId:  id,
		Collection: classID,
		NftId:      nftID,
		Seller:     sellerStr,
		Price:      price.String(),
		ExpiresAt:  expiresAt,
	})
}

// CancelListing returns the NFT of a listing to its seller (also after expiry).
func (k Keeper) CancelListing(ctx context.Context, seller string, id uint64) error {
	l, err := k.GetListing(ctx, id)
	if err != nil {
		return err
	}
	if l.Seller != seller {
		return types.ErrUnauthorized.Wrapf("%s is not the seller of listing %d", seller, id)
	}
	return k.closeListing(ctx, l, types.CLOSE_REASON_CANCELLED) //nolint:misspell // spelled like EventListingCancelled (01 §11)
}

// closeListing returns the escrowed NFT to the seller and removes the listing.
func (k Keeper) closeListing(ctx context.Context, l types.Listing, reason types.CloseReason) error {
	seller, err := k.addressCodec.StringToBytes(l.Seller)
	if err != nil {
		return err
	}
	if err := k.removeListing(ctx, l); err != nil {
		return err
	}
	if err := k.transferNFT(ctx, l.Collection, l.NftId, k.moduleAddr, seller); err != nil {
		return err
	}
	return emit(ctx, &types.EventListingCancelled{
		ListingId: l.Id, Collection: l.Collection, NftId: l.NftId, Seller: l.Seller, Reason: reason,
	})
}

// Buy buys 1..MaxSweep listings atomically: every listing must exist, be unexpired and not
// belong to the buyer, and the total must not exceed maxTotal. For each listing the royalty
// goes to the collection's recipient, the fee to the treasury and the rest to the seller.
func (k Keeper) Buy(ctx context.Context, buyer sdk.AccAddress, ids []uint64, maxTotal sdkmath.Int) (sdkmath.Int, error) {
	if len(ids) < 1 || len(ids) > types.MaxSweep {
		return sdkmath.Int{}, types.ErrInvalidQuantity.Wrapf("%d listings, want 1..%d", len(ids), types.MaxSweep)
	}
	if maxTotal.IsNil() || maxTotal.IsNegative() {
		return sdkmath.Int{}, types.ErrInvalidPrice.Wrap("max_total must be a non-negative integer")
	}
	if err := k.checkUser(ctx, buyer); err != nil {
		return sdkmath.Int{}, err
	}
	buyerStr, err := k.addressCodec.BytesToString(buyer)
	if err != nil {
		return sdkmath.Int{}, err
	}
	now := blockTime(ctx)
	seen := make(map[uint64]bool, len(ids))
	listings := make([]types.Listing, 0, len(ids))
	total := sdkmath.ZeroInt()
	for _, id := range ids {
		if seen[id] {
			return sdkmath.Int{}, types.ErrDuplicateListing.Wrapf("listing %d", id)
		}
		seen[id] = true
		l, err := k.GetListing(ctx, id)
		if err != nil {
			return sdkmath.Int{}, err
		}
		if types.Expired(l.ExpiresAt, now) {
			return sdkmath.Int{}, types.ErrListingExpired.Wrapf("listing %d expired at %s", id, l.ExpiresAt.UTC())
		}
		if l.Seller == buyerStr {
			return sdkmath.Int{}, types.ErrSelfTrade.Wrapf("listing %d", id)
		}
		total = total.Add(l.Price)
		listings = append(listings, l)
	}
	if total.GT(maxTotal) {
		return sdkmath.Int{}, types.ErrMaxTotalExceeded.Wrapf("total %s > max_total %s", total, maxTotal)
	}

	p, err := k.Params.Get(ctx)
	if err != nil {
		return sdkmath.Int{}, err
	}
	for _, l := range listings {
		seller, err := k.addressCodec.StringToBytes(l.Seller)
		if err != nil {
			return sdkmath.Int{}, err
		}
		royaltyBps, recipient, err := k.nftlaunchKeeper.Royalty(ctx, l.Collection)
		if err != nil {
			return sdkmath.Int{}, err
		}
		split := types.SettleSale(l.Price, royaltyBps, p.MarketFeeBps)
		if split.Royalty.IsPositive() {
			if err := k.bankKeeper.SendCoins(ctx, buyer, recipient, nativeCoins(split.Royalty)); err != nil {
				return sdkmath.Int{}, err
			}
		}
		if split.Fee.IsPositive() {
			if err := k.bankKeeper.SendCoinsFromAccountToModule(ctx, buyer, accounts.Treasury, nativeCoins(split.Fee)); err != nil {
				return sdkmath.Int{}, err
			}
		}
		if split.Seller.IsPositive() {
			if err := k.bankKeeper.SendCoins(ctx, buyer, seller, nativeCoins(split.Seller)); err != nil {
				return sdkmath.Int{}, err
			}
		}
		if err := k.removeListing(ctx, l); err != nil {
			return sdkmath.Int{}, err
		}
		if err := k.transferNFT(ctx, l.Collection, l.NftId, k.moduleAddr, buyer); err != nil {
			return sdkmath.Int{}, err
		}
		if err := emit(ctx, &types.EventSale{
			Collection:       l.Collection,
			NftId:            l.NftId,
			Seller:           l.Seller,
			Buyer:            buyerStr,
			Price:            l.Price.String(),
			Royalty:          split.Royalty.String(),
			RoyaltyRecipient: addrString(k, recipient),
			Fee:              split.Fee.String(),
			ListingId:        l.Id,
			Kind:             types.SALE_KIND_LISTING,
		}); err != nil {
			return sdkmath.Int{}, err
		}
	}
	return total, nil
}

// addrString encodes an optional address ("" for nil).
func addrString(k Keeper, addr sdk.AccAddress) string {
	if len(addr) == 0 {
		return ""
	}
	s, _ := k.addressCodec.BytesToString(addr)
	return s
}

// OfferRequest is the input of MakeOffer / MakeCollectionOffer.
type OfferRequest struct {
	Bidder       sdk.AccAddress
	Collection   string
	NftID        string // empty for a collection offer
	PricePerItem sdkmath.Int
	Quantity     uint32
	ExpiresAt    *time.Time
}

// MakeOffer escrows price_per_item × quantity from the bidder: an item offer (NftID set,
// quantity 1) on an NFT the bidder does not hold, or a collection offer on any NFT of a class.
func (k Keeper) MakeOffer(ctx context.Context, req OfferRequest) (uint64, error) {
	if err := k.checkUser(ctx, req.Bidder); err != nil {
		return 0, err
	}
	if err := types.ValidatePrice(req.PricePerItem); err != nil {
		return 0, err
	}
	if err := types.ValidateExpiry(req.ExpiresAt, blockTime(ctx)); err != nil {
		return 0, err
	}
	if !k.nftKeeper.HasClass(ctx, req.Collection) {
		return 0, types.ErrCollectionUnknown.Wrap(req.Collection)
	}
	if err := k.checkTransferable(ctx, req.Collection); err != nil {
		return 0, err
	}
	bidder, err := k.addressCodec.BytesToString(req.Bidder)
	if err != nil {
		return 0, err
	}
	kind := types.OFFER_KIND_COLLECTION
	if req.NftID != "" {
		kind = types.OFFER_KIND_ITEM
		if req.Quantity != 1 {
			return 0, types.ErrInvalidQuantity.Wrap("an item offer has quantity 1")
		}
		if !k.nftKeeper.HasNFT(ctx, req.Collection, req.NftID) {
			return 0, types.ErrNftNotFound.Wrapf("%s/%s", req.Collection, req.NftID)
		}
		if holder, _, err := k.holder(ctx, req.Collection, req.NftID); err != nil {
			return 0, err
		} else if holder.Equals(req.Bidder) {
			return 0, types.ErrSelfTrade.Wrapf("%s already holds %s/%s", bidder, req.Collection, req.NftID)
		}
	} else if req.Quantity < 1 || req.Quantity > types.MaxOfferQuantity {
		return 0, types.ErrInvalidQuantity.Wrapf("quantity %d, want 1..%d", req.Quantity, types.MaxOfferQuantity)
	}

	id, err := k.OfferSeq.Next(ctx)
	if err != nil {
		return 0, err
	}
	o := types.Offer{
		Id:            id,
		Kind:          kind,
		Collection:    req.Collection,
		NftId:         req.NftID,
		Bidder:        bidder,
		PricePerItem:  req.PricePerItem,
		Quantity:      req.Quantity,
		Remaining:     req.Quantity,
		ExpiresAt:     req.ExpiresAt,
		CreatedHeight: sdk.UnwrapSDKContext(ctx).BlockHeight(),
	}
	if err := k.bankKeeper.SendCoinsFromAccountToModule(ctx, req.Bidder, types.ModuleName, nativeCoins(o.Escrow())); err != nil {
		return 0, err
	}
	if err := k.addOffer(ctx, o); err != nil {
		return 0, err
	}
	return id, emit(ctx, &types.EventOfferMade{
		OfferId:      id,
		Kind:         kind,
		Collection:   o.Collection,
		NftId:        o.NftId,
		Bidder:       o.Bidder,
		PricePerItem: o.PricePerItem.String(),
		Quantity:     o.Quantity,
		ExpiresAt:    o.ExpiresAt,
	})
}

// CancelOffer refunds the remaining escrow of an offer to its bidder (also after expiry).
func (k Keeper) CancelOffer(ctx context.Context, bidder string, id uint64) error {
	o, err := k.GetOffer(ctx, id)
	if err != nil {
		return err
	}
	if o.Bidder != bidder {
		return types.ErrUnauthorized.Wrapf("%s is not the bidder of offer %d", bidder, id)
	}
	return k.closeOffer(ctx, o, types.CLOSE_REASON_CANCELLED) //nolint:misspell // spelled like EventOfferCancelled (01 §11)
}

// closeOffer refunds price_per_item × remaining and removes the offer.
func (k Keeper) closeOffer(ctx context.Context, o types.Offer, reason types.CloseReason) error {
	bidder, err := k.addressCodec.StringToBytes(o.Bidder)
	if err != nil {
		return err
	}
	refund := o.Escrow()
	if err := k.removeOffer(ctx, o); err != nil {
		return err
	}
	if refund.IsPositive() {
		if err := k.bankKeeper.SendCoinsFromModuleToAccount(ctx, types.ModuleName, bidder, nativeCoins(refund)); err != nil {
			return err
		}
	}
	return emit(ctx, &types.EventOfferCancelled{
		OfferId: o.Id, Kind: o.Kind, Collection: o.Collection, NftId: o.NftId, Bidder: o.Bidder,
		Refund: refund.String(), Reason: reason,
	})
}

// holder returns who controls an NFT: its owner, or the seller of the listing that escrows it
// (with that listing).
func (k Keeper) holder(ctx context.Context, classID, nftID string) (sdk.AccAddress, *types.Listing, error) {
	owner := k.nftKeeper.GetOwner(ctx, classID, nftID)
	if owner == nil {
		return nil, nil, types.ErrNftNotFound.Wrapf("%s/%s", classID, nftID)
	}
	if !owner.Equals(k.moduleAddr) {
		return owner, nil, nil
	}
	id, err := k.ListingByNft.Get(ctx, collections.Join(classID, nftID))
	if err != nil {
		return nil, nil, types.ErrNftNotFound.Wrapf("%s/%s is in escrow without a listing", classID, nftID)
	}
	l, err := k.GetListing(ctx, id)
	if err != nil {
		return nil, nil, err
	}
	seller, err := k.addressCodec.StringToBytes(l.Seller)
	if err != nil {
		return nil, nil, err
	}
	return seller, &l, nil
}

// AcceptOffer sells the NFT of an item offer to its bidder.
func (k Keeper) AcceptOffer(ctx context.Context, seller sdk.AccAddress, id uint64) error {
	o, err := k.GetOffer(ctx, id)
	if err != nil {
		return err
	}
	if o.Kind != types.OFFER_KIND_ITEM {
		return types.ErrWrongOfferKind.Wrapf("offer %d is a collection offer: use MsgAcceptCollectionOffer", id)
	}
	return k.fillOffer(ctx, seller, o, o.NftId, types.SALE_KIND_OFFER)
}

// AcceptCollectionOffer sells one NFT of the collection to the bidder of a collection offer.
func (k Keeper) AcceptCollectionOffer(ctx context.Context, seller sdk.AccAddress, id uint64, nftID string) error {
	o, err := k.GetOffer(ctx, id)
	if err != nil {
		return err
	}
	if o.Kind != types.OFFER_KIND_COLLECTION {
		return types.ErrWrongOfferKind.Wrapf("offer %d is an item offer: use MsgAcceptOffer", id)
	}
	return k.fillOffer(ctx, seller, o, nftID, types.SALE_KIND_COLLECTION_OFFER)
}

// fillOffer sells nftID to the bidder at price_per_item, paid from escrow. The seller must own
// the NFT or have it listed; a listing is removed first (CLOSE_REASON_SOLD_VIA_OFFER).
func (k Keeper) fillOffer(ctx context.Context, seller sdk.AccAddress, o types.Offer, nftID string, kind types.SaleKind) error {
	if types.Expired(o.ExpiresAt, blockTime(ctx)) {
		return types.ErrOfferExpired.Wrapf("offer %d expired at %s", o.Id, o.ExpiresAt.UTC())
	}
	if err := k.checkTransferable(ctx, o.Collection); err != nil {
		return err
	}
	sellerStr, err := k.addressCodec.BytesToString(seller)
	if err != nil {
		return err
	}
	if sellerStr == o.Bidder {
		return types.ErrSelfTrade.Wrapf("offer %d", o.Id)
	}
	holder, listing, err := k.holder(ctx, o.Collection, nftID)
	if err != nil {
		return err
	}
	if !holder.Equals(seller) {
		return types.ErrNotOwner.Wrapf("%s does not hold %s/%s", sellerStr, o.Collection, nftID)
	}
	bidder, err := k.addressCodec.StringToBytes(o.Bidder)
	if err != nil {
		return err
	}

	from := seller
	if listing != nil {
		if err := k.removeListing(ctx, *listing); err != nil {
			return err
		}
		if err := emit(ctx, &types.EventListingCancelled{
			ListingId: listing.Id, Collection: listing.Collection, NftId: listing.NftId,
			Seller: listing.Seller, Reason: types.CLOSE_REASON_SOLD_VIA_OFFER,
		}); err != nil {
			return err
		}
		from = k.moduleAddr
	}

	p, err := k.Params.Get(ctx)
	if err != nil {
		return err
	}
	royaltyBps, recipient, err := k.nftlaunchKeeper.Royalty(ctx, o.Collection)
	if err != nil {
		return err
	}
	split := types.SettleSale(o.PricePerItem, royaltyBps, p.MarketFeeBps)
	if split.Royalty.IsPositive() {
		if err := k.bankKeeper.SendCoinsFromModuleToAccount(ctx, types.ModuleName, recipient, nativeCoins(split.Royalty)); err != nil {
			return err
		}
	}
	if split.Fee.IsPositive() {
		if err := k.bankKeeper.SendCoinsFromModuleToModule(ctx, types.ModuleName, accounts.Treasury, nativeCoins(split.Fee)); err != nil {
			return err
		}
	}
	if split.Seller.IsPositive() {
		if err := k.bankKeeper.SendCoinsFromModuleToAccount(ctx, types.ModuleName, seller, nativeCoins(split.Seller)); err != nil {
			return err
		}
	}
	if err := k.transferNFT(ctx, o.Collection, nftID, from, bidder); err != nil {
		return err
	}

	o.Remaining--
	if o.Remaining == 0 {
		if err := k.removeOffer(ctx, o); err != nil {
			return err
		}
	} else if err := k.Offers.Set(ctx, o.Id, o); err != nil {
		return err
	}
	return emit(ctx, &types.EventSale{
		Collection:       o.Collection,
		NftId:            nftID,
		Seller:           sellerStr,
		Buyer:            o.Bidder,
		Price:            o.PricePerItem.String(),
		Royalty:          split.Royalty.String(),
		RoyaltyRecipient: addrString(k, recipient),
		Fee:              split.Fee.String(),
		OfferId:          o.Id,
		Kind:             kind,
		OfferRemaining:   o.Remaining,
	})
}
