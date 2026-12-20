package keeper

import (
	"context"
	"errors"
	"strconv"

	"cosmossdk.io/collections"
	sdkmath "cosmossdk.io/math"
	sdk "github.com/cosmos/cosmos-sdk/types"

	"github.com/slipperyjar/degen-chain/chain/x/bridge/types"
	tokentypes "github.com/slipperyjar/degen-chain/chain/x/token/types"
)

// GetOutbound returns a withdrawal or ErrOutboundNotFound.
func (k Keeper) GetOutbound(ctx context.Context, id uint64) (types.Outbound, error) {
	o, err := k.Outbounds.Get(ctx, id)
	if errors.Is(err, collections.ErrNotFound) {
		return o, types.ErrOutboundNotFound.Wrapf("id %d", id)
	}
	return o, err
}

func (k Keeper) setOutbound(ctx context.Context, o types.Outbound, prev types.OutboundStatus) error {
	if prev != types.OUTBOUND_STATUS_UNSPECIFIED && prev != o.Status {
		if err := k.OutboundByStatus.Remove(ctx, collections.Join3(o.DestChain, int32(prev), o.Id)); err != nil {
			return err
		}
	}
	if err := k.OutboundByStatus.Set(ctx, collections.Join3(o.DestChain, int32(o.Status), o.Id)); err != nil {
		return err
	}
	return k.Outbounds.Set(ctx, o.Id, o)
}

// BridgeOut burns a wrapped token and records the withdrawal (01 §12 outbound, P14 §2).
func (k Keeper) BridgeOut(ctx context.Context, msg *types.MsgBridgeOut) (uint64, error) {
	p, err := k.requireActive(ctx)
	if err != nil {
		return 0, err
	}
	sender, err := k.addressCodec.StringToBytes(msg.Sender)
	if err != nil {
		return 0, types.ErrInvalidAddress.Wrapf("sender: %v", err)
	}
	ta, err := parseTA(msg.Ta)
	if err != nil {
		return 0, types.ErrUnknownAsset.Wrap(err.Error())
	}
	taStr := tokentypes.TAString(ta)
	asset, ok := p.AssetByTA(taStr)
	if !ok {
		return 0, types.ErrUnknownAsset.Wrapf("%s is not a bridged token", taStr)
	}
	if !asset.Enabled {
		return 0, types.ErrAssetDisabled.Wrapf("%s", taStr)
	}
	if msg.DestChain != asset.OriginChain {
		return 0, types.ErrWrongChain.Wrapf("%s returns to %s, not %s", asset.Symbol, asset.OriginChain, msg.DestChain)
	}
	chain, err := requireChain(p, msg.DestChain)
	if err != nil {
		return 0, err
	}
	amount := msg.Amount
	switch {
	case amount.IsNil() || !amount.IsPositive():
		return 0, types.ErrInvalidAmount.Wrapf("%v", amount)
	case amount.LT(asset.MinAmount):
		return 0, types.ErrAmountTooSmall.Wrapf("%s < minimum %s", amount, asset.MinAmount)
	case amount.GT(asset.MaxPerTx):
		return 0, types.ErrLimitExceeded.Wrapf("%s > per-transaction limit %s", amount, asset.MaxPerTx)
	case chain.Kind == types.CHAIN_KIND_SOLANA && amount.GT(types.MaxU64):
		return 0, types.ErrInvalidAmount.Wrapf("%s does not fit a Solana u64 amount", amount)
	}
	if _, err := types.ValidateDestAddress(chain.Kind, msg.DestAddress); err != nil {
		return 0, err
	}
	used, err := k.pruneWindow(ctx, ta)
	if err != nil {
		return 0, err
	}
	if !fitsOutbound(used, amount, asset.DailyLimit) {
		return 0, types.ErrLimitExceeded.Wrapf("daily limit %s: %s used, %s requested", asset.DailyLimit, used, amount)
	}

	if err := k.tokenKeeper.BurnFrom(ctx, ta, amount, sender); err != nil {
		return 0, err
	}
	if err := k.addTotals(ctx, ta, sdkmath.ZeroInt(), amount); err != nil {
		return 0, err
	}
	if err := k.addWindow(ctx, ta, amount); err != nil {
		return 0, err
	}

	id, err := k.NextOutboundID.Get(ctx)
	if err != nil {
		return 0, err
	}
	if err := k.NextOutboundID.Set(ctx, id+1); err != nil {
		return 0, err
	}
	sdkCtx := sdk.UnwrapSDKContext(ctx)
	o := types.Outbound{
		Id: id, Sender: msg.Sender, Ta: taStr, Denom: tokentypes.DenomFromTA(ta), Amount: amount,
		DestChain: msg.DestChain, DestAddress: msg.DestAddress, OriginAsset: asset.OriginAddress,
		CreatedHeight: sdkCtx.BlockHeight(), CreatedTime: sdkCtx.BlockTime().UTC(),
		Status: types.OUTBOUND_STATUS_REQUESTED, Signatures: []types.OutboundSignature{},
	}
	if err := k.setOutbound(ctx, o, types.OUTBOUND_STATUS_UNSPECIFIED); err != nil {
		return 0, err
	}
	return id, emit(ctx, &types.EventOutboundRequested{
		OutboundId: strconv.FormatUint(id, 10), Sender: msg.Sender, Ta: taStr, Denom: o.Denom,
		Amount: amount.String(), DestChain: msg.DestChain, DestAddress: msg.DestAddress, OriginAsset: asset.OriginAddress,
	})
}

// ReleasePayload is what the attesters sign for an outbound: the EVM digest or the Solana borsh
// message (P14 §3).
func ReleasePayload(chain types.ChainConfig, o types.Outbound) ([]byte, error) {
	switch chain.Kind {
	case types.CHAIN_KIND_EVM:
		bridge, err := types.ParseEVMAddress(chain.BridgeAddress)
		if err != nil {
			return nil, err
		}
		token, err := types.ParseEVMAddress(o.OriginAsset)
		if err != nil {
			return nil, err
		}
		recipient, err := types.ParseEVMAddress(o.DestAddress)
		if err != nil {
			return nil, err
		}
		return types.EVMReleaseDigest(types.EVMRelease{
			ChainID: chain.EvmChainId, Bridge: bridge, OutboundID: o.Id, Token: token, Recipient: recipient, Amount: o.Amount,
		})
	case types.CHAIN_KIND_SOLANA:
		program, err := types.ParseSolanaKey(chain.BridgeAddress)
		if err != nil {
			return nil, err
		}
		mint, err := types.ParseSolanaKey(o.OriginAsset)
		if err != nil {
			return nil, err
		}
		recipient, err := types.ParseSolanaKey(o.DestAddress)
		if err != nil {
			return nil, err
		}
		if !o.Amount.IsUint64() {
			return nil, types.ErrInvalidAmount.Wrapf("%s does not fit u64", o.Amount)
		}
		return types.SolanaReleaseMessage(types.SolanaRelease{
			ProgramID: program, OutboundID: o.Id, Mint: mint, Recipient: recipient, Amount: o.Amount.Uint64(),
		})
	}
	return nil, types.ErrUnknownChain.Wrapf("chain kind %s", chain.Kind)
}

// signerOf is the external key of an attester for a chain kind.
func signerOf(a types.Attester, kind types.ChainKind) string {
	if kind == types.CHAIN_KIND_EVM {
		return a.EvmSigner
	}
	return a.SolanaSigner
}

// verifyReleaseSig checks sig over payload against the attester's key for the chain kind.
func verifyReleaseSig(kind types.ChainKind, a types.Attester, payload, sig []byte) error {
	switch kind {
	case types.CHAIN_KIND_EVM:
		want, err := types.ParseEVMAddress(a.EvmSigner)
		if err != nil {
			return err
		}
		got, err := types.RecoverEVMSigner(payload, sig)
		if err != nil {
			return types.ErrInvalidSignature.Wrap(err.Error())
		}
		if types.EVMChecksum(got) != types.EVMChecksum(want) {
			return types.ErrInvalidSignature.Wrapf("signed by %s, attester key is %s", types.EVMChecksum(got), a.EvmSigner)
		}
		return nil
	case types.CHAIN_KIND_SOLANA:
		pub, err := types.ParseSolanaKey(a.SolanaSigner)
		if err != nil {
			return err
		}
		if err := types.VerifySolanaSignature(pub, payload, sig); err != nil {
			return types.ErrInvalidSignature.Wrap(err.Error())
		}
		return nil
	}
	return types.ErrUnknownChain.Wrapf("chain kind %s", kind)
}

// ValidSignatures are the stored signatures of current attesters made with their current key.
func ValidSignatures(p types.Params, kind types.ChainKind, o types.Outbound) []types.OutboundSignature {
	var out []types.OutboundSignature
	for _, s := range o.Signatures {
		if a, ok := p.FindAttester(s.Attester); ok && signerOf(a, kind) == s.Signer {
			out = append(out, s)
		}
	}
	return out
}

// SubmitOutboundSig verifies and stores an attester's release signature; threshold valid
// signatures mark the outbound SIGNED and emit EventOutboundSigned once.
func (k Keeper) SubmitOutboundSig(ctx context.Context, msg *types.MsgSubmitOutboundSig) (*types.MsgSubmitOutboundSigResponse, error) {
	p, err := k.requireActive(ctx)
	if err != nil {
		return nil, err
	}
	attester, err := requireAttester(p, msg.Attester)
	if err != nil {
		return nil, err
	}
	o, err := k.GetOutbound(ctx, msg.OutboundId)
	if err != nil {
		return nil, err
	}
	for _, s := range o.Signatures {
		if s.Attester == msg.Attester {
			return nil, types.ErrDuplicateSignature.Wrapf("%s on outbound %d", msg.Attester, o.Id)
		}
	}
	chain, ok := p.FindChain(o.DestChain)
	if !ok {
		return nil, types.ErrUnknownChain.Wrapf("%q", o.DestChain)
	}
	payload, err := ReleasePayload(chain, o)
	if err != nil {
		return nil, err
	}
	sdk.UnwrapSDKContext(ctx).GasMeter().ConsumeGas(sigVerifyGas, "bridge: verify release signature")
	if err := verifyReleaseSig(chain.Kind, attester, payload, msg.Signature); err != nil {
		return nil, err
	}
	o.Signatures = append(o.Signatures, types.OutboundSignature{
		Attester: msg.Attester, Signer: signerOf(attester, chain.Kind), Signature: msg.Signature,
	})
	valid := ValidSignatures(p, chain.Kind, o)
	count := uint32(len(valid)) //nolint:gosec // at most one signature per attester, ≤ MaxAttesters
	prev := o.Status
	if o.Status == types.OUTBOUND_STATUS_REQUESTED && count >= p.Threshold {
		o.Status = types.OUTBOUND_STATUS_SIGNED
		o.SignedHeight = sdk.UnwrapSDKContext(ctx).BlockHeight()
	}
	if err := k.setOutbound(ctx, o, prev); err != nil {
		return nil, err
	}
	id := strconv.FormatUint(o.Id, 10)
	if err := emit(ctx, &types.EventOutboundSigSubmitted{
		OutboundId: id, Attester: msg.Attester, Signer: signerOf(attester, chain.Kind), Signatures: count, Threshold: p.Threshold,
	}); err != nil {
		return nil, err
	}
	if prev != o.Status {
		if err := emit(ctx, &types.EventOutboundSigned{
			OutboundId: id, Sender: o.Sender, Ta: o.Ta, Denom: o.Denom, Amount: o.Amount.String(),
			DestChain: o.DestChain, DestAddress: o.DestAddress, OriginAsset: o.OriginAsset,
			Signatures: valid, Threshold: p.Threshold,
		}); err != nil {
			return nil, err
		}
	}
	return &types.MsgSubmitOutboundSigResponse{Status: o.Status, Signatures: count}, nil
}
