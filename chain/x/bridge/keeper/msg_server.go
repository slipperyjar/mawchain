package keeper

import (
	"context"
	"unicode"
	"unicode/utf8"

	"github.com/slipperyjar/degen-chain/chain/x/bridge/types"
)

// maxReasonLen bounds the pause reason.
const maxReasonLen = 256

type msgServer struct {
	Keeper
}

var _ types.MsgServer = msgServer{}

// NewMsgServerImpl returns the x/bridge Msg service.
func NewMsgServerImpl(k Keeper) types.MsgServer {
	return msgServer{Keeper: k}
}

// SubmitInbound implements types.MsgServer.
func (m msgServer) SubmitInbound(ctx context.Context, msg *types.MsgSubmitInbound) (*types.MsgSubmitInboundResponse, error) {
	return m.Keeper.SubmitInbound(ctx, msg)
}

// BridgeOut implements types.MsgServer.
func (m msgServer) BridgeOut(ctx context.Context, msg *types.MsgBridgeOut) (*types.MsgBridgeOutResponse, error) {
	id, err := m.Keeper.BridgeOut(ctx, msg)
	if err != nil {
		return nil, err
	}
	return &types.MsgBridgeOutResponse{OutboundId: id}, nil
}

// SubmitOutboundSig implements types.MsgServer.
func (m msgServer) SubmitOutboundSig(ctx context.Context, msg *types.MsgSubmitOutboundSig) (*types.MsgSubmitOutboundSigResponse, error) {
	return m.Keeper.SubmitOutboundSig(ctx, msg)
}

// Pause implements types.MsgServer: guardian only; pausing a paused bridge is ErrBridgePaused.
func (m msgServer) Pause(ctx context.Context, msg *types.MsgPause) (*types.MsgPauseResponse, error) {
	if err := validateReason(msg.Reason); err != nil {
		return nil, err
	}
	p, err := m.requireActive(ctx)
	if err != nil {
		return nil, err
	}
	if p.Guardian == "" || msg.Guardian != p.Guardian {
		return nil, types.ErrUnauthorized.Wrapf("%s is not the guardian", msg.Guardian)
	}
	p.Paused = true
	if err := m.Params.Set(ctx, p); err != nil {
		return nil, err
	}
	return &types.MsgPauseResponse{}, emit(ctx, &types.EventBridgePaused{By: msg.Guardian, Reason: msg.Reason})
}

// Unpause implements types.MsgServer: guardian only.
func (m msgServer) Unpause(ctx context.Context, msg *types.MsgUnpause) (*types.MsgUnpauseResponse, error) {
	p, err := m.Params.Get(ctx)
	if err != nil {
		return nil, err
	}
	if p.Guardian == "" || msg.Guardian != p.Guardian {
		return nil, types.ErrUnauthorized.Wrapf("%s is not the guardian", msg.Guardian)
	}
	if !p.Paused {
		return nil, types.ErrNotPaused
	}
	p.Paused = false
	if err := m.Params.Set(ctx, p); err != nil {
		return nil, err
	}
	return &types.MsgUnpauseResponse{}, emit(ctx, &types.EventBridgeUnpaused{By: msg.Guardian})
}

// UpdateBridgeParams implements types.MsgServer: governance only, allowed while paused (it is
// how a compromised attester is rotated out).
func (m msgServer) UpdateBridgeParams(ctx context.Context, msg *types.MsgUpdateBridgeParams) (*types.MsgUpdateBridgeParamsResponse, error) {
	if msg.Authority != m.GetAuthority() {
		return nil, types.ErrUnauthorized.Wrapf("expected %s, got %s", m.GetAuthority(), msg.Authority)
	}
	if err := m.SetParams(ctx, msg.Params); err != nil {
		return nil, err
	}
	return &types.MsgUpdateBridgeParamsResponse{}, nil
}

// validateReason: printable UTF-8 text without control characters.
func validateReason(s string) error {
	if !utf8.ValidString(s) || len(s) > maxReasonLen {
		return types.ErrInvalidParams.Wrapf("reason must be valid UTF-8 of at most %d bytes", maxReasonLen)
	}
	for _, r := range s {
		if unicode.IsControl(r) || unicode.Is(unicode.Cf, r) {
			return types.ErrInvalidParams.Wrap("reason contains control or format characters")
		}
	}
	return nil
}
