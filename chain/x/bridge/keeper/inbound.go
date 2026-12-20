package keeper

import (
	"context"
	"errors"
	"sort"

	"cosmossdk.io/collections"
	sdkmath "cosmossdk.io/math"
	sdk "github.com/cosmos/cosmos-sdk/types"

	"github.com/slipperyjar/degen-chain/chain/accounts"
	"github.com/slipperyjar/degen-chain/chain/x/bridge/types"
	tokentypes "github.com/slipperyjar/degen-chain/chain/x/token/types"
)

// maxQueuedPerBlock bounds the queued mints the end blocker tries per block.
const maxQueuedPerBlock = 50

func inboundKey(chain, tx string, idx uint32) collections.Triple[string, string, uint32] {
	return collections.Join3(chain, tx, idx)
}

// GetInbound returns a deposit event or ErrInboundNotFound.
func (k Keeper) GetInbound(ctx context.Context, chain, tx string, idx uint32) (types.Inbound, error) {
	in, err := k.Inbounds.Get(ctx, inboundKey(chain, tx, idx))
	if errors.Is(err, collections.ErrNotFound) {
		return in, types.ErrInboundNotFound.Wrapf("%s/%s/%d", chain, tx, idx)
	}
	return in, err
}

// tally counts the votes of current attesters per payload hash.
func tally(p types.Params, votes []types.InboundVote) map[string]uint32 {
	out := map[string]uint32{}
	for _, v := range votes {
		if _, ok := p.FindAttester(v.Attester); ok {
			out[v.PayloadHash]++
		}
	}
	return out
}

// MaxVotes is the largest number of current attesters that agree on one payload of in.
func MaxVotes(p types.Params, in types.Inbound) uint32 {
	var best uint32
	for _, n := range tally(p, in.Votes) {
		if n > best {
			best = n
		}
	}
	return best
}

// SubmitInbound records a vote of an attester (01 §12 inbound). threshold identical votes mint
// the wrapped token, or queue the mint when the daily limit has no room.
func (k Keeper) SubmitInbound(ctx context.Context, msg *types.MsgSubmitInbound) (*types.MsgSubmitInboundResponse, error) {
	p, err := k.requireActive(ctx)
	if err != nil {
		return nil, err
	}
	if _, err := requireAttester(p, msg.Attester); err != nil {
		return nil, err
	}
	chain, err := requireChain(p, msg.Chain)
	if err != nil {
		return nil, err
	}
	if err := types.ValidateOriginTxID(chain.Kind, msg.OriginTxId); err != nil {
		return nil, err
	}
	asset, ok := p.FindAsset(msg.Chain, msg.OriginAsset)
	if !ok {
		return nil, types.ErrUnknownAsset.Wrapf("%s on %s", msg.OriginAsset, msg.Chain)
	}
	if !asset.Enabled {
		return nil, types.ErrAssetDisabled.Wrapf("%s on %s", msg.OriginAsset, msg.Chain)
	}
	if msg.Amount.IsNil() || !msg.Amount.IsPositive() || msg.Amount.GT(tokentypes.MaxSupply) {
		return nil, types.ErrInvalidAmount.Wrapf("%v", msg.Amount)
	}
	recipient, err := k.addressCodec.StringToBytes(msg.Recipient)
	if err != nil {
		return nil, types.ErrInvalidRecipient.Wrap(err.Error())
	}
	if err := accounts.CheckWallet(ctx, k.authKeeper, k.bankKeeper, recipient); err != nil {
		return nil, types.ErrInvalidRecipient.Wrap(err.Error())
	}

	key := inboundKey(msg.Chain, msg.OriginTxId, msg.EventIndex)
	in, err := k.Inbounds.Get(ctx, key)
	switch {
	case errors.Is(err, collections.ErrNotFound):
		in = types.Inbound{
			Chain: msg.Chain, OriginTxId: msg.OriginTxId, EventIndex: msg.EventIndex,
			Status: types.INBOUND_STATUS_PENDING, Votes: []types.InboundVote{},
			Payload:       types.InboundPayload{Amount: sdkmath.ZeroInt()},
			CreatedHeight: sdk.UnwrapSDKContext(ctx).BlockHeight(),
		}
	case err != nil:
		return nil, err
	case in.Status != types.INBOUND_STATUS_PENDING:
		return nil, types.ErrAlreadyProcessed.Wrapf("%s/%s/%d is %s", msg.Chain, msg.OriginTxId, msg.EventIndex, in.Status)
	}
	for _, v := range in.Votes {
		if v.Attester == msg.Attester {
			return nil, types.ErrDuplicateVote.Wrapf("%s on %s/%s/%d", msg.Attester, msg.Chain, msg.OriginTxId, msg.EventIndex)
		}
	}

	payload := types.InboundPayload{
		OriginAsset: msg.OriginAsset, Amount: msg.Amount, Recipient: msg.Recipient, DepositNonce: msg.DepositNonce,
	}
	hash := types.InboundPayloadHash(payload)
	in.Votes = append(in.Votes, types.InboundVote{Attester: msg.Attester, Payload: payload, PayloadHash: hash})
	counts := tally(p, in.Votes)
	votes := counts[hash]

	if err := emit(ctx, &types.EventInboundVote{
		Chain: msg.Chain, OriginTxId: msg.OriginTxId, EventIndex: msg.EventIndex, Attester: msg.Attester,
		OriginAsset: msg.OriginAsset, Ta: asset.Ta, Amount: msg.Amount.String(), Recipient: msg.Recipient,
		DepositNonce: msg.DepositNonce, PayloadHash: hash, Votes: votes, Threshold: p.Threshold,
	}); err != nil {
		return nil, err
	}
	if hashes := distinctHashes(in.Votes); len(hashes) > 1 {
		if err := emit(ctx, &types.EventInboundConflict{
			Chain: msg.Chain, OriginTxId: msg.OriginTxId, EventIndex: msg.EventIndex, Attester: msg.Attester,
			PayloadHash: hash, Hashes: hashes,
		}); err != nil {
			return nil, err
		}
	}

	if votes >= p.Threshold {
		in.Payload = payload
		in.Ta = asset.Ta
		if err := k.finalizeInbound(ctx, p, asset, &in, votes); err != nil {
			return nil, err
		}
	}
	if err := k.Inbounds.Set(ctx, key, in); err != nil {
		return nil, err
	}
	return &types.MsgSubmitInboundResponse{Status: in.Status, Votes: votes}, nil
}

func distinctHashes(votes []types.InboundVote) []string {
	seen := map[string]bool{}
	var out []string
	for _, v := range votes {
		if !seen[v.PayloadHash] {
			seen[v.PayloadHash] = true
			out = append(out, v.PayloadHash)
		}
	}
	sort.Strings(out)
	return out
}

// finalizeInbound mints an agreed inbound now or queues it behind the daily limit.
func (k Keeper) finalizeInbound(ctx context.Context, p types.Params, asset types.Asset, in *types.Inbound, votes uint32) error {
	ta, err := tokentypes.ParseTA(asset.Ta)
	if err != nil {
		return err
	}
	used, err := k.pruneWindow(ctx, ta)
	if err != nil {
		return err
	}
	if fitsInbound(used, in.Payload.Amount, asset.DailyLimit) {
		return k.mintInbound(ctx, p, ta, in, votes)
	}
	in.Status = types.INBOUND_STATUS_QUEUED
	seq, err := k.QueueSeq.Next(ctx)
	if err != nil {
		return err
	}
	if err := k.Queue.Set(ctx, seq, types.InboundKey{Chain: in.Chain, OriginTxId: in.OriginTxId, EventIndex: in.EventIndex}); err != nil {
		return err
	}
	return emit(ctx, &types.EventInboundQueued{
		Chain: in.Chain, OriginTxId: in.OriginTxId, EventIndex: in.EventIndex, Ta: in.Ta,
		Denom: tokentypes.DenomFromTA(ta), Amount: in.Payload.Amount.String(), Recipient: in.Payload.Recipient,
		Votes: votes, Threshold: p.Threshold,
	})
}

// mintInbound mints the agreed payload and marks the event processed forever.
func (k Keeper) mintInbound(ctx context.Context, p types.Params, ta []byte, in *types.Inbound, votes uint32) error {
	recipient, err := k.addressCodec.StringToBytes(in.Payload.Recipient)
	if err != nil {
		return types.ErrInvalidRecipient.Wrap(err.Error())
	}
	amount := in.Payload.Amount
	if err := k.tokenKeeper.MintTo(ctx, ta, amount, recipient); err != nil {
		return err
	}
	if err := k.addTotals(ctx, ta, amount, sdkmath.ZeroInt()); err != nil {
		return err
	}
	if err := k.addWindow(ctx, ta, amount); err != nil {
		return err
	}
	sdkCtx := sdk.UnwrapSDKContext(ctx)
	in.Status = types.INBOUND_STATUS_MINTED
	in.FinalizedHeight = sdkCtx.BlockHeight()
	in.FinalizedTime = sdkCtx.BlockTime().UTC()
	return emit(ctx, &types.EventInboundMinted{
		Chain: in.Chain, OriginTxId: in.OriginTxId, EventIndex: in.EventIndex, Ta: in.Ta,
		Denom: tokentypes.DenomFromTA(ta), Amount: amount.String(), Recipient: in.Payload.Recipient,
		DepositNonce: in.Payload.DepositNonce, OriginAsset: in.Payload.OriginAsset, Votes: votes, Threshold: p.Threshold,
	})
}

// ProcessQueue mints queued inbounds whose asset window has room, oldest first (end blocker).
// An asset whose oldest queued mint does not fit blocks its later ones (FIFO per asset); other
// assets go on. Nothing is minted while the bridge is paused or for a disabled asset. Each mint
// runs in a cached context: a failing entry is logged and stays queued, it never halts the chain.
func (k Keeper) ProcessQueue(ctx context.Context) error {
	p, err := k.Params.Get(ctx)
	if err != nil {
		return err
	}
	if p.Paused {
		return nil
	}
	type queued struct {
		seq uint64
		key types.InboundKey
	}
	var batch []queued
	err = k.Queue.Walk(ctx, nil, func(seq uint64, key types.InboundKey) (bool, error) {
		batch = append(batch, queued{seq, key})
		return len(batch) >= maxQueuedPerBlock, nil
	})
	if err != nil {
		return err
	}
	sdkCtx := sdk.UnwrapSDKContext(ctx)
	blocked := map[string]bool{}
	for _, q := range batch {
		ik := inboundKey(q.key.Chain, q.key.OriginTxId, q.key.EventIndex)
		in, err := k.Inbounds.Get(ctx, ik)
		if err != nil {
			return err
		}
		if blocked[in.Ta] {
			continue
		}
		asset, ok := p.AssetByTA(in.Ta)
		if !ok || !asset.Enabled {
			blocked[in.Ta] = true
			continue
		}
		cacheCtx, write := sdkCtx.CacheContext()
		minted, err := k.tryMintQueued(cacheCtx, p, asset, &in)
		if err != nil {
			sdkCtx.Logger().Error("bridge: queued mint failed", "inbound", q.key.Label(), "err", err)
			blocked[in.Ta] = true
			continue
		}
		if !minted {
			blocked[in.Ta] = true
			continue
		}
		if err := k.Inbounds.Set(cacheCtx, ik, in); err != nil {
			return err
		}
		if err := k.Queue.Remove(cacheCtx, q.seq); err != nil {
			return err
		}
		write()
	}
	return nil
}

func (k Keeper) tryMintQueued(ctx context.Context, p types.Params, asset types.Asset, in *types.Inbound) (bool, error) {
	ta, err := tokentypes.ParseTA(in.Ta)
	if err != nil {
		return false, err
	}
	used, err := k.pruneWindow(ctx, ta)
	if err != nil {
		return false, err
	}
	if !fitsInbound(used, in.Payload.Amount, asset.DailyLimit) {
		return false, nil
	}
	return true, k.mintInbound(ctx, p, ta, in, MaxVotes(p, *in))
}
