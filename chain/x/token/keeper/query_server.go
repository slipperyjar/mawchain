package keeper

import (
	"context"
	"strings"

	"cosmossdk.io/collections"
	"github.com/cosmos/cosmos-sdk/types/query"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"

	"github.com/slipperyjar/degen-chain/chain/x/token/types"
)

type queryServer struct {
	k Keeper
}

var _ types.QueryServer = queryServer{}

// NewQueryServerImpl returns the x/token Query service.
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

// Token implements types.QueryServer: id is a TA or a denom.
func (q queryServer) Token(ctx context.Context, req *types.QueryTokenRequest) (*types.QueryTokenResponse, error) {
	if req == nil || req.Id == "" {
		return nil, status.Error(codes.InvalidArgument, "id (TA or denom) is required")
	}
	var (
		token types.Token
		err   error
	)
	if strings.Contains(req.Id, "/") {
		token, err = q.k.GetTokenByDenom(ctx, req.Id)
	} else {
		ta, perr := types.ParseTA(req.Id)
		if perr != nil {
			return nil, status.Error(codes.InvalidArgument, perr.Error())
		}
		token, err = q.k.GetToken(ctx, ta)
	}
	if err != nil {
		if types.ErrTokenNotFound.Is(err) {
			return nil, status.Error(codes.NotFound, err.Error())
		}
		return nil, status.Error(codes.Internal, err.Error())
	}
	return &types.QueryTokenResponse{Token: q.withBankSupply(ctx, token)}, nil
}

// Tokens implements types.QueryServer.
func (q queryServer) Tokens(ctx context.Context, req *types.QueryTokensRequest) (*types.QueryTokensResponse, error) {
	if req == nil {
		return nil, status.Error(codes.InvalidArgument, "invalid request")
	}
	tokens, page, err := query.CollectionPaginate(ctx, q.k.Tokens, req.Pagination,
		func(_ []byte, t types.Token) (types.Token, error) { return q.withBankSupply(ctx, t), nil })
	if err != nil {
		return nil, status.Error(codes.InvalidArgument, err.Error())
	}
	return &types.QueryTokensResponse{Tokens: tokens, Pagination: page}, nil
}

// TokensByCreator implements types.QueryServer.
func (q queryServer) TokensByCreator(ctx context.Context, req *types.QueryTokensByCreatorRequest) (*types.QueryTokensByCreatorResponse, error) {
	if req == nil {
		return nil, status.Error(codes.InvalidArgument, "invalid request")
	}
	creator, err := q.k.addressCodec.StringToBytes(req.Creator)
	if err != nil {
		return nil, status.Errorf(codes.InvalidArgument, "creator: %v", err)
	}
	tokens, page, err := query.CollectionPaginate(ctx, q.k.TokensByCreator, req.Pagination,
		func(key collections.Pair[[]byte, []byte], _ collections.NoValue) (types.Token, error) {
			t, err := q.k.GetToken(ctx, key.K2())
			if err != nil {
				return types.Token{}, err
			}
			return q.withBankSupply(ctx, t), nil
		},
		query.WithCollectionPaginationPairPrefix[[]byte, []byte](creator),
	)
	if err != nil {
		return nil, status.Error(codes.InvalidArgument, err.Error())
	}
	return &types.QueryTokensByCreatorResponse{Tokens: tokens, Pagination: page}, nil
}

// withBankSupply reports the x/bank supply, which is authoritative (and the only source for
// external denoms whose supply x/token does not track).
func (q queryServer) withBankSupply(ctx context.Context, t types.Token) types.Token {
	t.TotalSupply = q.k.bankKeeper.GetSupply(ctx, t.Denom).Amount
	return t
}
