package keeper

import (
	"context"

	"cosmossdk.io/collections"
	sdk "github.com/cosmos/cosmos-sdk/types"
	"github.com/cosmos/cosmos-sdk/types/query"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"

	"github.com/slipperyjar/degen-chain/chain/app/params"
	"github.com/slipperyjar/degen-chain/chain/x/names/types"
)

type queryServer struct {
	k Keeper
}

var _ types.QueryServer = queryServer{}

// NewQueryServerImpl returns the x/names Query service.
func NewQueryServerImpl(k Keeper) types.QueryServer {
	return queryServer{k: k}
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

// Resolve implements types.QueryServer.
func (q queryServer) Resolve(ctx context.Context, req *types.QueryResolveRequest) (*types.QueryResolveResponse, error) {
	if req == nil {
		return nil, status.Error(codes.InvalidArgument, "invalid request")
	}
	name := types.TrimTLD(req.Name)
	if err := types.ValidateName(name); err != nil {
		return nil, status.Error(codes.InvalidArgument, err.Error())
	}
	r, found, err := q.k.getRecord(ctx, name)
	if err != nil {
		return nil, status.Error(codes.Internal, err.Error())
	}
	if !found {
		return nil, status.Errorf(codes.NotFound, "%s is not registered", name)
	}
	st, err := q.k.Status(ctx, r)
	if err != nil {
		return nil, status.Error(codes.Internal, err.Error())
	}
	res := &types.QueryResolveResponse{Record: r, Status: st}
	switch st {
	case types.NAME_STATUS_AVAILABLE:
		return nil, status.Errorf(codes.NotFound, "%s expired and is available", name)
	case types.NAME_STATUS_ACTIVE:
		res.Address = r.Owner
		res.AvatarVerified = q.k.AvatarVerified(ctx, r)
	}
	return res, nil
}

// Reverse implements types.QueryServer.
func (q queryServer) Reverse(ctx context.Context, req *types.QueryReverseRequest) (*types.QueryReverseResponse, error) {
	if req == nil {
		return nil, status.Error(codes.InvalidArgument, "invalid request")
	}
	addr, err := q.k.addressCodec.StringToBytes(req.Address)
	if err != nil {
		return nil, status.Error(codes.InvalidArgument, "address: "+err.Error())
	}
	r, ok, err := q.k.PrimaryName(ctx, addr)
	if err != nil {
		return nil, status.Error(codes.Internal, err.Error())
	}
	if !ok {
		return nil, status.Errorf(codes.NotFound, "%s has no active primary name", req.Address)
	}
	return &types.QueryReverseResponse{Name: r.Name, Record: r, AvatarVerified: q.k.AvatarVerified(ctx, r)}, nil
}

// NamesByOwner implements types.QueryServer.
func (q queryServer) NamesByOwner(ctx context.Context, req *types.QueryNamesByOwnerRequest) (*types.QueryNamesByOwnerResponse, error) {
	if req == nil {
		return nil, status.Error(codes.InvalidArgument, "invalid request")
	}
	owner, err := q.k.addressCodec.StringToBytes(req.Owner)
	if err != nil {
		return nil, status.Error(codes.InvalidArgument, "owner: "+err.Error())
	}
	p, err := q.k.Params.Get(ctx)
	if err != nil {
		return nil, status.Error(codes.Internal, err.Error())
	}
	now := sdk.UnwrapSDKContext(ctx).BlockTime()
	type key = collections.Pair[[]byte, string]
	names, page, err := query.CollectionFilteredPaginate(ctx, q.k.NamesByOwner, req.Pagination,
		func(k key, _ collections.NoValue) (bool, error) {
			r, err := q.k.Names.Get(ctx, k.K2())
			if err != nil {
				return false, err
			}
			return r.Status(now, p.GracePeriod) != types.NAME_STATUS_AVAILABLE, nil
		},
		func(k key, _ collections.NoValue) (types.OwnedName, error) {
			r, err := q.k.Names.Get(ctx, k.K2())
			if err != nil {
				return types.OwnedName{}, err
			}
			return types.OwnedName{Record: r, Status: r.Status(now, p.GracePeriod)}, nil
		},
		query.WithCollectionPaginationPairPrefix[[]byte, string](owner))
	if err != nil {
		return nil, status.Error(codes.InvalidArgument, err.Error())
	}
	return &types.QueryNamesByOwnerResponse{Names: names, Pagination: page}, nil
}

// Price implements types.QueryServer.
func (q queryServer) Price(ctx context.Context, req *types.QueryPriceRequest) (*types.QueryPriceResponse, error) {
	if req == nil {
		return nil, status.Error(codes.InvalidArgument, "invalid request")
	}
	name := types.TrimTLD(req.Name)
	if err := types.ValidateName(name); err != nil {
		return nil, status.Error(codes.InvalidArgument, err.Error())
	}
	p, err := q.k.Params.Get(ctx)
	if err != nil {
		return nil, status.Error(codes.Internal, err.Error())
	}
	if err := types.ValidateYears(req.Years, p); err != nil {
		return nil, status.Error(codes.InvalidArgument, err.Error())
	}
	r, found, err := q.k.getRecord(ctx, name)
	if err != nil {
		return nil, status.Error(codes.Internal, err.Error())
	}
	available := !found || r.Status(sdk.UnwrapSDKContext(ctx).BlockTime(), p.GracePeriod) == types.NAME_STATUS_AVAILABLE
	return &types.QueryPriceResponse{
		Price:        sdk.NewCoin(params.BaseDenom, price(p, name, req.Years)),
		PricePerYear: sdk.NewCoin(params.BaseDenom, p.PricePerYear(name)),
		Available:    available,
	}, nil
}
