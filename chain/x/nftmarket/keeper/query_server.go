package keeper

import (
	"context"
	"errors"

	"cosmossdk.io/collections"
	"github.com/cosmos/cosmos-sdk/types/query"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"

	"github.com/slipperyjar/degen-chain/chain/x/nftmarket/types"
)

type queryServer struct {
	k Keeper
}

var _ types.QueryServer = queryServer{}

// NewQueryServerImpl returns the x/nftmarket Query service.
func NewQueryServerImpl(k Keeper) types.QueryServer {
	return queryServer{k: k}
}

func grpcErr(err error) error {
	if types.ErrListingNotFound.Is(err) || types.ErrOfferNotFound.Is(err) || errors.Is(err, collections.ErrNotFound) {
		return status.Error(codes.NotFound, err.Error())
	}
	return status.Error(codes.Internal, err.Error())
}

// reverseDefault flips the order of a page request: price indexes iterate cheapest first, but
// offers are listed highest first by default.
func reverseDefault(p *query.PageRequest) *query.PageRequest {
	if p == nil {
		return &query.PageRequest{Reverse: true}
	}
	cp := *p
	cp.Reverse = !cp.Reverse
	return &cp
}

// Params implements types.QueryServer.
func (q queryServer) Params(ctx context.Context, req *types.QueryParamsRequest) (*types.QueryParamsResponse, error) {
	if req == nil {
		return nil, status.Error(codes.InvalidArgument, "invalid request")
	}
	p, err := q.k.Params.Get(ctx)
	if err != nil {
		return nil, status.Error(codes.Internal, err.Error())
	}
	return &types.QueryParamsResponse{Params: p}, nil
}

// Listing implements types.QueryServer.
func (q queryServer) Listing(ctx context.Context, req *types.QueryListingRequest) (*types.QueryListingResponse, error) {
	if req == nil {
		return nil, status.Error(codes.InvalidArgument, "invalid request")
	}
	l, err := q.k.GetListing(ctx, req.Id)
	if err != nil {
		return nil, grpcErr(err)
	}
	return &types.QueryListingResponse{Listing: l}, nil
}

// ListingByNft implements types.QueryServer.
func (q queryServer) ListingByNft(ctx context.Context, req *types.QueryListingByNftRequest) (*types.QueryListingByNftResponse, error) {
	if req == nil || req.Collection == "" || req.NftId == "" {
		return nil, status.Error(codes.InvalidArgument, "collection and nft_id are required")
	}
	id, err := q.k.ListingByNft.Get(ctx, collections.Join(req.Collection, req.NftId))
	if err != nil {
		return nil, grpcErr(err)
	}
	l, err := q.k.GetListing(ctx, id)
	if err != nil {
		return nil, grpcErr(err)
	}
	return &types.QueryListingByNftResponse{Listing: l}, nil
}

func (q queryServer) activeListing(ctx context.Context, id uint64) (bool, error) {
	l, err := q.k.GetListing(ctx, id)
	if err != nil {
		return false, err
	}
	return !types.Expired(l.ExpiresAt, blockTime(ctx)), nil
}

func (q queryServer) activeOffer(ctx context.Context, id uint64) (bool, error) {
	o, err := q.k.GetOffer(ctx, id)
	if err != nil {
		return false, err
	}
	return !types.Expired(o.ExpiresAt, blockTime(ctx)), nil
}

// ListingsByCollection implements types.QueryServer.
func (q queryServer) ListingsByCollection(ctx context.Context, req *types.QueryListingsByCollectionRequest) (*types.QueryListingsByCollectionResponse, error) {
	if req == nil || req.Collection == "" {
		return nil, status.Error(codes.InvalidArgument, "collection is required")
	}
	type key = collections.Triple[string, []byte, uint64]
	ls, page, err := query.CollectionFilteredPaginate(ctx, q.k.ListingsByPrice, req.Pagination,
		func(k key, _ collections.NoValue) (bool, error) { return q.activeListing(ctx, k.K3()) },
		func(k key, _ collections.NoValue) (types.Listing, error) { return q.k.GetListing(ctx, k.K3()) },
		func(o *query.CollectionsPaginateOptions[key]) {
			prefix := collections.TriplePrefix[string, []byte, uint64](req.Collection)
			o.Prefix = &prefix
		})
	if err != nil {
		return nil, status.Error(codes.InvalidArgument, err.Error())
	}
	return &types.QueryListingsByCollectionResponse{Listings: ls, Pagination: page}, nil
}

// ListingsBySeller implements types.QueryServer.
func (q queryServer) ListingsBySeller(ctx context.Context, req *types.QueryListingsBySellerRequest) (*types.QueryListingsBySellerResponse, error) {
	if req == nil {
		return nil, status.Error(codes.InvalidArgument, "invalid request")
	}
	seller, err := q.k.addressCodec.StringToBytes(req.Seller)
	if err != nil {
		return nil, status.Error(codes.InvalidArgument, "seller: "+err.Error())
	}
	type key = collections.Pair[[]byte, uint64]
	ls, page, err := query.CollectionFilteredPaginate(ctx, q.k.ListingsBySeller, req.Pagination,
		func(k key, _ collections.NoValue) (bool, error) { return q.activeListing(ctx, k.K2()) },
		func(k key, _ collections.NoValue) (types.Listing, error) { return q.k.GetListing(ctx, k.K2()) },
		query.WithCollectionPaginationPairPrefix[[]byte, uint64](seller))
	if err != nil {
		return nil, status.Error(codes.InvalidArgument, err.Error())
	}
	return &types.QueryListingsBySellerResponse{Listings: ls, Pagination: page}, nil
}

// Offer implements types.QueryServer.
func (q queryServer) Offer(ctx context.Context, req *types.QueryOfferRequest) (*types.QueryOfferResponse, error) {
	if req == nil {
		return nil, status.Error(codes.InvalidArgument, "invalid request")
	}
	o, err := q.k.GetOffer(ctx, req.Id)
	if err != nil {
		return nil, grpcErr(err)
	}
	return &types.QueryOfferResponse{Offer: o}, nil
}

// OffersByNft implements types.QueryServer.
func (q queryServer) OffersByNft(ctx context.Context, req *types.QueryOffersByNftRequest) (*types.QueryOffersByNftResponse, error) {
	if req == nil || req.Collection == "" || req.NftId == "" {
		return nil, status.Error(codes.InvalidArgument, "collection and nft_id are required")
	}
	type key = collections.Quad[string, string, []byte, uint64]
	os, page, err := query.CollectionFilteredPaginate(ctx, q.k.ItemOffersByNft, reverseDefault(req.Pagination),
		func(k key, _ collections.NoValue) (bool, error) { return q.activeOffer(ctx, k.K4()) },
		func(k key, _ collections.NoValue) (types.Offer, error) { return q.k.GetOffer(ctx, k.K4()) },
		func(o *query.CollectionsPaginateOptions[key]) {
			prefix := collections.QuadSuperPrefix[string, string, []byte, uint64](req.Collection, req.NftId)
			o.Prefix = &prefix
		})
	if err != nil {
		return nil, status.Error(codes.InvalidArgument, err.Error())
	}
	return &types.QueryOffersByNftResponse{Offers: os, Pagination: page}, nil
}

// CollectionOffers implements types.QueryServer.
func (q queryServer) CollectionOffers(ctx context.Context, req *types.QueryCollectionOffersRequest) (*types.QueryCollectionOffersResponse, error) {
	if req == nil || req.Collection == "" {
		return nil, status.Error(codes.InvalidArgument, "collection is required")
	}
	type key = collections.Triple[string, []byte, uint64]
	os, page, err := query.CollectionFilteredPaginate(ctx, q.k.CollectionOffers, reverseDefault(req.Pagination),
		func(k key, _ collections.NoValue) (bool, error) { return q.activeOffer(ctx, k.K3()) },
		func(k key, _ collections.NoValue) (types.Offer, error) { return q.k.GetOffer(ctx, k.K3()) },
		func(o *query.CollectionsPaginateOptions[key]) {
			prefix := collections.TriplePrefix[string, []byte, uint64](req.Collection)
			o.Prefix = &prefix
		})
	if err != nil {
		return nil, status.Error(codes.InvalidArgument, err.Error())
	}
	return &types.QueryCollectionOffersResponse{Offers: os, Pagination: page}, nil
}

// OffersByBidder implements types.QueryServer.
func (q queryServer) OffersByBidder(ctx context.Context, req *types.QueryOffersByBidderRequest) (*types.QueryOffersByBidderResponse, error) {
	if req == nil {
		return nil, status.Error(codes.InvalidArgument, "invalid request")
	}
	bidder, err := q.k.addressCodec.StringToBytes(req.Bidder)
	if err != nil {
		return nil, status.Error(codes.InvalidArgument, "bidder: "+err.Error())
	}
	type key = collections.Pair[[]byte, uint64]
	os, page, err := query.CollectionFilteredPaginate(ctx, q.k.OffersByBidder, req.Pagination,
		func(k key, _ collections.NoValue) (bool, error) { return q.activeOffer(ctx, k.K2()) },
		func(k key, _ collections.NoValue) (types.Offer, error) { return q.k.GetOffer(ctx, k.K2()) },
		query.WithCollectionPaginationPairPrefix[[]byte, uint64](bidder))
	if err != nil {
		return nil, status.Error(codes.InvalidArgument, err.Error())
	}
	return &types.QueryOffersByBidderResponse{Offers: os, Pagination: page}, nil
}
