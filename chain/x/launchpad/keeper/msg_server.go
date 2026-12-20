package keeper

import (
	"bytes"
	"context"

	sdkmath "cosmossdk.io/math"
	sdk "github.com/cosmos/cosmos-sdk/types"

	"github.com/slipperyjar/degen-chain/chain/x/launchpad/types"
	tokentypes "github.com/slipperyjar/degen-chain/chain/x/token/types"
)

type msgServer struct {
	Keeper
}

var _ types.MsgServer = msgServer{}

// NewMsgServerImpl returns the x/launchpad Msg service.
func NewMsgServerImpl(k Keeper) types.MsgServer {
	return msgServer{Keeper: k}
}

func (m msgServer) addr(name, s string) (sdk.AccAddress, error) {
	bz, err := m.addressCodec.StringToBytes(s)
	if err != nil {
		return nil, types.ErrInvalidAddress.Wrapf("%s: %v", name, err)
	}
	return bz, nil
}

// Create implements types.MsgServer.
func (m msgServer) Create(ctx context.Context, msg *types.MsgCreate) (*types.MsgCreateResponse, error) {
	creator, err := m.addr("creator", msg.Creator)
	if err != nil {
		return nil, err
	}
	salt, err := tokentypes.SaltFromBytes(msg.Salt)
	if err != nil {
		return nil, types.ErrInvalidSalt.Wrap(err.Error())
	}
	devBuy := msg.DevBuyQuote
	if devBuy.IsNil() {
		devBuy = sdkmath.ZeroInt()
	}
	if devBuy.IsNegative() {
		return nil, types.ErrInvalidAmount.Wrap("dev_buy_quote must not be negative")
	}
	curve, res, err := m.Keeper.Create(ctx, CreateRequest{
		Creator: creator, Salt: salt, Symbol: msg.Symbol, Name: msg.Name, Metadata: msg.Metadata,
		DevBuyQuote: devBuy, MinTokensOut: msg.MinTokensOut,
	})
	if err != nil {
		return nil, err
	}
	return &types.MsgCreateResponse{Ta: curve.Ta, Denom: curve.Denom, DevTokensOut: res.TokensOut}, nil
}

// Buy implements types.MsgServer.
func (m msgServer) Buy(ctx context.Context, msg *types.MsgBuy) (*types.MsgBuyResponse, error) {
	buyer, err := m.addr("buyer", msg.Buyer)
	if err != nil {
		return nil, err
	}
	ta, err := tokentypes.ParseTA(msg.Ta)
	if err != nil {
		return nil, err
	}
	res, err := m.Keeper.Buy(ctx, buyer, ta, msg.QuoteIn, msg.MinTokensOut)
	if err != nil {
		return nil, err
	}
	resp := &types.MsgBuyResponse{TokensOut: res.TokensOut, QuoteSpent: res.QuoteSpent, Refund: res.Refund}
	if res.Completes {
		curve, err := m.GetCurve(ctx, ta)
		if err != nil {
			return nil, err
		}
		resp.GraduatedPoolId = curve.GraduatedPoolId
	}
	return resp, nil
}

// Sell implements types.MsgServer.
func (m msgServer) Sell(ctx context.Context, msg *types.MsgSell) (*types.MsgSellResponse, error) {
	seller, err := m.addr("seller", msg.Seller)
	if err != nil {
		return nil, err
	}
	ta, err := tokentypes.ParseTA(msg.Ta)
	if err != nil {
		return nil, err
	}
	res, err := m.Keeper.Sell(ctx, seller, ta, msg.TokensIn, msg.MinQuoteOut)
	if err != nil {
		return nil, err
	}
	return &types.MsgSellResponse{QuoteOut: res.QuoteOut}, nil
}

// ClaimCreatorFees implements types.MsgServer.
func (m msgServer) ClaimCreatorFees(ctx context.Context, msg *types.MsgClaimCreatorFees) (*types.MsgClaimCreatorFeesResponse, error) {
	if _, err := m.addr("creator", msg.Creator); err != nil {
		return nil, err
	}
	ta, err := tokentypes.ParseTA(msg.Ta)
	if err != nil {
		return nil, err
	}
	amount, err := m.Keeper.ClaimCreatorFees(ctx, msg.Creator, ta)
	if err != nil {
		return nil, err
	}
	return &types.MsgClaimCreatorFeesResponse{Amount: amount}, nil
}

// UpdateParams implements types.MsgServer.
func (m msgServer) UpdateParams(ctx context.Context, msg *types.MsgUpdateParams) (*types.MsgUpdateParamsResponse, error) {
	authority, err := m.addr("authority", msg.Authority)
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
