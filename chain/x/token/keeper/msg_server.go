package keeper

import (
	"bytes"
	"context"

	sdk "github.com/cosmos/cosmos-sdk/types"

	"github.com/slipperyjar/degen-chain/chain/accounts"
	"github.com/slipperyjar/degen-chain/chain/x/token/types"
)

type msgServer struct {
	Keeper
}

var _ types.MsgServer = msgServer{}

// NewMsgServerImpl returns the x/token Msg service.
func NewMsgServerImpl(k Keeper) types.MsgServer {
	return msgServer{Keeper: k}
}

// CreateToken implements types.MsgServer.
func (m msgServer) CreateToken(ctx context.Context, msg *types.MsgCreateToken) (*types.MsgCreateTokenResponse, error) {
	creator, err := m.addressCodec.StringToBytes(msg.Creator)
	if err != nil {
		return nil, types.ErrInvalidAddress.Wrapf("creator: %v", err)
	}
	salt, err := types.SaltFromBytes(msg.Salt)
	if err != nil {
		return nil, err
	}
	recipient := sdk.AccAddress(creator)
	if msg.Recipient != "" {
		if recipient, err = m.addressCodec.StringToBytes(msg.Recipient); err != nil {
			return nil, types.ErrInvalidAddress.Wrapf("recipient: %v", err)
		}
		if err := m.checkRecipient(recipient); err != nil {
			return nil, err
		}
	}
	if msg.InitialSupply.IsNil() || (!msg.Mintable && !msg.InitialSupply.IsPositive()) {
		return nil, types.ErrInvalidAmount.Wrap("initial_supply must be positive for a non-mintable token")
	}
	req := types.CreateTokenRequest{
		Creator:       creator,
		Salt:          salt,
		Symbol:        msg.Symbol,
		Name:          msg.Name,
		Decimals:      msg.Decimals,
		Metadata:      msg.Metadata,
		Origin:        types.ORIGIN_STANDARD,
		InitialSupply: msg.InitialSupply,
		Recipient:     recipient,
		MetadataAdmin: creator,
	}
	if msg.Mintable {
		req.MintAdmin = creator
	}

	// The fee is charged before the token exists: a failed creation reverts the whole tx anyway.
	p, err := m.Params.Get(ctx)
	if err != nil {
		return nil, err
	}
	if p.CreationFee.IsPositive() {
		fee := sdk.NewCoins(p.CreationFee)
		if err := m.bankKeeper.SendCoinsFromAccountToModule(ctx, creator, accounts.Treasury, fee); err != nil {
			return nil, err
		}
	}

	token, err := m.CreateTokenFor(ctx, req)
	if err != nil {
		return nil, err
	}
	return &types.MsgCreateTokenResponse{Ta: token.Ta, Denom: token.Denom}, nil
}

// UpdateMetadata implements types.MsgServer.
func (m msgServer) UpdateMetadata(ctx context.Context, msg *types.MsgUpdateMetadata) (*types.MsgUpdateMetadataResponse, error) {
	if _, err := m.addressCodec.StringToBytes(msg.Authority); err != nil {
		return nil, types.ErrInvalidAddress.Wrapf("authority: %v", err)
	}
	ta, err := types.ParseTA(msg.Ta)
	if err != nil {
		return nil, err
	}
	if err := m.Keeper.UpdateMetadata(ctx, ta, msg.Authority, msg.Metadata); err != nil {
		return nil, err
	}
	return &types.MsgUpdateMetadataResponse{}, nil
}

// RenounceAdmin implements types.MsgServer.
func (m msgServer) RenounceAdmin(ctx context.Context, msg *types.MsgRenounceAdmin) (*types.MsgRenounceAdminResponse, error) {
	if _, err := m.addressCodec.StringToBytes(msg.Admin); err != nil {
		return nil, types.ErrInvalidAddress.Wrapf("admin: %v", err)
	}
	ta, err := types.ParseTA(msg.Ta)
	if err != nil {
		return nil, err
	}
	if err := m.Keeper.RenounceAdmin(ctx, ta, msg.Admin, msg.Kind); err != nil {
		return nil, err
	}
	return &types.MsgRenounceAdminResponse{}, nil
}

// Mint implements types.MsgServer.
func (m msgServer) Mint(ctx context.Context, msg *types.MsgMint) (*types.MsgMintResponse, error) {
	admin, err := m.addressCodec.StringToBytes(msg.MintAdmin)
	if err != nil {
		return nil, types.ErrInvalidAddress.Wrapf("mint_admin: %v", err)
	}
	ta, err := types.ParseTA(msg.Ta)
	if err != nil {
		return nil, err
	}
	recipient := sdk.AccAddress(admin)
	if msg.Recipient != "" {
		if recipient, err = m.addressCodec.StringToBytes(msg.Recipient); err != nil {
			return nil, types.ErrInvalidAddress.Wrapf("recipient: %v", err)
		}
		if err := m.checkRecipient(recipient); err != nil {
			return nil, err
		}
	}
	token, err := m.GetToken(ctx, ta)
	if err != nil {
		return nil, err
	}
	if token.MintAdmin == "" {
		return nil, types.ErrNotMintable.Wrapf("%s has a fixed supply", token.Ta)
	}
	if token.MintAdmin != msg.MintAdmin {
		return nil, types.ErrUnauthorized.Wrapf("%s is not the mint admin of %s", msg.MintAdmin, token.Ta)
	}
	if err := m.mint(ctx, ta, token, msg.Amount, recipient, msg.MintAdmin); err != nil {
		return nil, err
	}
	return &types.MsgMintResponse{}, nil
}

// Burn implements types.MsgServer.
func (m msgServer) Burn(ctx context.Context, msg *types.MsgBurn) (*types.MsgBurnResponse, error) {
	owner, err := m.addressCodec.StringToBytes(msg.Owner)
	if err != nil {
		return nil, types.ErrInvalidAddress.Wrapf("owner: %v", err)
	}
	ta, err := types.ParseTA(msg.Ta)
	if err != nil {
		return nil, err
	}
	// Wrapped bridge assets leave only through x/bridge MsgBridgeOut: a burn here would destroy a
	// claim on collateral locked on the origin network and break the bridge supply invariant.
	if token, err := m.GetToken(ctx, ta); err == nil && token.Origin == types.ORIGIN_BRIDGE {
		return nil, types.ErrInvalidOrigin.Wrapf("%s is a bridged asset: withdraw it with the bridge instead", token.Denom)
	}
	if err := m.BurnFrom(ctx, ta, msg.Amount, owner); err != nil {
		return nil, err
	}
	return &types.MsgBurnResponse{}, nil
}

// RegisterExternal implements types.MsgServer.
func (m msgServer) RegisterExternal(ctx context.Context, msg *types.MsgRegisterExternal) (*types.MsgRegisterExternalResponse, error) {
	authority, err := m.checkAuthority(msg.Authority)
	if err != nil {
		return nil, err
	}
	token, err := m.Keeper.RegisterExternal(ctx, authority, msg)
	if err != nil {
		return nil, err
	}
	return &types.MsgRegisterExternalResponse{Ta: token.Ta}, nil
}

// UpdateParams implements types.MsgServer.
func (m msgServer) UpdateParams(ctx context.Context, msg *types.MsgUpdateParams) (*types.MsgUpdateParamsResponse, error) {
	if _, err := m.checkAuthority(msg.Authority); err != nil {
		return nil, err
	}
	if err := msg.Params.Validate(); err != nil {
		return nil, err
	}
	if err := m.Params.Set(ctx, msg.Params); err != nil {
		return nil, err
	}
	return &types.MsgUpdateParamsResponse{}, nil
}

// checkRecipient rejects user-chosen recipients that must never receive minted coins: token
// addresses (no key, funds lost) and blocked module accounts (protocol accounts with invariants).
func (m msgServer) checkRecipient(recipient sdk.AccAddress) error {
	if types.IsTA(recipient) {
		return types.ErrSendToTA.Wrap("recipient is a token address")
	}
	if m.bankKeeper.BlockedAddr(recipient) {
		return types.ErrInvalidAddress.Wrapf("recipient %s is a module account that cannot receive funds", recipient)
	}
	return nil
}

func (m msgServer) checkAuthority(addr string) (sdk.AccAddress, error) {
	bz, err := m.addressCodec.StringToBytes(addr)
	if err != nil {
		return nil, types.ErrInvalidAddress.Wrapf("authority: %v", err)
	}
	if !bytes.Equal(bz, m.authority) {
		return nil, types.ErrUnauthorized.Wrapf("expected %s, got %s", m.GetAuthority(), addr)
	}
	return bz, nil
}
