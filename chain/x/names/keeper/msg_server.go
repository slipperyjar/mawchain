package keeper

import (
	"bytes"
	"context"

	"github.com/slipperyjar/degen-chain/chain/x/names/types"
)

type msgServer struct {
	Keeper
}

var _ types.MsgServer = msgServer{}

// NewMsgServerImpl returns the x/names Msg service.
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

// Register implements types.MsgServer.
func (m msgServer) Register(ctx context.Context, msg *types.MsgRegister) (*types.MsgRegisterResponse, error) {
	owner, err := m.addr("owner", msg.Owner)
	if err != nil {
		return nil, err
	}
	exp, paid, err := m.Keeper.Register(ctx, owner, msg.Name, msg.Years)
	if err != nil {
		return nil, err
	}
	return &types.MsgRegisterResponse{ExpiresAt: exp, Paid: paid}, nil
}

// Renew implements types.MsgServer.
func (m msgServer) Renew(ctx context.Context, msg *types.MsgRenew) (*types.MsgRenewResponse, error) {
	payer, err := m.addr("payer", msg.Payer)
	if err != nil {
		return nil, err
	}
	exp, paid, err := m.Keeper.Renew(ctx, payer, msg.Name, msg.Years)
	if err != nil {
		return nil, err
	}
	return &types.MsgRenewResponse{ExpiresAt: exp, Paid: paid}, nil
}

// Transfer implements types.MsgServer.
func (m msgServer) Transfer(ctx context.Context, msg *types.MsgTransfer) (*types.MsgTransferResponse, error) {
	owner, err := m.addr("owner", msg.Owner)
	if err != nil {
		return nil, err
	}
	to, err := m.addr("to", msg.To)
	if err != nil {
		return nil, err
	}
	if err := m.Keeper.Transfer(ctx, owner, msg.Name, to); err != nil {
		return nil, err
	}
	return &types.MsgTransferResponse{}, nil
}

// SetPrimary implements types.MsgServer.
func (m msgServer) SetPrimary(ctx context.Context, msg *types.MsgSetPrimary) (*types.MsgSetPrimaryResponse, error) {
	owner, err := m.addr("owner", msg.Owner)
	if err != nil {
		return nil, err
	}
	if err := m.Keeper.SetPrimary(ctx, owner, msg.Name); err != nil {
		return nil, err
	}
	return &types.MsgSetPrimaryResponse{}, nil
}

// SetRecords implements types.MsgServer.
func (m msgServer) SetRecords(ctx context.Context, msg *types.MsgSetRecords) (*types.MsgSetRecordsResponse, error) {
	if _, err := m.addr("owner", msg.Owner); err != nil {
		return nil, err
	}
	if err := m.Keeper.SetRecords(ctx, msg.Owner, msg.Name, msg.Records); err != nil {
		return nil, err
	}
	return &types.MsgSetRecordsResponse{}, nil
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
