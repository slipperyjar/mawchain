package keeper

import (
	"bytes"
	"context"

	sdk "github.com/cosmos/cosmos-sdk/types"

	"github.com/slipperyjar/degen-chain/chain/accounts"
	"github.com/slipperyjar/degen-chain/chain/x/amm/types"
)

type msgServer struct {
	Keeper
}

var _ types.MsgServer = msgServer{}

// NewMsgServerImpl returns the x/amm Msg service.
func NewMsgServerImpl(k Keeper) types.MsgServer {
	return msgServer{Keeper: k}
}

func (m msgServer) signer(name, addr string) (sdk.AccAddress, error) {
	bz, err := m.addressCodec.StringToBytes(addr)
	if err != nil {
		return nil, types.ErrInvalidAddress.Wrapf("%s: %v", name, err)
	}
	return bz, nil
}

// CreatePool implements types.MsgServer.
func (m msgServer) CreatePool(ctx context.Context, msg *types.MsgCreatePool) (*types.MsgCreatePoolResponse, error) {
	creator, err := m.signer("creator", msg.Creator)
	if err != nil {
		return nil, err
	}
	if msg.AmountA.IsNil() || msg.AmountB.IsNil() {
		return nil, types.ErrInvalidAmount.Wrap("amount_a and amount_b are required")
	}
	if err := types.ValidatePoolDenom(msg.DenomA); err != nil {
		return nil, err
	}
	if err := types.ValidatePoolDenom(msg.DenomB); err != nil {
		return nil, err
	}
	params, err := m.Params.Get(ctx)
	if err != nil {
		return nil, err
	}
	// The fee is charged first; a failed creation reverts the whole tx.
	if params.PoolCreationFee.IsPositive() {
		fee := sdk.NewCoins(params.PoolCreationFee)
		if err := m.bankKeeper.SendCoinsFromAccountToModule(ctx, creator, accounts.Treasury, fee); err != nil {
			return nil, err
		}
	}
	pool, shares, err := m.createPool(ctx, funder{addr: creator},
		sdk.NewCoin(msg.DenomA, msg.AmountA), sdk.NewCoin(msg.DenomB, msg.AmountB), msg.FeeBps, types.POOL_SOURCE_USER)
	if err != nil {
		return nil, err
	}
	return &types.MsgCreatePoolResponse{PoolId: pool.Id, Shares: shares}, nil
}

// AddLiquidity implements types.MsgServer.
func (m msgServer) AddLiquidity(ctx context.Context, msg *types.MsgAddLiquidity) (*types.MsgAddLiquidityResponse, error) {
	sender, err := m.signer("sender", msg.Sender)
	if err != nil {
		return nil, err
	}
	if msg.MaxA.IsNil() || msg.MaxB.IsNil() {
		return nil, types.ErrInvalidAmount.Wrap("max_a and max_b are required")
	}
	shares, a0, a1, err := m.Keeper.AddLiquidity(ctx, sender, msg.PoolId, msg.MaxA, msg.MaxB, msg.MinShares)
	if err != nil {
		return nil, err
	}
	return &types.MsgAddLiquidityResponse{Shares: shares, AmountA: a0, AmountB: a1}, nil
}

// RemoveLiquidity implements types.MsgServer.
func (m msgServer) RemoveLiquidity(ctx context.Context, msg *types.MsgRemoveLiquidity) (*types.MsgRemoveLiquidityResponse, error) {
	sender, err := m.signer("sender", msg.Sender)
	if err != nil {
		return nil, err
	}
	if msg.Shares.IsNil() {
		return nil, types.ErrInvalidAmount.Wrap("shares are required")
	}
	a0, a1, err := m.Keeper.RemoveLiquidity(ctx, sender, msg.PoolId, msg.Shares, msg.MinA, msg.MinB)
	if err != nil {
		return nil, err
	}
	return &types.MsgRemoveLiquidityResponse{AmountA: a0, AmountB: a1}, nil
}

// SwapExactIn implements types.MsgServer.
func (m msgServer) SwapExactIn(ctx context.Context, msg *types.MsgSwapExactIn) (*types.MsgSwapExactInResponse, error) {
	sender, err := m.signer("sender", msg.Sender)
	if err != nil {
		return nil, err
	}
	if err := msg.TokenIn.Validate(); err != nil {
		return nil, types.ErrInvalidAmount.Wrapf("token_in: %v", err)
	}
	plan, err := m.Keeper.SwapExactIn(ctx, sender, msg.Routes, msg.TokenIn, msg.MinAmountOut)
	if err != nil {
		return nil, err
	}
	return &types.MsgSwapExactInResponse{AmountOut: plan.Out, Hops: plan.Hops}, nil
}

// SwapExactOut implements types.MsgServer.
func (m msgServer) SwapExactOut(ctx context.Context, msg *types.MsgSwapExactOut) (*types.MsgSwapExactOutResponse, error) {
	sender, err := m.signer("sender", msg.Sender)
	if err != nil {
		return nil, err
	}
	if err := msg.TokenOut.Validate(); err != nil {
		return nil, types.ErrInvalidAmount.Wrapf("token_out: %v", err)
	}
	plan, err := m.Keeper.SwapExactOut(ctx, sender, msg.Routes, msg.TokenOut, msg.MaxAmountIn)
	if err != nil {
		return nil, err
	}
	return &types.MsgSwapExactOutResponse{AmountIn: plan.AmountIn, Hops: plan.Hops}, nil
}

// UpdateParams implements types.MsgServer.
func (m msgServer) UpdateParams(ctx context.Context, msg *types.MsgUpdateParams) (*types.MsgUpdateParamsResponse, error) {
	authority, err := m.signer("authority", msg.Authority)
	if err != nil {
		return nil, err
	}
	if !bytes.Equal(authority, m.authority) {
		return nil, types.ErrUnauthorized.Wrapf("expected %s, got %s", m.GetAuthority(), msg.Authority)
	}
	if err := msg.Params.Validate(); err != nil {
		return nil, err
	}
	if err := m.Params.Set(ctx, msg.Params); err != nil {
		return nil, err
	}
	return &types.MsgUpdateParamsResponse{}, nil
}
