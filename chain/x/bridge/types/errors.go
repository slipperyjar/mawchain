package types

import "cosmossdk.io/errors"

// x/bridge errors (01 §12, §14): codespace "bridge", codes start at 2.
var (
	ErrBridgePaused       = errors.Register(ModuleName, 2, "bridge is paused")
	ErrLimitExceeded      = errors.Register(ModuleName, 3, "bridge limit exceeded")
	ErrAmountTooSmall     = errors.Register(ModuleName, 4, "amount below the bridge minimum")
	ErrUnauthorized       = errors.Register(ModuleName, 5, "unauthorized")
	ErrNotAttester        = errors.Register(ModuleName, 6, "signer is not an attester")
	ErrUnknownChain       = errors.Register(ModuleName, 7, "unknown chain")
	ErrChainDisabled      = errors.Register(ModuleName, 8, "chain disabled")
	ErrUnknownAsset       = errors.Register(ModuleName, 9, "unknown bridge asset")
	ErrAssetDisabled      = errors.Register(ModuleName, 10, "bridge asset disabled")
	ErrInvalidAmount      = errors.Register(ModuleName, 11, "invalid amount")
	ErrInvalidDestAddress = errors.Register(ModuleName, 12, "invalid destination address")
	ErrInvalidRecipient   = errors.Register(ModuleName, 13, "invalid recipient")
	ErrAlreadyProcessed   = errors.Register(ModuleName, 14, "deposit already processed")
	ErrDuplicateVote      = errors.Register(ModuleName, 15, "attester already voted")
	ErrOutboundNotFound   = errors.Register(ModuleName, 16, "outbound not found")
	ErrInvalidSignature   = errors.Register(ModuleName, 17, "invalid release signature")
	ErrDuplicateSignature = errors.Register(ModuleName, 18, "attester already signed")
	ErrInvalidParams      = errors.Register(ModuleName, 19, "invalid params")
	ErrInboundNotFound    = errors.Register(ModuleName, 20, "inbound not found")
	ErrInvalidOriginTx    = errors.Register(ModuleName, 21, "invalid origin transaction id")
	ErrWrongChain         = errors.Register(ModuleName, 22, "asset does not belong to this chain")
	ErrNotPaused          = errors.Register(ModuleName, 23, "bridge is not paused")
	ErrInvalidAddress     = errors.Register(ModuleName, 24, "invalid address")
)
