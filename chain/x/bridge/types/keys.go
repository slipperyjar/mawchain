package types

import "cosmossdk.io/collections"

const (
	// ModuleName is the name of x/bridge, also its module account and error codespace.
	ModuleName = "bridge"

	// StoreKey is the KV store key of x/bridge.
	StoreKey = ModuleName

	// GovModuleName is the default authority of MsgUpdateBridgeParams.
	GovModuleName = "gov"
)

// Store prefixes (collections).
var (
	// ParamsKey stores Params.
	ParamsKey = collections.NewPrefix(0)
	// InboundsKey maps (chain, origin_tx_id, event_index) → Inbound.
	InboundsKey = collections.NewPrefix(1)
	// OutboundsKey maps id → Outbound.
	OutboundsKey = collections.NewPrefix(2)
	// NextOutboundIDKey stores the id of the next Outbound.
	NextOutboundIDKey = collections.NewPrefix(3)
	// OutboundByStatusKey is the set of (chain, status, id).
	OutboundByStatusKey = collections.NewPrefix(4)
	// QueueKey maps a queue sequence → InboundKey of a QUEUED inbound.
	QueueKey = collections.NewPrefix(5)
	// QueueSeqKey is the queue sequence.
	QueueSeqKey = collections.NewPrefix(6)
	// WindowKey maps (ta bytes, window sequence) → WindowEntry.
	WindowKey = collections.NewPrefix(7)
	// WindowSeqKey is the window sequence (monotonic, so entries of an asset are time-ordered).
	WindowSeqKey = collections.NewPrefix(8)
	// WindowUsedKey maps ta bytes → the sum of the asset's window entries.
	WindowUsedKey = collections.NewPrefix(9)
	// TotalsKey maps ta bytes → AssetTotals.
	TotalsKey = collections.NewPrefix(10)
	// QueueByTAKey is the set of (ta string, queue sequence): the mint queue indexed per asset, so
	// the end blocker walks every asset's own head (consensus version 2).
	QueueByTAKey = collections.NewPrefix(11)
)
