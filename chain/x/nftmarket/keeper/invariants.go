package keeper

import (
	"context"
	"fmt"

	"cosmossdk.io/collections"
	sdkmath "cosmossdk.io/math"

	"github.com/slipperyjar/degen-chain/chain/app/params"
	"github.com/slipperyjar/degen-chain/chain/invariants"
	"github.com/slipperyjar/degen-chain/chain/x/nftmarket/types"
)

// Invariants lists the x/nftmarket invariants.
func (k Keeper) Invariants() []invariants.Invariant {
	return []invariants.Invariant{
		{Module: types.ModuleName, Name: "offer-escrow", Check: k.CheckOfferEscrowInvariant},
		{Module: types.ModuleName, Name: "nft-escrow", Check: k.CheckNftEscrowInvariant},
	}
}

// CheckOfferEscrowInvariant verifies that the module account holds exactly the escrow of all
// offers (price_per_item × remaining, expired-but-not-yet-cleaned offers included).
func (k Keeper) CheckOfferEscrowInvariant(ctx context.Context) error {
	total := sdkmath.ZeroInt()
	if err := k.Offers.Walk(ctx, nil, func(_ uint64, o types.Offer) (bool, error) {
		total = total.Add(o.Escrow())
		return false, nil
	}); err != nil {
		return err
	}
	held := k.bankKeeper.GetBalance(ctx, k.moduleAddr, params.BaseDenom).Amount
	if !held.Equal(total) {
		return fmt.Errorf("x/nftmarket offer escrow broken: module holds %s, offers escrow %s", held, total)
	}
	return nil
}

// CheckNftEscrowInvariant verifies that every listed NFT is owned by the module account, that
// the module owns no other NFT (per class: escrowed NFTs == listings) and that the indexes match.
func (k Keeper) CheckNftEscrowInvariant(ctx context.Context) error {
	perClass := map[string]uint64{}
	var broken []string
	var count uint64
	if err := k.Listings.Walk(ctx, nil, func(id uint64, l types.Listing) (bool, error) {
		count++
		perClass[l.Collection]++
		if owner := k.nftKeeper.GetOwner(ctx, l.Collection, l.NftId); !owner.Equals(k.moduleAddr) {
			broken = append(broken, fmt.Sprintf("listing %d: %s/%s owned by %s", id, l.Collection, l.NftId, owner))
		}
		return false, nil
	}); err != nil {
		return err
	}
	for _, class := range k.nftKeeper.GetClasses(ctx) {
		if held := k.nftKeeper.GetBalance(ctx, class.Id, k.moduleAddr); held != perClass[class.Id] {
			broken = append(broken, fmt.Sprintf("class %s: module holds %d NFTs, %d listings", class.Id, held, perClass[class.Id]))
		}
	}
	var indexed uint64
	if err := k.ListingByNft.Walk(ctx, nil, func(_ collections.Pair[string, string], _ uint64) (bool, error) {
		indexed++
		return false, nil
	}); err != nil {
		return err
	}
	if indexed != count {
		broken = append(broken, fmt.Sprintf("listing_by_nft has %d entries for %d listings", indexed, count))
	}
	if len(broken) > 0 {
		return fmt.Errorf("x/nftmarket nft escrow broken: %v", broken)
	}
	return nil
}
