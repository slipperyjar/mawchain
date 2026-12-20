package types

import (
	"context"

	"cosmossdk.io/core/address"
	sdkmath "cosmossdk.io/math"
	sdk "github.com/cosmos/cosmos-sdk/types"
	banktypes "github.com/cosmos/cosmos-sdk/x/bank/types"
)

// AccountKeeper is what x/token needs from x/auth.
type AccountKeeper interface {
	AddressCodec() address.Codec
	GetModuleAddress(moduleName string) sdk.AccAddress
}

// BankKeeper is what x/token needs from x/bank.
type BankKeeper interface {
	MintCoins(ctx context.Context, moduleName string, amt sdk.Coins) error
	BurnCoins(ctx context.Context, moduleName string, amt sdk.Coins) error
	SendCoinsFromModuleToAccount(ctx context.Context, senderModule string, recipientAddr sdk.AccAddress, amt sdk.Coins) error
	SendCoinsFromAccountToModule(ctx context.Context, senderAddr sdk.AccAddress, recipientModule string, amt sdk.Coins) error
	SendCoinsFromModuleToModule(ctx context.Context, senderModule, recipientModule string, amt sdk.Coins) error
	BlockedAddr(addr sdk.AccAddress) bool
	GetSupply(ctx context.Context, denom string) sdk.Coin
	HasSupply(ctx context.Context, denom string) bool
	SetDenomMetaData(ctx context.Context, denomMetaData banktypes.Metadata)
}

// CreateTokenRequest is the input of TokenKeeper.CreateTokenFor.
type CreateTokenRequest struct {
	// Creator is part of the TA preimage: a user for standard tokens, the launchpad or bridge
	// module account for curve and wrapped tokens.
	Creator sdk.AccAddress
	// Salt is the other part of the TA preimage (01 §2.3).
	Salt          [SaltLength]byte
	Symbol        string
	Name          string
	Decimals      uint32
	Metadata      Metadata
	Origin        Origin // ORIGIN_LAUNCHPAD, ORIGIN_STANDARD or ORIGIN_BRIDGE
	OriginChain   string
	OriginAddress string
	// InitialSupply is minted to Recipient at creation (may be zero).
	InitialSupply sdkmath.Int
	// Recipient of the initial supply; nil means Creator (or RecipientModule when set).
	Recipient sdk.AccAddress
	// RecipientModule, when set, receives the initial supply in its module account instead of
	// Recipient (bank refuses to send to module addresses as accounts). The launchpad keeps the
	// curve supply this way. Mutually exclusive with Recipient.
	RecipientModule string
	// MetadataAdmin may update the metadata; nil means nobody (immutable metadata).
	MetadataAdmin sdk.AccAddress
	// MintAdmin may mint more supply; nil means a fixed supply forever.
	MintAdmin sdk.AccAddress
}

// TokenKeeper is the API x/token offers to other modules: x/launchpad (P02) creates curve
// tokens, x/bridge (P14) creates, mints and burns wrapped assets, apps and x/amm look tokens up.
// Keeper calls skip the Msg-level checks (fees, signer = admin) but keep every invariant:
// validation, TA uniqueness, supply cap, fixed supply when there is no mint admin.
type TokenKeeper interface {
	// CreateTokenFor registers a token, sets its bank metadata and mints InitialSupply.
	// It does not charge Params.creation_fee; callers charge their own fees.
	CreateTokenFor(ctx context.Context, req CreateTokenRequest) (Token, error)
	// GetToken returns the token with these TA bytes or ErrTokenNotFound.
	GetToken(ctx context.Context, ta []byte) (Token, error)
	// GetTokenByDenom returns the token registered under a denom ("t/{TA}" or external).
	GetTokenByDenom(ctx context.Context, denom string) (Token, error)
	// MintTo mints amount to recipient. Fails with ErrNotMintable when the token has no mint admin.
	MintTo(ctx context.Context, ta []byte, amount sdkmath.Int, recipient sdk.AccAddress) error
	// BurnFrom burns amount from owner's balance. External (IBC) denoms cannot be burned here.
	BurnFrom(ctx context.Context, ta []byte, amount sdkmath.Int, owner sdk.AccAddress) error
	// SetDenomMetadata writes the x/bank metadata derived from the token (01 §3).
	SetDenomMetadata(ctx context.Context, token Token) error
}
