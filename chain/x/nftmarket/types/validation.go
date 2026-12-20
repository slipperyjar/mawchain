package types

import (
	"fmt"
	"math"
	"time"

	sdkmath "cosmossdk.io/math"
	sdk "github.com/cosmos/cosmos-sdk/types"

	nftlaunchtypes "github.com/slipperyjar/degen-chain/chain/x/nftlaunch/types"
	tokentypes "github.com/slipperyjar/degen-chain/chain/x/token/types"
)

// PriceKeyLength is the size of the big-endian price in the price indexes. Prices are capped at
// the token supply cap (2^128 - 1), so 16 bytes keep the byte order equal to the numeric order.
const PriceKeyLength = 16

// ValidatePrice checks 0 < price <= 2^128 - 1 (the token supply cap).
func ValidatePrice(price sdkmath.Int) error {
	if price.IsNil() || !price.IsPositive() {
		return ErrInvalidPrice.Wrap("price must be a positive integer")
	}
	if price.GT(tokentypes.MaxSupply) {
		return ErrInvalidPrice.Wrapf("price %s exceeds %s", price, tokentypes.MaxSupply)
	}
	return nil
}

// PriceKey encodes a validated price as 16 big-endian bytes for the price indexes.
func PriceKey(price sdkmath.Int) []byte {
	bz := price.BigInt().Bytes()
	out := make([]byte, PriceKeyLength)
	copy(out[PriceKeyLength-len(bz):], bz)
	return out
}

// ValidateExpiry checks that an optional expiry lies after the block time and at most
// MaxExpiryDuration after it.
func ValidateExpiry(expiresAt *time.Time, now time.Time) error {
	if expiresAt == nil {
		return nil
	}
	if !expiresAt.After(now) {
		return ErrInvalidExpiry.Wrapf("expires_at %s is not after the block time %s", expiresAt.UTC(), now.UTC())
	}
	if expiresAt.After(now.Add(MaxExpiryDuration)) {
		return ErrInvalidExpiry.Wrapf("expires_at %s is more than %s after the block time", expiresAt.UTC(), MaxExpiryDuration)
	}
	return nil
}

// minExpiry and maxExpiry bound expires_at in genesis: ExpiryKey must not overflow.
var (
	minExpiry = time.Unix(0, 0)
	maxExpiry = time.Unix(0, math.MaxInt64)
)

func validateStoredExpiry(expiresAt *time.Time) error {
	if expiresAt != nil && (expiresAt.Before(minExpiry) || expiresAt.After(maxExpiry)) {
		return ErrInvalidExpiry.Wrapf("expires_at %s is out of range", expiresAt.UTC())
	}
	return nil
}

// ExpiryKey is the key of an expiry in the expiry queues: Unix nanoseconds, which the
// collections Int64Key encodes in time order.
func ExpiryKey(t time.Time) int64 {
	return t.UnixNano()
}

// Expired reports whether an optional expiry has passed at now (expires_at is exclusive).
func Expired(expiresAt *time.Time, now time.Time) bool {
	return expiresAt != nil && !now.Before(*expiresAt)
}

// Split is the settlement of one sale (01 §11).
type Split struct {
	Royalty sdkmath.Int
	Fee     sdkmath.Int
	Seller  sdkmath.Int
}

// SettleSale splits price: royalty = floor(price × royalty_bps / 10000) to the royalty
// recipient, fee = ceil(price × market_fee_bps / 10000) to the treasury (rounding favors the
// protocol), the rest to the seller. Royalty + fee + seller == price exactly; with both rates
// capped at 10% the seller share is never negative.
func SettleSale(price sdkmath.Int, royaltyBps, feeBps uint32) Split {
	royalty := nftlaunchtypes.MulBpsFloor(price, royaltyBps)
	fee := nftlaunchtypes.MulBpsCeil(price, feeBps)
	return Split{Royalty: royalty, Fee: fee, Seller: price.Sub(royalty).Sub(fee)}
}

// Escrow is the amount an offer holds: price_per_item × remaining.
func (o Offer) Escrow() sdkmath.Int {
	return o.PricePerItem.MulRaw(int64(o.Remaining))
}

// Validate checks a listing (genesis).
func (l Listing) Validate() error {
	if l.Id == 0 {
		return ErrListingNotFound.Wrap("listing id 0")
	}
	if l.Collection == "" || l.NftId == "" {
		return ErrNftNotFound.Wrapf("listing %d: empty collection or nft_id", l.Id)
	}
	if _, err := sdk.AccAddressFromBech32(l.Seller); err != nil {
		return ErrInvalidAddress.Wrapf("listing %d seller: %v", l.Id, err)
	}
	if err := validateStoredExpiry(l.ExpiresAt); err != nil {
		return err
	}
	return ValidatePrice(l.Price)
}

// Validate checks an offer (genesis).
func (o Offer) Validate() error {
	if o.Id == 0 {
		return ErrOfferNotFound.Wrap("offer id 0")
	}
	switch o.Kind {
	case OFFER_KIND_ITEM:
		if o.NftId == "" || o.Quantity != 1 {
			return ErrWrongOfferKind.Wrapf("item offer %d needs nft_id and quantity 1", o.Id)
		}
	case OFFER_KIND_COLLECTION:
		if o.NftId != "" {
			return ErrWrongOfferKind.Wrapf("collection offer %d must not set nft_id", o.Id)
		}
	default:
		return ErrWrongOfferKind.Wrapf("offer %d: kind %s", o.Id, o.Kind)
	}
	if o.Collection == "" {
		return ErrCollectionUnknown.Wrapf("offer %d: empty collection", o.Id)
	}
	if _, err := sdk.AccAddressFromBech32(o.Bidder); err != nil {
		return ErrInvalidAddress.Wrapf("offer %d bidder: %v", o.Id, err)
	}
	if o.Quantity < 1 || o.Quantity > MaxOfferQuantity || o.Remaining < 1 || o.Remaining > o.Quantity {
		return ErrInvalidQuantity.Wrapf("offer %d: quantity %d, remaining %d", o.Id, o.Quantity, o.Remaining)
	}
	if err := validateStoredExpiry(o.ExpiresAt); err != nil {
		return err
	}
	return ValidatePrice(o.PricePerItem)
}

// DefaultGenesis returns the default genesis state.
func DefaultGenesis() *GenesisState {
	return &GenesisState{
		Params:        DefaultParams(),
		Listings:      []Listing{},
		Offers:        []Offer{},
		NextListingId: 1,
		NextOfferId:   1,
	}
}

// Validate performs stateless validation of the genesis state.
func (gs GenesisState) Validate() error {
	if err := gs.Params.Validate(); err != nil {
		return err
	}
	if gs.NextListingId < 1 || gs.NextOfferId < 1 {
		return fmt.Errorf("next_listing_id and next_offer_id must be at least 1")
	}
	ids := map[uint64]bool{}
	nfts := map[string]bool{}
	for _, l := range gs.Listings {
		if err := l.Validate(); err != nil {
			return err
		}
		if ids[l.Id] || l.Id >= gs.NextListingId {
			return ErrDuplicateListing.Wrapf("listing id %d (next %d)", l.Id, gs.NextListingId)
		}
		key := l.Collection + "/" + l.NftId
		if nfts[key] {
			return ErrAlreadyListed.Wrapf("%s listed twice", key)
		}
		ids[l.Id], nfts[key] = true, true
	}
	offerIDs := map[uint64]bool{}
	for _, o := range gs.Offers {
		if err := o.Validate(); err != nil {
			return err
		}
		if offerIDs[o.Id] || o.Id >= gs.NextOfferId {
			return ErrOfferNotFound.Wrapf("offer id %d duplicate or >= next %d", o.Id, gs.NextOfferId)
		}
		offerIDs[o.Id] = true
	}
	return nil
}
