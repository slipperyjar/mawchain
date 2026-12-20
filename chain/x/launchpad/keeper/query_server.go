package keeper

import (
	"context"
	"strings"

	"cosmossdk.io/collections"
	sdkmath "cosmossdk.io/math"
	"github.com/cosmos/cosmos-sdk/types/query"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"

	"github.com/slipperyjar/degen-chain/chain/x/launchpad/types"
	tokentypes "github.com/slipperyjar/degen-chain/chain/x/token/types"
)

type queryServer struct {
	k Keeper
}

var _ types.QueryServer = queryServer{}

// NewQueryServerImpl returns the x/launchpad Query service.
func NewQueryServerImpl(k Keeper) types.QueryServer {
	return queryServer{k: k}
}

func grpcError(err error) error {
	switch {
	case err == nil:
		return nil
	case types.ErrCurveNotFound.Is(err):
		return status.Error(codes.NotFound, err.Error())
	case types.ErrCurveComplete.Is(err):
		return status.Error(codes.FailedPrecondition, err.Error())
	case types.ErrInvalidAmount.Is(err), types.ErrZeroOutput.Is(err), types.ErrInsufficientLiquidity.Is(err),
		types.ErrOverflow.Is(err), tokentypes.ErrInvalidTA.Is(err), tokentypes.ErrInvalidDenom.Is(err):
		return status.Error(codes.InvalidArgument, err.Error())
	}
	return status.Error(codes.Internal, err.Error())
}

// parseID accepts a TA or a "t/{TA}" denom.
func parseID(id string) ([]byte, error) {
	if strings.Contains(id, "/") {
		return tokentypes.TAFromDenom(id)
	}
	return tokentypes.ParseTA(id)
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

// Curve implements types.QueryServer.
func (q queryServer) Curve(ctx context.Context, req *types.QueryCurveRequest) (*types.QueryCurveResponse, error) {
	if req == nil || req.Id == "" {
		return nil, status.Error(codes.InvalidArgument, "id (TA or denom) is required")
	}
	ta, err := parseID(req.Id)
	if err != nil {
		return nil, grpcError(err)
	}
	c, err := q.k.GetCurve(ctx, ta)
	if err != nil {
		return nil, grpcError(err)
	}
	return &types.QueryCurveResponse{Curve: c, ProgressBps: c.Progress()}, nil
}

// Curves implements types.QueryServer.
func (q queryServer) Curves(ctx context.Context, req *types.QueryCurvesRequest) (*types.QueryCurvesResponse, error) {
	if req == nil {
		return nil, status.Error(codes.InvalidArgument, "invalid request")
	}
	var (
		curves []types.Curve
		page   *query.PageResponse
		err    error
	)
	switch req.Filter {
	case types.CURVE_FILTER_ALL:
		curves, page, err = query.CollectionPaginate(ctx, q.k.Curves, req.Pagination,
			func(_ []byte, c types.Curve) (types.Curve, error) { return c, nil })
	case types.CURVE_FILTER_ACTIVE, types.CURVE_FILTER_COMPLETE:
		curves, page, err = query.CollectionPaginate(ctx, q.k.CurvesByStatus, req.Pagination,
			func(key collections.Pair[bool, []byte], _ collections.NoValue) (types.Curve, error) {
				return q.k.GetCurve(ctx, key.K2())
			}, query.WithCollectionPaginationPairPrefix[bool, []byte](req.Filter == types.CURVE_FILTER_COMPLETE))
	default:
		return nil, status.Errorf(codes.InvalidArgument, "unknown filter %s", req.Filter)
	}
	if err != nil {
		return nil, status.Error(codes.InvalidArgument, err.Error())
	}
	return &types.QueryCurvesResponse{Curves: curves, Pagination: page}, nil
}

// CurvesByCreator implements types.QueryServer.
func (q queryServer) CurvesByCreator(ctx context.Context, req *types.QueryCurvesByCreatorRequest) (*types.QueryCurvesByCreatorResponse, error) {
	if req == nil || req.Creator == "" {
		return nil, status.Error(codes.InvalidArgument, "creator is required")
	}
	creator, err := q.k.addressCodec.StringToBytes(req.Creator)
	if err != nil {
		return nil, status.Error(codes.InvalidArgument, err.Error())
	}
	curves, page, err := query.CollectionPaginate(ctx, q.k.CurvesByCreator, req.Pagination,
		func(key collections.Pair[[]byte, []byte], _ collections.NoValue) (types.Curve, error) {
			return q.k.GetCurve(ctx, key.K2())
		}, query.WithCollectionPaginationPairPrefix[[]byte, []byte](creator))
	if err != nil {
		return nil, status.Error(codes.InvalidArgument, err.Error())
	}
	return &types.QueryCurvesByCreatorResponse{Curves: curves, Pagination: page}, nil
}

// QuoteBuy implements types.QueryServer.
func (q queryServer) QuoteBuy(ctx context.Context, req *types.QueryQuoteBuyRequest) (*types.QueryQuoteBuyResponse, error) {
	if req == nil || req.Ta == "" || req.QuoteIn == "" {
		return nil, status.Error(codes.InvalidArgument, "ta and quote_in are required")
	}
	quoteIn, err := parseAmount("quote_in", req.QuoteIn)
	if err != nil {
		return nil, err
	}
	c, p, err := q.tradable(ctx, req.Ta)
	if err != nil {
		return nil, err
	}
	res, err := types.Buy(c.State(), quoteIn, p.FeeParams())
	if err != nil {
		return nil, grpcError(err)
	}
	return &types.QueryQuoteBuyResponse{
		TokensOut: res.TokensOut, QuoteSpent: res.QuoteSpent, QuoteNet: res.QuoteNet,
		FeeTotal: res.Fees.Total, FeeProtocol: res.Fees.Protocol, FeeCreator: res.Fees.Creator,
		Refund: res.Refund, Completes: res.Completes, After: res.State,
		ProgressBpsAfter: types.ProgressBps(c.InitialRealToken, res.State.RToken),
	}, nil
}

// QuoteSell implements types.QueryServer.
func (q queryServer) QuoteSell(ctx context.Context, req *types.QueryQuoteSellRequest) (*types.QueryQuoteSellResponse, error) {
	if req == nil || req.Ta == "" || req.TokensIn == "" {
		return nil, status.Error(codes.InvalidArgument, "ta and tokens_in are required")
	}
	tokensIn, err := parseAmount("tokens_in", req.TokensIn)
	if err != nil {
		return nil, err
	}
	c, p, err := q.tradable(ctx, req.Ta)
	if err != nil {
		return nil, err
	}
	if c.RToken.Add(tokensIn).GT(c.InitialRealToken) {
		return nil, grpcError(types.ErrInsufficientLiquidity.Wrapf("only %s tokens were sold by the curve", c.InitialRealToken.Sub(c.RToken)))
	}
	res, err := types.Sell(c.State(), tokensIn, p.FeeParams())
	if err != nil {
		return nil, grpcError(err)
	}
	return &types.QueryQuoteSellResponse{
		QuoteOut: res.QuoteOut, QuoteGross: res.QuoteGross,
		FeeTotal: res.Fees.Total, FeeProtocol: res.Fees.Protocol, FeeCreator: res.Fees.Creator,
		After: res.State, ProgressBpsAfter: types.ProgressBps(c.InitialRealToken, res.State.RToken),
	}, nil
}

// tradable loads an active curve and the params.
func (q queryServer) tradable(ctx context.Context, id string) (types.Curve, types.Params, error) {
	ta, err := parseID(id)
	if err != nil {
		return types.Curve{}, types.Params{}, grpcError(err)
	}
	c, err := q.k.GetCurve(ctx, ta)
	if err != nil {
		return types.Curve{}, types.Params{}, grpcError(err)
	}
	if c.Complete {
		return types.Curve{}, types.Params{}, grpcError(types.ErrCurveComplete.Wrapf("%s graduated into pool %d", c.Ta, c.GraduatedPoolId))
	}
	p, err := q.k.Params.Get(ctx)
	if err != nil {
		return types.Curve{}, types.Params{}, status.Error(codes.Internal, err.Error())
	}
	return c, p, nil
}

// parseAmount parses a base-10 integer amount of a query request (InvalidArgument otherwise).
func parseAmount(name, s string) (sdkmath.Int, error) {
	v, ok := sdkmath.NewIntFromString(s)
	if !ok { // also refuses values beyond 256 bits
		return sdkmath.Int{}, status.Errorf(codes.InvalidArgument, "%s %q is not an integer in range", name, s)
	}
	return v, nil
}
