// Package keeper implements x/bridge: a federated lock-and-mint bridge for testnet assets
// (01 §12, P14). Attesters vote on deposits seen on external networks (threshold identical
// votes mint the wrapped token), users burn wrapped tokens with MsgBridgeOut, attesters sign
// the release payload and any relayer submits the signatures to the bridge contract or program.
package keeper

import (
	"context"
	"errors"
	"fmt"
	"time"

	"cosmossdk.io/collections"
	"cosmossdk.io/core/address"
	corestore "cosmossdk.io/core/store"
	sdkmath "cosmossdk.io/math"
	"github.com/cosmos/cosmos-sdk/codec"
	sdk "github.com/cosmos/cosmos-sdk/types"
	"github.com/cosmos/gogoproto/proto"

	"github.com/slipperyjar/degen-chain/chain/x/bridge/types"
	tokentypes "github.com/slipperyjar/degen-chain/chain/x/token/types"
)

// LimitWindow is the length of the rolling limit window (01 §12).
const LimitWindow = 24 * time.Hour

// Gas charged for verifying one release signature (on top of the store gas): the same order as
// the ante handler's secp256k1 cost, so a flood of bad signatures is not free.
const sigVerifyGas = 2_000

// Keeper of x/bridge.
type Keeper struct {
	cdc          codec.BinaryCodec
	storeService corestore.KVStoreService
	addressCodec address.Codec
	authority    []byte

	authKeeper  types.AccountKeeper
	bankKeeper  types.BankKeeper
	tokenKeeper types.TokenKeeper

	Schema collections.Schema
	Params collections.Item[types.Params]
	// Inbounds maps (chain, origin_tx_id, event_index) → Inbound. Entries are never deleted:
	// a MINTED entry is the "processed forever" record.
	Inbounds collections.Map[collections.Triple[string, string, uint32], types.Inbound]
	// Outbounds maps id → Outbound.
	Outbounds      collections.Map[uint64, types.Outbound]
	NextOutboundID collections.Item[uint64]
	// OutboundByStatus is the set of (dest chain, status, id) for PendingOutbound.
	OutboundByStatus collections.KeySet[collections.Triple[string, int32, uint64]]
	// Queue maps sequence → key of a QUEUED inbound (mint order).
	Queue    collections.Map[uint64, types.InboundKey]
	QueueSeq collections.Sequence
	// QueueByTA indexes Queue per asset: (ta string, sequence).
	QueueByTA collections.KeySet[collections.Pair[string, uint64]]
	// Window maps (ta, sequence) → entry of the rolling limit window; sequences grow with block
	// time, so the first entries of an asset are its oldest.
	Window     collections.Map[collections.Pair[[]byte, uint64], types.WindowEntry]
	WindowSeq  collections.Sequence
	WindowUsed collections.Map[[]byte, sdkmath.Int]
	// Totals maps ta → lifetime minted and burned amounts (supply invariant).
	Totals collections.Map[[]byte, types.AssetTotals]
}

// NewKeeper creates the x/bridge keeper. authority may send MsgUpdateBridgeParams (gov by default).
func NewKeeper(
	cdc codec.BinaryCodec,
	storeService corestore.KVStoreService,
	addressCodec address.Codec,
	authority []byte,
	authKeeper types.AccountKeeper,
	bankKeeper types.BankKeeper,
	tokenKeeper types.TokenKeeper,
) Keeper {
	if _, err := addressCodec.BytesToString(authority); err != nil {
		panic(fmt.Sprintf("invalid x/bridge authority: %v", err))
	}
	sb := collections.NewSchemaBuilder(storeService)
	k := Keeper{
		cdc:          cdc,
		storeService: storeService,
		addressCodec: addressCodec,
		authority:    authority,
		authKeeper:   authKeeper,
		bankKeeper:   bankKeeper,
		tokenKeeper:  tokenKeeper,

		Params: collections.NewItem(sb, types.ParamsKey, "params", codec.CollValue[types.Params](cdc)),
		Inbounds: collections.NewMap(sb, types.InboundsKey, "inbounds",
			collections.TripleKeyCodec(collections.StringKey, collections.StringKey, collections.Uint32Key),
			codec.CollValue[types.Inbound](cdc)),
		Outbounds:      collections.NewMap(sb, types.OutboundsKey, "outbounds", collections.Uint64Key, codec.CollValue[types.Outbound](cdc)),
		NextOutboundID: collections.NewItem(sb, types.NextOutboundIDKey, "next_outbound_id", collections.Uint64Value),
		OutboundByStatus: collections.NewKeySet(sb, types.OutboundByStatusKey, "outbound_by_status",
			collections.TripleKeyCodec(collections.StringKey, collections.Int32Key, collections.Uint64Key)),
		Queue:    collections.NewMap(sb, types.QueueKey, "queue", collections.Uint64Key, codec.CollValue[types.InboundKey](cdc)),
		QueueSeq: collections.NewSequence(sb, types.QueueSeqKey, "queue_seq"),
		QueueByTA: collections.NewKeySet(sb, types.QueueByTAKey, "queue_by_ta",
			collections.PairKeyCodec(collections.StringKey, collections.Uint64Key)),
		Window: collections.NewMap(sb, types.WindowKey, "window",
			collections.PairKeyCodec(collections.BytesKey, collections.Uint64Key), codec.CollValue[types.WindowEntry](cdc)),
		WindowSeq:  collections.NewSequence(sb, types.WindowSeqKey, "window_seq"),
		WindowUsed: collections.NewMap(sb, types.WindowUsedKey, "window_used", collections.BytesKey, sdk.IntValue),
		Totals:     collections.NewMap(sb, types.TotalsKey, "totals", collections.BytesKey, codec.CollValue[types.AssetTotals](cdc)),
	}
	schema, err := sb.Build()
	if err != nil {
		panic(err)
	}
	k.Schema = schema
	return k
}

// GetAuthority returns the bech32 authority address.
func (k Keeper) GetAuthority() string {
	s, _ := k.addressCodec.BytesToString(k.authority)
	return s
}

// GetParams returns the module parameters.
func (k Keeper) GetParams(ctx context.Context) (types.Params, error) {
	return k.Params.Get(ctx)
}

func blockTime(ctx context.Context) time.Time {
	return sdk.UnwrapSDKContext(ctx).BlockTime()
}

func emit(ctx context.Context, ev proto.Message) error {
	return sdk.UnwrapSDKContext(ctx).EventManager().EmitTypedEvent(ev)
}

// parseTA accepts a TA or a "t/{TA}" denom.
func parseTA(s string) ([]byte, error) {
	if ta, err := tokentypes.TAFromDenom(s); err == nil {
		return ta, nil
	}
	return tokentypes.ParseTA(s)
}

func zeroInt(v sdkmath.Int) sdkmath.Int {
	if v.IsNil() {
		return sdkmath.ZeroInt()
	}
	return v
}

// totals returns the lifetime totals of an asset (zero when the asset never moved).
func (k Keeper) totals(ctx context.Context, ta []byte) (types.AssetTotals, error) {
	t, err := k.Totals.Get(ctx, ta)
	if err != nil && !errors.Is(err, collections.ErrNotFound) {
		return t, err
	}
	t.Minted, t.Burned = zeroInt(t.Minted), zeroInt(t.Burned)
	return t, nil
}

func (k Keeper) addTotals(ctx context.Context, ta []byte, minted, burned sdkmath.Int) error {
	t, err := k.totals(ctx, ta)
	if err != nil {
		return err
	}
	t.Minted = t.Minted.Add(minted)
	t.Burned = t.Burned.Add(burned)
	return k.Totals.Set(ctx, ta, t)
}
