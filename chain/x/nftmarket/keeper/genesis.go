package keeper

import (
	"context"

	"github.com/slipperyjar/degen-chain/chain/x/nftmarket/types"
)

// InitGenesis stores params, listings, offers and the id sequences. x/nft runs its genesis
// first: every listed NFT must already be owned by the nftmarket module account.
func (k Keeper) InitGenesis(ctx context.Context, gs types.GenesisState) error {
	if err := k.Params.Set(ctx, gs.Params); err != nil {
		return err
	}
	if err := k.ListingSeq.Set(ctx, gs.NextListingId); err != nil {
		return err
	}
	if err := k.OfferSeq.Set(ctx, gs.NextOfferId); err != nil {
		return err
	}
	for _, l := range gs.Listings {
		if owner := k.nftKeeper.GetOwner(ctx, l.Collection, l.NftId); !owner.Equals(k.moduleAddr) {
			return types.ErrNftNotFound.Wrapf("listing %d: %s/%s is not in escrow", l.Id, l.Collection, l.NftId)
		}
		if err := k.addListing(ctx, l); err != nil {
			return err
		}
	}
	for _, o := range gs.Offers {
		if err := k.addOffer(ctx, o); err != nil {
			return err
		}
	}
	return nil
}

// ExportGenesis returns the whole module state.
func (k Keeper) ExportGenesis(ctx context.Context) (*types.GenesisState, error) {
	p, err := k.Params.Get(ctx)
	if err != nil {
		return nil, err
	}
	nextListing, err := k.ListingSeq.Peek(ctx)
	if err != nil {
		return nil, err
	}
	nextOffer, err := k.OfferSeq.Peek(ctx)
	if err != nil {
		return nil, err
	}
	gs := &types.GenesisState{
		Params: p, Listings: []types.Listing{}, Offers: []types.Offer{},
		NextListingId: nextListing, NextOfferId: nextOffer,
	}
	if err := k.Listings.Walk(ctx, nil, func(_ uint64, l types.Listing) (bool, error) {
		gs.Listings = append(gs.Listings, l)
		return false, nil
	}); err != nil {
		return nil, err
	}
	err = k.Offers.Walk(ctx, nil, func(_ uint64, o types.Offer) (bool, error) {
		gs.Offers = append(gs.Offers, o)
		return false, nil
	})
	return gs, err
}
