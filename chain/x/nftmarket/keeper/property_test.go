package keeper_test

import (
	"fmt"
	"testing"
	"time"

	sdkmath "cosmossdk.io/math"
	sdk "github.com/cosmos/cosmos-sdk/types"
	"github.com/stretchr/testify/require"
	"pgregory.net/rapid"

	"github.com/slipperyjar/degen-chain/chain/app/params"
	"github.com/slipperyjar/degen-chain/chain/testutil/nfttest"
	"github.com/slipperyjar/degen-chain/chain/x/nftmarket/keeper"
	"github.com/slipperyjar/degen-chain/chain/x/nftmarket/types"
)

// TestMarketEscrowProperty runs random sequences of market operations (each one atomic, like a
// tx: its writes are kept only on success) and checks after every step that
//   - the module's coin balance equals Σ price_per_item × remaining of the open offers, and
//   - the module holds exactly the NFTs of the open listings, one listing per NFT.
func TestMarketEscrowProperty(t *testing.T) {
	f := setup(t, 4)
	traders := []sdk.AccAddress{f.Accounts[1].Address, f.Accounts[2].Address, f.Accounts[3].Address}
	coll := nfttest.PublicCollection(t, f.TestApp, f.Accounts[0].Address, 9, sdkmath.ZeroInt())
	const perTrader = 4
	var nftIDs []string
	for _, tr := range traders {
		nftIDs = append(nftIDs, nfttest.Mint(t, f.TestApp, coll, tr, perTrader)...)
	}
	f.NextBlock()
	k := f.NFTMarketKeeper
	module := k.ModuleAddress()

	succeeded := map[int]int{}
	rapid.Check(t, func(rt *rapid.T) {
		base, _ := f.Ctx().CacheContext()
		ctx := base
		var listingSeq, offerSeq uint64 = 1, 1

		check := func(step string) {
			escrow := sdkmath.ZeroInt()
			require.NoError(rt, k.Offers.Walk(ctx, nil, func(_ uint64, o types.Offer) (bool, error) {
				escrow = escrow.Add(o.Escrow())
				return false, nil
			}))
			require.Truef(rt, escrow.Equal(f.BankKeeper.GetBalance(ctx, module, params.BaseDenom).Amount),
				"%s: escrow %s != module balance", step, escrow)

			listed := map[string]bool{}
			require.NoError(rt, k.Listings.Walk(ctx, nil, func(_ uint64, l types.Listing) (bool, error) {
				require.Falsef(rt, listed[l.NftId], "%s: two listings for %s", step, l.NftId)
				listed[l.NftId] = true
				require.Truef(rt, f.NFTKeeper.GetOwner(ctx, coll, l.NftId).Equals(module), "%s: listed %s not escrowed", step, l.NftId)
				return false, nil
			}))
			require.Equalf(rt, uint64(len(listed)), f.NFTKeeper.GetBalance(ctx, coll, module), "%s: escrowed NFTs != listings", step)
			require.NoError(rt, k.CheckOfferEscrowInvariant(ctx))
			require.NoError(rt, k.CheckNftEscrowInvariant(ctx))
		}

		// holderOf is the account that may sell nftID: its owner, or the seller of the listing
		// that holds it in escrow.
		holderOf := func(c sdk.Context, nftID string) sdk.AccAddress {
			owner := f.NFTKeeper.GetOwner(c, coll, nftID)
			if !owner.Equals(module) {
				return owner
			}
			var seller sdk.AccAddress
			require.NoError(rt, k.Listings.Walk(c, nil, func(_ uint64, l types.Listing) (bool, error) {
				if l.NftId != nftID {
					return false, nil
				}
				seller = sdk.MustAccAddressFromBech32(l.Seller)
				return true, nil
			}))
			require.NotNil(rt, seller, "escrowed %s has no listing", nftID)
			return seller
		}

		var curOp int
		atomic := func(op func(sdk.Context) error) {
			cc, write := ctx.CacheContext()
			if op(cc) == nil {
				write()
				succeeded[curOp]++
			}
		}

		trader := rapid.SampledFrom(traders)
		nftID := rapid.SampledFrom(nftIDs)
		price := rapid.Custom(func(t *rapid.T) sdkmath.Int {
			return sdkmath.NewInt(rapid.Int64Range(1, 50).Draw(t, "units")).Mul(degen(1)).AddRaw(rapid.Int64Range(0, 999).Draw(t, "dust"))
		})
		steps := rapid.IntRange(1, 40).Draw(rt, "steps")
		for i := 0; i < steps; i++ {
			op := rapid.IntRange(0, 8).Draw(rt, "op")
			curOp = op
			switch op {
			case 0: // list
				var exp *time.Time
				if rapid.Bool().Draw(rt, "expiring") {
					e := ctx.BlockTime().Add(time.Duration(rapid.IntRange(1, 120).Draw(rt, "ttl")) * time.Second)
					exp = &e
				}
				atomic(func(c sdk.Context) error {
					_, err := k.List(c, trader.Draw(rt, "seller"), coll, nftID.Draw(rt, "nft"), price.Draw(rt, "price"), exp)
					if err == nil {
						listingSeq++
					}
					return err
				})
			case 1: // cancel listing
				atomic(func(c sdk.Context) error {
					return k.CancelListing(c, trader.Draw(rt, "seller").String(), rapid.Uint64Range(1, listingSeq).Draw(rt, "listing"))
				})
			case 2: // buy (sweep)
				n := rapid.IntRange(1, 4).Draw(rt, "n")
				ids := make([]uint64, n)
				for j := range ids {
					ids[j] = rapid.Uint64Range(1, listingSeq).Draw(rt, "listing")
				}
				atomic(func(c sdk.Context) error {
					_, err := k.Buy(c, trader.Draw(rt, "buyer"), ids, degen(1_000))
					return err
				})
			case 3: // item offer
				atomic(func(c sdk.Context) error {
					_, err := k.MakeOffer(c, keeperOffer(trader.Draw(rt, "bidder"), coll, nftID.Draw(rt, "nft"), price.Draw(rt, "price"), 1))
					if err == nil {
						offerSeq++
					}
					return err
				})
			case 4: // collection offer
				atomic(func(c sdk.Context) error {
					_, err := k.MakeOffer(c, keeperOffer(trader.Draw(rt, "bidder"), coll, "", price.Draw(rt, "price"), rapid.Uint32Range(1, 4).Draw(rt, "qty")))
					if err == nil {
						offerSeq++
					}
					return err
				})
			case 5: // cancel offer
				atomic(func(c sdk.Context) error {
					return k.CancelOffer(c, trader.Draw(rt, "bidder").String(), rapid.Uint64Range(1, offerSeq).Draw(rt, "offer"))
				})
			case 6: // accept item offer
				id := rapid.Uint64Range(1, offerSeq).Draw(rt, "offer")
				seller := trader.Draw(rt, "seller")
				// Half the time the real holder of the offer's NFT accepts, so successful fills are
				// reached in every run and not only with a lucky seed (P19: 10 000+ iterations).
				if o, err := k.GetOffer(ctx, id); err == nil && o.NftId != "" && rapid.Bool().Draw(rt, "holder accepts") {
					seller = holderOf(ctx, o.NftId)
				}
				atomic(func(c sdk.Context) error {
					return k.AcceptOffer(c, seller, id)
				})
			case 7: // accept collection offer
				id := rapid.Uint64Range(1, offerSeq).Draw(rt, "offer")
				nft := nftID.Draw(rt, "nft")
				seller := trader.Draw(rt, "seller")
				if rapid.Bool().Draw(rt, "holder accepts") {
					seller = holderOf(ctx, nft)
				}
				atomic(func(c sdk.Context) error {
					return k.AcceptCollectionOffer(c, seller, id, nft)
				})
			case 8: // time passes, EndBlocker runs
				ctx = ctx.WithBlockTime(ctx.BlockTime().Add(time.Duration(rapid.IntRange(1, 90).Draw(rt, "dt")) * time.Second))
				require.NoError(rt, k.EndBlocker(ctx))
			}
			check(fmt.Sprintf("step %d op %d", i, op))
		}
		// Every NFT still exists exactly once.
		for _, id := range nftIDs {
			require.NotNil(rt, f.NFTKeeper.GetOwner(ctx, coll, id), "nft "+id)
		}
	})
	// The generator must reach every kind of state change, not only failures.
	for op := 0; op <= 7; op++ {
		require.Positivef(t, succeeded[op], "operation %d never succeeded: %v", op, succeeded)
	}
}

func keeperOffer(bidder sdk.AccAddress, coll, nftID string, price sdkmath.Int, qty uint32) keeper.OfferRequest {
	return keeper.OfferRequest{Bidder: bidder, Collection: coll, NftID: nftID, PricePerItem: price, Quantity: qty}
}
