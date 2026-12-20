package keeper

import (
	"context"
	"errors"

	"cosmossdk.io/collections"
	sdkmath "cosmossdk.io/math"
	"github.com/cosmos/cosmos-sdk/types/query"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"

	"github.com/slipperyjar/degen-chain/chain/x/bridge/types"
	tokentypes "github.com/slipperyjar/degen-chain/chain/x/token/types"
)

type queryServer struct {
	k Keeper
}

var _ types.QueryServer = queryServer{}

// NewQueryServerImpl returns the x/bridge Query service.
func NewQueryServerImpl(k Keeper) types.QueryServer {
	return queryServer{k: k}
}

// Params implements types.QueryServer.
func (q queryServer) Params(ctx context.Context, _ *types.QueryParamsRequest) (*types.QueryParamsResponse, error) {
	p, err := q.k.Params.Get(ctx)
	if err != nil {
		return nil, status.Error(codes.Internal, err.Error())
	}
	return &types.QueryParamsResponse{Params: p}, nil
}

// Inbound implements types.QueryServer.
func (q queryServer) Inbound(ctx context.Context, req *types.QueryInboundRequest) (*types.QueryInboundResponse, error) {
	if req == nil {
		return nil, status.Error(codes.InvalidArgument, "empty request")
	}
	in, err := q.k.GetInbound(ctx, req.Chain, req.OriginTxId, req.EventIndex)
	if errors.Is(err, types.ErrInboundNotFound) {
		return nil, status.Error(codes.NotFound, err.Error())
	} else if err != nil {
		return nil, status.Error(codes.Internal, err.Error())
	}
	p, err := q.k.Params.Get(ctx)
	if err != nil {
		return nil, status.Error(codes.Internal, err.Error())
	}
	return &types.QueryInboundResponse{Inbound: in, Votes: MaxVotes(p, in), Threshold: p.Threshold}, nil
}

// Outbound implements types.QueryServer.
func (q queryServer) Outbound(ctx context.Context, req *types.QueryOutboundRequest) (*types.QueryOutboundResponse, error) {
	if req == nil {
		return nil, status.Error(codes.InvalidArgument, "empty request")
	}
	o, err := q.k.GetOutbound(ctx, req.Id)
	if errors.Is(err, types.ErrOutboundNotFound) {
		return nil, status.Error(codes.NotFound, err.Error())
	} else if err != nil {
		return nil, status.Error(codes.Internal, err.Error())
	}
	p, err := q.k.Params.Get(ctx)
	if err != nil {
		return nil, status.Error(codes.Internal, err.Error())
	}
	res := &types.QueryOutboundResponse{Outbound: o, Threshold: p.Threshold}
	if chain, ok := p.FindChain(o.DestChain); ok {
		if payload, err := ReleasePayload(chain, o); err == nil {
			res.ReleasePayload = payload
		}
		res.Signatures = uint32(len(ValidSignatures(p, chain.Kind, o))) //nolint:gosec // ≤ MaxAttesters
	}
	return res, nil
}

// PendingOutbound implements types.QueryServer.
func (q queryServer) PendingOutbound(ctx context.Context, req *types.QueryPendingOutboundRequest) (*types.QueryPendingOutboundResponse, error) {
	if req == nil || req.Chain == "" {
		return nil, status.Error(codes.InvalidArgument, "chain is required")
	}
	st := req.Status
	if st == types.OUTBOUND_STATUS_UNSPECIFIED {
		st = types.OUTBOUND_STATUS_REQUESTED
	}
	prefix := collections.TripleSuperPrefix[string, int32, uint64](req.Chain, int32(st))
	outs, page, err := query.CollectionPaginate(ctx, q.k.OutboundByStatus, req.Pagination,
		func(key collections.Triple[string, int32, uint64], _ collections.NoValue) (types.Outbound, error) {
			return q.k.GetOutbound(ctx, key.K3())
		},
		func(o *query.CollectionsPaginateOptions[collections.Triple[string, int32, uint64]]) {
			o.Prefix = &prefix
		},
	)
	if err != nil {
		return nil, status.Error(codes.Internal, err.Error())
	}
	return &types.QueryPendingOutboundResponse{Outbounds: outs, Pagination: page}, nil
}

// Limits implements types.QueryServer.
func (q queryServer) Limits(ctx context.Context, req *types.QueryLimitsRequest) (*types.QueryLimitsResponse, error) {
	if req == nil {
		return nil, status.Error(codes.InvalidArgument, "empty request")
	}
	ta, err := parseTA(req.Ta)
	if err != nil {
		return nil, status.Error(codes.InvalidArgument, err.Error())
	}
	p, err := q.k.Params.Get(ctx)
	if err != nil {
		return nil, status.Error(codes.Internal, err.Error())
	}
	asset, ok := p.AssetByTA(tokentypes.TAString(ta))
	if !ok {
		return nil, status.Errorf(codes.NotFound, "%s is not a bridged token", tokentypes.TAString(ta))
	}
	used, next, err := q.k.WindowState(ctx, ta)
	if err != nil {
		return nil, status.Error(codes.Internal, err.Error())
	}
	remaining := asset.DailyLimit.Sub(used)
	if remaining.IsNegative() {
		remaining = sdkmath.ZeroInt()
	}
	totals, err := q.k.totals(ctx, ta)
	if err != nil {
		return nil, status.Error(codes.Internal, err.Error())
	}
	return &types.QueryLimitsResponse{
		Asset: asset, Used: used, Remaining: remaining, NextRelease: next, Totals: totals,
		Supply: q.k.bankKeeper.GetSupply(ctx, tokentypes.DenomFromTA(ta)).Amount,
	}, nil
}

// Status implements types.QueryServer.
func (q queryServer) Status(ctx context.Context, _ *types.QueryStatusRequest) (*types.QueryStatusResponse, error) {
	p, err := q.k.Params.Get(ctx)
	if err != nil {
		return nil, status.Error(codes.Internal, err.Error())
	}
	res := &types.QueryStatusResponse{Paused: p.Paused}
	if res.NextOutboundId, err = q.k.NextOutboundID.Get(ctx); err != nil {
		return nil, status.Error(codes.Internal, err.Error())
	}
	err = q.k.OutboundByStatus.Walk(ctx, nil, func(key collections.Triple[string, int32, uint64]) (bool, error) {
		if key.K2() == int32(types.OUTBOUND_STATUS_REQUESTED) {
			res.RequestedOutbound++
		}
		return false, nil
	})
	if err != nil {
		return nil, status.Error(codes.Internal, err.Error())
	}
	err = q.k.Queue.Walk(ctx, nil, func(uint64, types.InboundKey) (bool, error) {
		res.QueuedInbound++
		return false, nil
	})
	if err != nil {
		return nil, status.Error(codes.Internal, err.Error())
	}
	return res, nil
}
