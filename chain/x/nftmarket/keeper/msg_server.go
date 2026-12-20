package keeper

import (
	"bytes"
	"context"

	"github.com/slipperyjar/degen-chain/chain/x/nftmarket/types"
)

type msgServer struct {
	Keeper
}

var _ types.MsgServer = msgServer{}

// NewMsgServerImpl returns the x/nftmarket Msg service.
func NewMsgServerImpl(k Keeper) types.MsgServer {
	return msgServer{Keeper: k}
}

func (m msgServer) addr(field, s string) ([]byte, error) {
	bz, err := m.addressCodec.StringToBytes(s)
	if err != nil {
		return nil, types.ErrInvalidAddress.Wrapf("%s: %v", field, err)
	}
	return bz, nil
}

// List implements types.MsgServer.
func (m msgServer) List(ctx context.Context, msg *types.MsgList) (*types.MsgListResponse, error) {
	seller, err := m.addr("seller", msg.Seller)
	if err != nil {
		return nil, err
	}
	id, err := m.Keeper.List(ctx, seller, msg.Collection, msg.NftId, msg.Price, msg.ExpiresAt)
	if err != nil {
		return nil, err
	}
	return &types.MsgListResponse{ListingId: id}, nil
}

// CancelListing implements types.MsgServer.
func (m msgServer) CancelListing(ctx context.Context, msg *types.MsgCancelListing) (*types.MsgCancelListingResponse, error) {
	if _, err := m.addr("seller", msg.Seller); err != nil {
		return nil, err
	}
	if err := m.Keeper.CancelListing(ctx, msg.Seller, msg.ListingId); err != nil {
		return nil, err
	}
	return &types.MsgCancelListingResponse{}, nil
}

// Buy implements types.MsgServer.
func (m msgServer) Buy(ctx context.Context, msg *types.MsgBuy) (*types.MsgBuyResponse, error) {
	buyer, err := m.addr("buyer", msg.Buyer)
	if err != nil {
		return nil, err
	}
	total, err := m.Keeper.Buy(ctx, buyer, msg.ListingIds, msg.MaxTotal)
	if err != nil {
		return nil, err
	}
	return &types.MsgBuyResponse{Total: total}, nil
}

// MakeOffer implements types.MsgServer.
func (m msgServer) MakeOffer(ctx context.Context, msg *types.MsgMakeOffer) (*types.MsgMakeOfferResponse, error) {
	bidder, err := m.addr("bidder", msg.Bidder)
	if err != nil {
		return nil, err
	}
	if msg.NftId == "" {
		return nil, types.ErrNftNotFound.Wrap("nft_id is required (use MsgMakeCollectionOffer for any NFT)")
	}
	id, err := m.Keeper.MakeOffer(ctx, OfferRequest{
		Bidder: bidder, Collection: msg.Collection, NftID: msg.NftId,
		PricePerItem: msg.Price, Quantity: 1, ExpiresAt: msg.ExpiresAt,
	})
	if err != nil {
		return nil, err
	}
	return &types.MsgMakeOfferResponse{OfferId: id}, nil
}

// CancelOffer implements types.MsgServer.
func (m msgServer) CancelOffer(ctx context.Context, msg *types.MsgCancelOffer) (*types.MsgCancelOfferResponse, error) {
	if _, err := m.addr("bidder", msg.Bidder); err != nil {
		return nil, err
	}
	if err := m.Keeper.CancelOffer(ctx, msg.Bidder, msg.OfferId); err != nil {
		return nil, err
	}
	return &types.MsgCancelOfferResponse{}, nil
}

// AcceptOffer implements types.MsgServer.
func (m msgServer) AcceptOffer(ctx context.Context, msg *types.MsgAcceptOffer) (*types.MsgAcceptOfferResponse, error) {
	seller, err := m.addr("seller", msg.Seller)
	if err != nil {
		return nil, err
	}
	if err := m.Keeper.AcceptOffer(ctx, seller, msg.OfferId); err != nil {
		return nil, err
	}
	return &types.MsgAcceptOfferResponse{}, nil
}

// MakeCollectionOffer implements types.MsgServer.
func (m msgServer) MakeCollectionOffer(ctx context.Context, msg *types.MsgMakeCollectionOffer) (*types.MsgMakeCollectionOfferResponse, error) {
	bidder, err := m.addr("bidder", msg.Bidder)
	if err != nil {
		return nil, err
	}
	id, err := m.Keeper.MakeOffer(ctx, OfferRequest{
		Bidder: bidder, Collection: msg.Collection, PricePerItem: msg.PricePerItem,
		Quantity: msg.Quantity, ExpiresAt: msg.ExpiresAt,
	})
	if err != nil {
		return nil, err
	}
	return &types.MsgMakeCollectionOfferResponse{OfferId: id}, nil
}

// AcceptCollectionOffer implements types.MsgServer.
func (m msgServer) AcceptCollectionOffer(ctx context.Context, msg *types.MsgAcceptCollectionOffer) (*types.MsgAcceptCollectionOfferResponse, error) {
	seller, err := m.addr("seller", msg.Seller)
	if err != nil {
		return nil, err
	}
	if err := m.Keeper.AcceptCollectionOffer(ctx, seller, msg.OfferId, msg.NftId); err != nil {
		return nil, err
	}
	return &types.MsgAcceptCollectionOfferResponse{}, nil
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
