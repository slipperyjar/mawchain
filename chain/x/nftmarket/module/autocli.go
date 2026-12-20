package nftmarket

import (
	autocliv1 "cosmossdk.io/api/cosmos/autocli/v1"

	"github.com/slipperyjar/degen-chain/chain/x/nftmarket/types"
)

// AutoCLIOptions implements autocli.HasAutoCLIConfig: every x/nftmarket command is generated.
// Prices are integers in base units; --expires-at takes an RFC 3339 time.
func (AppModule) AutoCLIOptions() *autocliv1.ModuleOptions {
	return &autocliv1.ModuleOptions{
		Query: &autocliv1.ServiceCommandDescriptor{
			Service: types.Query_serviceDesc.ServiceName,
			RpcCommandOptions: []*autocliv1.RpcCommandOptions{
				{RpcMethod: "Params", Use: "params", Short: "Show the x/nftmarket parameters"},
				{
					RpcMethod:      "Listing",
					Use:            "listing [id]",
					Short:          "Show a listing",
					PositionalArgs: []*autocliv1.PositionalArgDescriptor{{ProtoField: "id"}},
				},
				{
					RpcMethod:      "ListingByNft",
					Use:            "listing-by-nft [collection] [nft-id]",
					Short:          "Show the listing of an NFT",
					PositionalArgs: []*autocliv1.PositionalArgDescriptor{{ProtoField: "collection"}, {ProtoField: "nft_id"}},
				},
				{
					RpcMethod:      "ListingsByCollection",
					Use:            "listings [collection]",
					Short:          "List the active listings of a collection, cheapest first (--reverse for the most expensive)",
					PositionalArgs: []*autocliv1.PositionalArgDescriptor{{ProtoField: "collection"}},
				},
				{
					RpcMethod:      "ListingsBySeller",
					Use:            "listings-by-seller [seller]",
					Short:          "List the active listings of a seller",
					PositionalArgs: []*autocliv1.PositionalArgDescriptor{{ProtoField: "seller"}},
				},
				{
					RpcMethod:      "Offer",
					Use:            "offer [id]",
					Short:          "Show an item or collection offer",
					PositionalArgs: []*autocliv1.PositionalArgDescriptor{{ProtoField: "id"}},
				},
				{
					RpcMethod:      "OffersByNft",
					Use:            "offers-by-nft [collection] [nft-id]",
					Short:          "List the active item offers on an NFT, highest first",
					PositionalArgs: []*autocliv1.PositionalArgDescriptor{{ProtoField: "collection"}, {ProtoField: "nft_id"}},
				},
				{
					RpcMethod:      "CollectionOffers",
					Use:            "collection-offers [collection]",
					Short:          "List the active collection offers of a collection, highest first",
					PositionalArgs: []*autocliv1.PositionalArgDescriptor{{ProtoField: "collection"}},
				},
				{
					RpcMethod:      "OffersByBidder",
					Use:            "offers-by-bidder [bidder]",
					Short:          "List the active offers of a bidder",
					PositionalArgs: []*autocliv1.PositionalArgDescriptor{{ProtoField: "bidder"}},
				},
			},
		},
		Tx: &autocliv1.ServiceCommandDescriptor{
			Service: types.Msg_serviceDesc.ServiceName,
			RpcCommandOptions: []*autocliv1.RpcCommandOptions{
				{
					RpcMethod: "List",
					Use:       "list [collection] [nft-id] [price]",
					Short:     "List an NFT at a fixed price in base units (it moves into escrow)",
					PositionalArgs: []*autocliv1.PositionalArgDescriptor{
						{ProtoField: "collection"}, {ProtoField: "nft_id"}, {ProtoField: "price"},
					},
				},
				{
					RpcMethod:      "CancelListing",
					Use:            "cancel-listing [listing-id]",
					Short:          "Cancel a listing and take the NFT back",
					PositionalArgs: []*autocliv1.PositionalArgDescriptor{{ProtoField: "listing_id"}},
				},
				{
					RpcMethod: "Buy",
					Use:       "buy [max-total] [listing-id...]",
					Short:     "Buy 1..20 listings atomically, paying at most max-total base units",
					PositionalArgs: []*autocliv1.PositionalArgDescriptor{
						{ProtoField: "max_total"}, {ProtoField: "listing_ids", Varargs: true},
					},
				},
				{
					RpcMethod: "MakeOffer",
					Use:       "make-offer [collection] [nft-id] [price]",
					Short:     "Offer a price in base units for one NFT (escrowed)",
					PositionalArgs: []*autocliv1.PositionalArgDescriptor{
						{ProtoField: "collection"}, {ProtoField: "nft_id"}, {ProtoField: "price"},
					},
				},
				{
					RpcMethod:      "CancelOffer",
					Use:            "cancel-offer [offer-id]",
					Short:          "Cancel an offer and get the escrow back",
					PositionalArgs: []*autocliv1.PositionalArgDescriptor{{ProtoField: "offer_id"}},
				},
				{
					RpcMethod:      "AcceptOffer",
					Use:            "accept-offer [offer-id]",
					Short:          "Sell your NFT (owned or listed) to an item offer",
					PositionalArgs: []*autocliv1.PositionalArgDescriptor{{ProtoField: "offer_id"}},
				},
				{
					RpcMethod: "MakeCollectionOffer",
					Use:       "make-collection-offer [collection] [price-per-item] [quantity]",
					Short:     "Offer a price per NFT for up to quantity NFTs of a collection (escrowed)",
					PositionalArgs: []*autocliv1.PositionalArgDescriptor{
						{ProtoField: "collection"}, {ProtoField: "price_per_item"}, {ProtoField: "quantity"},
					},
				},
				{
					RpcMethod:      "AcceptCollectionOffer",
					Use:            "accept-collection-offer [offer-id] [nft-id]",
					Short:          "Sell one NFT of the collection to a collection offer",
					PositionalArgs: []*autocliv1.PositionalArgDescriptor{{ProtoField: "offer_id"}, {ProtoField: "nft_id"}},
				},
				{RpcMethod: "UpdateParams", Skip: true}, // governance only
			},
		},
	}
}
