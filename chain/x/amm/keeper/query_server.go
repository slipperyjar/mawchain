package keeper

import (
	"context"

	"cosmossdk.io/collections"
	sdkmath "cosmossdk.io/math"
	sdk "github.com/cosmos/cosmos-sdk/types"
	"github.com/cosmos/cosmos-sdk/types/query"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"

	"github.com/slipperyjar/degen-chain/chain/x/amm/types"
)

type queryServer struct {
	k Keeper
}

var _ types.QueryServer = queryServer{}

// NewQueryServerImpl returns the x/amm Query service.
func NewQueryServerImpl(k Keeper) types.QueryServer {
	return queryServer{k: k}
}

// grpcError maps module errors to gRPC codes so that REST returns 400/404 instead of 500.
func grpcError(err error) error {
	switch {
	case err == nil:
		return nil
	case types.ErrPoolNotFound.Is(err):
		return status.Error(codes.NotFound, err.Error())
	case types.ErrInvalidRoute.Is(err), types.ErrInvalidAmount.Is(err), types.ErrInvalidDenom.Is(err),
		types.ErrZeroOutput.Is(err), types.ErrInsufficientLiquidity.Is(err), types.ErrOverflow.Is(err),
		types.ErrInvalidFeeTier.Is(err):
		return status.Error(codes.InvalidArgument, err.Error())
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

// Pool implements types.QueryServer.
func (q queryServer) Pool(ctx context.Context, req *types.QueryPoolRequest) (*types.QueryPoolResponse, error) {
	if req == nil {
		return nil, status.Error(codes.InvalidArgument, "invalid request")
	}
	p, err := q.k.GetPool(ctx, req.PoolId)
	if err != nil {
		return nil, grpcError(err)
	}
	return &types.QueryPoolResponse{Pool: p}, nil
}

// Pools implements types.QueryServer.
func (q queryServer) Pools(ctx context.Context, req *types.QueryPoolsRequest) (*types.QueryPoolsResponse, error) {
	if req == nil {
		return nil, status.Error(codes.InvalidArgument, "invalid request")
	}
	pools, page, err := query.CollectionPaginate(ctx, q.k.Pools, req.Pagination,
		func(_ uint64, p types.Pool) (types.Pool, error) { return p, nil })
	if err != nil {
		return nil, status.Error(codes.InvalidArgument, err.Error())
	}
	return &types.QueryPoolsResponse{Pools: pools, Pagination: page}, nil
}

// PoolsByDenom implements types.QueryServer.
func (q queryServer) PoolsByDenom(ctx context.Context, req *types.QueryPoolsByDenomRequest) (*types.QueryPoolsByDenomResponse, error) {
	if req == nil || req.Denom == "" {
		return nil, status.Error(codes.InvalidArgument, "denom is required")
	}
	if err := sdk.ValidateDenom(req.Denom); err != nil {
		return nil, status.Error(codes.InvalidArgument, err.Error())
	}
	pools, page, err := query.CollectionPaginate(ctx, q.k.PoolsByDenom, req.Pagination,
		func(key collections.Pair[string, uint64], _ collections.NoValue) (types.Pool, error) {
			return q.k.GetPool(ctx, key.K2())
		}, query.WithCollectionPaginationPairPrefix[string, uint64](req.Denom))
	if err != nil {
		return nil, status.Error(codes.InvalidArgument, err.Error())
	}
	return &types.QueryPoolsByDenomResponse{Pools: pools, Pagination: page}, nil
}

// PoolByPair implements types.QueryServer.
func (q queryServer) PoolByPair(ctx context.Context, req *types.QueryPoolByPairRequest) (*types.QueryPoolByPairResponse, error) {
	if req == nil || req.DenomA == "" || req.DenomB == "" {
		return nil, status.Error(codes.InvalidArgument, "denom_a and denom_b are required")
	}
	p, err := q.k.GetPoolByPair(ctx, req.DenomA, req.DenomB, req.FeeBps)
	if err != nil {
		return nil, grpcError(err)
	}
	return &types.QueryPoolByPairResponse{Pool: p}, nil
}

// QuoteExactIn implements types.QueryServer.
func (q queryServer) QuoteExactIn(ctx context.Context, req *types.QueryQuoteExactInRequest) (*types.QueryQuoteExactInResponse, error) {
	if req == nil || req.DenomIn == "" || req.AmountIn == "" {
		return nil, status.Error(codes.InvalidArgument, "denom_in, amount_in and pool_ids are required")
	}
	amountIn, err := parseAmount("amount_in", req.AmountIn)
	if err != nil {
		return nil, err
	}
	routes, _, err := q.k.RoutesFromPoolIDs(ctx, req.DenomIn, req.PoolIds, true)
	if err != nil {
		return nil, grpcError(err)
	}
	plan, err := q.k.PlanExactIn(ctx, routes, sdk.Coin{Denom: req.DenomIn, Amount: amountIn})
	if err != nil {
		return nil, grpcError(err)
	}
	return &types.QueryQuoteExactInResponse{AmountOut: plan.Out, Routes: routes, Hops: plan.Hops}, nil
}

// QuoteExactOut implements types.QueryServer.
func (q queryServer) QuoteExactOut(ctx context.Context, req *types.QueryQuoteExactOutRequest) (*types.QueryQuoteExactOutResponse, error) {
	if req == nil || req.DenomOut == "" || req.AmountOut == "" {
		return nil, status.Error(codes.InvalidArgument, "denom_out, amount_out and pool_ids are required")
	}
	amountOut, err := parseAmount("amount_out", req.AmountOut)
	if err != nil {
		return nil, err
	}
	routes, denomIn, err := q.k.RoutesFromPoolIDs(ctx, req.DenomOut, req.PoolIds, false)
	if err != nil {
		return nil, grpcError(err)
	}
	plan, err := q.k.PlanExactOut(ctx, routes, sdk.Coin{Denom: req.DenomOut, Amount: amountOut})
	if err != nil {
		return nil, grpcError(err)
	}
	return &types.QueryQuoteExactOutResponse{AmountIn: plan.AmountIn, DenomIn: denomIn, Routes: routes, Hops: plan.Hops}, nil
}

// parseAmount parses a base-10 integer amount of a query request (InvalidArgument otherwise).
func parseAmount(name, s string) (sdkmath.Int, error) {
	v, ok := sdkmath.NewIntFromString(s)
	if !ok { // also refuses values beyond 256 bits
		return sdkmath.Int{}, status.Errorf(codes.InvalidArgument, "%s %q is not an integer in range", name, s)
	}
	return v, nil
}
