package keeper

import (
	"bytes"
	"context"

	"github.com/slipperyjar/degen-chain/chain/x/nftlaunch/types"
)

type msgServer struct {
	Keeper
}

var _ types.MsgServer = msgServer{}

// NewMsgServerImpl returns the x/nftlaunch Msg service.
func NewMsgServerImpl(k Keeper) types.MsgServer {
	return msgServer{Keeper: k}
}

// CreateCollection implements types.MsgServer.
func (m msgServer) CreateCollection(ctx context.Context, msg *types.MsgCreateCollection) (*types.MsgCreateCollectionResponse, error) {
	c, err := m.Keeper.CreateCollection(ctx, msg)
	if err != nil {
		return nil, err
	}
	return &types.MsgCreateCollectionResponse{Address: c.Address}, nil
}

// UpdatePhases implements types.MsgServer.
func (m msgServer) UpdatePhases(ctx context.Context, msg *types.MsgUpdatePhases) (*types.MsgUpdatePhasesResponse, error) {
	if err := m.Keeper.UpdatePhases(ctx, msg.Creator, msg.Collection, msg.Phases); err != nil {
		return nil, err
	}
	return &types.MsgUpdatePhasesResponse{}, nil
}

// Mint implements types.MsgServer.
func (m msgServer) Mint(ctx context.Context, msg *types.MsgMint) (*types.MsgMintResponse, error) {
	minter, err := m.addressCodec.StringToBytes(msg.Minter)
	if err != nil {
		return nil, types.ErrInvalidAddress.Wrapf("minter: %v", err)
	}
	res, err := m.Keeper.Mint(ctx, MintRequest{
		Minter:     minter,
		Collection: msg.Collection,
		PhaseIndex: msg.PhaseIndex,
		Quantity:   msg.Quantity,
		Proof:      msg.MerkleProof,
	})
	if err != nil {
		return nil, err
	}
	return &types.MsgMintResponse{Ids: res.IDs, Paid: res.Paid}, nil
}

// AdminMint implements types.MsgServer.
func (m msgServer) AdminMint(ctx context.Context, msg *types.MsgAdminMint) (*types.MsgAdminMintResponse, error) {
	ids, err := m.Keeper.AdminMint(ctx, msg.Creator, msg.Collection, msg.Recipients)
	if err != nil {
		return nil, err
	}
	return &types.MsgAdminMintResponse{Ids: ids}, nil
}

// Reveal implements types.MsgServer.
func (m msgServer) Reveal(ctx context.Context, msg *types.MsgReveal) (*types.MsgRevealResponse, error) {
	if err := m.Keeper.Reveal(ctx, msg.Creator, msg.Collection, msg.BaseUri); err != nil {
		return nil, err
	}
	return &types.MsgRevealResponse{}, nil
}

// FreezeMetadata implements types.MsgServer.
func (m msgServer) FreezeMetadata(ctx context.Context, msg *types.MsgFreezeMetadata) (*types.MsgFreezeMetadataResponse, error) {
	if err := m.Keeper.FreezeMetadata(ctx, msg.Creator, msg.Collection); err != nil {
		return nil, err
	}
	return &types.MsgFreezeMetadataResponse{}, nil
}

// WithdrawProceeds implements types.MsgServer.
func (m msgServer) WithdrawProceeds(ctx context.Context, msg *types.MsgWithdrawProceeds) (*types.MsgWithdrawProceedsResponse, error) {
	amount, err := m.Keeper.WithdrawProceeds(ctx, msg.Creator, msg.Collection)
	if err != nil {
		return nil, err
	}
	return &types.MsgWithdrawProceedsResponse{Amount: amount}, nil
}

// UpdateParams implements types.MsgServer.
func (m msgServer) UpdateParams(ctx context.Context, msg *types.MsgUpdateParams) (*types.MsgUpdateParamsResponse, error) {
	authority, err := m.addressCodec.StringToBytes(msg.Authority)
	if err != nil {
		return nil, types.ErrInvalidAddress.Wrapf("authority: %v", err)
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
