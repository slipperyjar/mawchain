package types

import "cosmossdk.io/collections"

const (
	// ModuleName is the name of x/nftmarket, also its module account and error codespace.
	ModuleName = "nftmarket"

	// StoreKey is the KV store key of x/nftmarket.
	StoreKey = ModuleName

	// GovModuleName is the default authority of MsgUpdateParams.
	GovModuleName = "gov"
)

// Store prefixes (collections).
var (
	ParamsKey        = collections.NewPrefix(0)
	ListingSeqKey    = collections.NewPrefix(1)
	OfferSeqKey      = collections.NewPrefix(2)
	ListingsKey      = collections.NewPrefix(3)
	OffersKey        = collections.NewPrefix(4)
	ListingByNftKey  = collections.NewPrefix(5)
	ListingsByPrice  = collections.NewPrefix(6)
	ListingsBySeller = collections.NewPrefix(7)
	ListingExpiry    = collections.NewPrefix(8)
	ItemOffersByNft  = collections.NewPrefix(9)
	CollOffersByColl = collections.NewPrefix(10)
	OffersByBidder   = collections.NewPrefix(11)
	OfferExpiry      = collections.NewPrefix(12)
)
