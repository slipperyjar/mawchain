package keeper

import (
	"context"
	"errors"

	"cosmossdk.io/collections"
	sdk "github.com/cosmos/cosmos-sdk/types"
	"github.com/cosmos/cosmos-sdk/types/query"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"

	"github.com/slipperyjar/degen-chain/chain/x/nftlaunch/types"
)

type queryServer struct {
	k Keeper
}

var _ types.QueryServer = queryServer{}

// NewQueryServerImpl returns the x/nftlaunch Query service.
func NewQueryServerImpl(k Keeper) types.QueryServer {
	return queryServer{k: k}
}

func notFoundOr(err error) error {
	if types.ErrCollectionNotFound.Is(err) || types.ErrNftNotFound.Is(err) {
		return status.Error(codes.NotFound, err.Error())
	}
	return status.Error(codes.Internal, err.Error())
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

// Collection implements types.QueryServer.
func (q queryServer) Collection(ctx context.Context, req *types.QueryCollectionRequest) (*types.QueryCollectionResponse, error) {
	if req == nil || req.Address == "" {
		return nil, status.Error(codes.InvalidArgument, "address is required")
	}
	c, err := q.k.GetCollection(ctx, req.Address)
	if err != nil {
		return nil, notFoundOr(err)
	}
	return &types.QueryCollectionResponse{
		Collection:  c,
		ActivePhase: int32(types.ActivePhase(c.Phases, sdk.UnwrapSDKContext(ctx).BlockTime())), //nolint:gosec // ≤ MaxPhases
		Revealed:    c.Revealed(),
	}, nil
}

// Collections implements types.QueryServer.
func (q queryServer) Collections(ctx context.Context, req *types.QueryCollectionsRequest) (*types.QueryCollectionsResponse, error) {
	if req == nil {
		return nil, status.Error(codes.InvalidArgument, "invalid request")
	}
	cs, page, err := query.CollectionPaginate(ctx, q.k.Collections, req.Pagination,
		func(_ string, c types.Collection) (types.Collection, error) { return c, nil })
	if err != nil {
		return nil, status.Error(codes.InvalidArgument, err.Error())
	}
	return &types.QueryCollectionsResponse{Collections: cs, Pagination: page}, nil
}

// CollectionsByCreator implements types.QueryServer.
func (q queryServer) CollectionsByCreator(ctx context.Context, req *types.QueryCollectionsByCreatorRequest) (*types.QueryCollectionsByCreatorResponse, error) {
	if req == nil {
		return nil, status.Error(codes.InvalidArgument, "invalid request")
	}
	creator, err := q.k.addressCodec.StringToBytes(req.Creator)
	if err != nil {
		return nil, status.Error(codes.InvalidArgument, "creator: "+err.Error())
	}
	cs, page, err := query.CollectionPaginate(ctx, q.k.CollectionsByCreator, req.Pagination,
		func(key collections.Pair[[]byte, string], _ collections.NoValue) (types.Collection, error) {
			return q.k.Collections.Get(ctx, key.K2())
		},
		query.WithCollectionPaginationPairPrefix[[]byte, string](creator))
	if err != nil {
		return nil, status.Error(codes.InvalidArgument, err.Error())
	}
	return &types.QueryCollectionsByCreatorResponse{Collections: cs, Pagination: page}, nil
}

// MintedBy implements types.QueryServer.
func (q queryServer) MintedBy(ctx context.Context, req *types.QueryMintedByRequest) (*types.QueryMintedByResponse, error) {
	if req == nil || req.Collection == "" {
		return nil, status.Error(codes.InvalidArgument, "collection is required")
	}
	addr, err := q.k.addressCodec.StringToBytes(req.Address)
	if err != nil {
		return nil, status.Error(codes.InvalidArgument, "address: "+err.Error())
	}
	c, err := q.k.GetCollection(ctx, req.Collection)
	if err != nil {
		return nil, notFoundOr(err)
	}
	if int(req.PhaseIndex) >= len(c.Phases) {
		return nil, status.Errorf(codes.NotFound, "%s has no phase %d", c.Address, req.PhaseIndex)
	}
	n, err := q.k.MintedBy.Get(ctx, collections.Join3(c.Address, req.PhaseIndex, addr))
	if err != nil && !errors.Is(err, collections.ErrNotFound) {
		return nil, status.Error(codes.Internal, err.Error())
	}
	return &types.QueryMintedByResponse{Count: n}, nil
}

// TokenURI implements types.QueryServer.
func (q queryServer) TokenURI(ctx context.Context, req *types.QueryTokenURIRequest) (*types.QueryTokenURIResponse, error) {
	if req == nil || req.Collection == "" || req.Id == "" {
		return nil, status.Error(codes.InvalidArgument, "collection and id are required")
	}
	c, err := q.k.GetCollection(ctx, req.Collection)
	if err != nil {
		return nil, notFoundOr(err)
	}
	if !q.k.nftKeeper.HasNFT(ctx, c.Address, req.Id) {
		return nil, status.Errorf(codes.NotFound, "nft %s/%s not found", c.Address, req.Id)
	}
	return &types.QueryTokenURIResponse{Uri: c.TokenURI(req.Id)}, nil
}
