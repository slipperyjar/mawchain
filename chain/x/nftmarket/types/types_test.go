package types_test

import (
	"bytes"
	"math/big"
	"testing"
	"time"

	sdkmath "cosmossdk.io/math"
	sdk "github.com/cosmos/cosmos-sdk/types"
	"github.com/stretchr/testify/require"
	"pgregory.net/rapid"

	"github.com/slipperyjar/degen-chain/chain/x/nftmarket/types"
)

func TestSettleSaleExamples(t *testing.T) {
	cases := []struct {
		price                int64
		royaltyBps, feeBps   uint32
		royalty, fee, seller int64
	}{
		{1_000_000, 500, 200, 50_000, 20_000, 930_000},
		{1, 500, 200, 0, 1, 0},       // fee rounds up, royalty down
		{99, 1000, 200, 9, 2, 88},    // 9.9 → 9, 1.98 → 2
		{12_345, 0, 0, 0, 0, 12_345}, // no royalty, no fee
		{10_000, 1000, 1000, 1000, 1000, 8000},
	}
	for _, c := range cases {
		s := types.SettleSale(sdkmath.NewInt(c.price), c.royaltyBps, c.feeBps)
		require.Equalf(t, []int64{c.royalty, c.fee, c.seller}, []int64{s.Royalty.Int64(), s.Fee.Int64(), s.Seller.Int64()},
			"price %d royalty %d fee %d", c.price, c.royaltyBps, c.feeBps)
	}
}

// TestSettleSaleProperty: the three shares always add up to the price to the unit, none is
// negative, the fee is never rounded below the exact share and the royalty never above it.
func TestSettleSaleProperty(t *testing.T) {
	maxPrice := maxPriceInt()
	rapid.Check(t, func(t *rapid.T) {
		hi := rapid.Uint64().Draw(t, "hi")
		lo := rapid.Uint64().Draw(t, "lo")
		price := sdkmath.NewIntFromUint64(hi).MulRaw(1 << 32).MulRaw(1 << 32).Add(sdkmath.NewIntFromUint64(lo))
		if price.IsZero() {
			price = sdkmath.OneInt()
		}
		require.True(t, price.LTE(maxPrice))
		royaltyBps := rapid.Uint32Range(0, 1000).Draw(t, "royalty")
		feeBps := rapid.Uint32Range(0, 1000).Draw(t, "fee")
		s := types.SettleSale(price, royaltyBps, feeBps)
		require.True(t, s.Royalty.Add(s.Fee).Add(s.Seller).Equal(price))
		require.False(t, s.Royalty.IsNegative() || s.Fee.IsNegative() || s.Seller.IsNegative())
		require.True(t, s.Fee.MulRaw(10_000).GTE(price.MulRaw(int64(feeBps))))
		require.True(t, s.Royalty.MulRaw(10_000).LTE(price.MulRaw(int64(royaltyBps))))
	})
}

// maxPriceInt is 2^128 − 1, the largest listing price (16-byte price keys).
func maxPriceInt() sdkmath.Int {
	return sdkmath.NewIntFromBigInt(new(big.Int).Lsh(big.NewInt(1), 128)).SubRaw(1)
}

func TestPriceKeyOrder(t *testing.T) {
	rapid.Check(t, func(t *rapid.T) {
		a := sdkmath.NewIntFromUint64(rapid.Uint64().Draw(t, "a")).MulRaw(rapid.Int64Range(1, 1<<40).Draw(t, "ma"))
		b := sdkmath.NewIntFromUint64(rapid.Uint64().Draw(t, "b")).MulRaw(rapid.Int64Range(1, 1<<40).Draw(t, "mb"))
		ka, kb := types.PriceKey(a), types.PriceKey(b)
		require.Len(t, ka, types.PriceKeyLength)
		require.Equal(t, a.BigInt().Cmp(b.BigInt()), bytes.Compare(ka, kb))
	})
}

func TestValidatePrice(t *testing.T) {
	require.NoError(t, types.ValidatePrice(sdkmath.OneInt()))
	top := maxPriceInt()
	require.NoError(t, types.ValidatePrice(top))
	require.ErrorIs(t, types.ValidatePrice(top.AddRaw(1)), types.ErrInvalidPrice)
	require.ErrorIs(t, types.ValidatePrice(sdkmath.ZeroInt()), types.ErrInvalidPrice)
	require.ErrorIs(t, types.ValidatePrice(sdkmath.NewInt(-5)), types.ErrInvalidPrice)
	require.ErrorIs(t, types.ValidatePrice(sdkmath.Int{}), types.ErrInvalidPrice)
}

func TestExpiry(t *testing.T) {
	now := time.Date(2026, 5, 1, 0, 0, 0, 0, time.UTC)
	past, future := now.Add(-time.Second), now.Add(time.Second)
	require.NoError(t, types.ValidateExpiry(nil, now))
	require.NoError(t, types.ValidateExpiry(&future, now))
	require.ErrorIs(t, types.ValidateExpiry(&now, now), types.ErrInvalidExpiry)
	require.ErrorIs(t, types.ValidateExpiry(&past, now), types.ErrInvalidExpiry)
	yearOut, tooFar := now.Add(types.MaxExpiryDuration), now.Add(types.MaxExpiryDuration+time.Second)
	require.NoError(t, types.ValidateExpiry(&yearOut, now))
	require.ErrorIs(t, types.ValidateExpiry(&tooFar, now), types.ErrInvalidExpiry)
	require.Less(t, types.ExpiryKey(past), types.ExpiryKey(now))
	require.False(t, types.Expired(nil, now))
	require.False(t, types.Expired(&future, now))
	require.True(t, types.Expired(&now, now))
	require.True(t, types.Expired(&past, now))
}

func TestParams(t *testing.T) {
	p := types.DefaultParams()
	require.Equal(t, uint32(200), p.MarketFeeBps)
	require.NoError(t, p.Validate())
	for name, mut := range map[string]func(*types.Params){
		"fee":           func(p *types.Params) { p.MarketFeeBps = 1001 },
		"cleanup zero":  func(p *types.Params) { p.CleanupPerBlock = 0 },
		"cleanup large": func(p *types.Params) { p.CleanupPerBlock = 1001 },
	} {
		q := types.DefaultParams()
		mut(&q)
		require.ErrorIsf(t, q.Validate(), types.ErrInvalidParams, name)
	}
}

func TestGenesisValidate(t *testing.T) {
	seller := sdk.AccAddress(bytes.Repeat([]byte{1}, 20)).String()
	gs := types.DefaultGenesis()
	require.NoError(t, gs.Validate())

	l := types.Listing{Id: 1, Collection: "c", NftId: "1", Seller: seller, Price: sdkmath.NewInt(10)}
	o := types.Offer{Id: 1, Kind: types.OFFER_KIND_COLLECTION, Collection: "c", Bidder: seller,
		PricePerItem: sdkmath.NewInt(5), Quantity: 3, Remaining: 2}
	gs = &types.GenesisState{Params: types.DefaultParams(), Listings: []types.Listing{l}, Offers: []types.Offer{o},
		NextListingId: 2, NextOfferId: 2}
	require.NoError(t, gs.Validate())
	require.Equal(t, int64(10), o.Escrow().Int64())

	bad := map[string]func(*types.GenesisState){
		"next id too low": func(g *types.GenesisState) { g.NextListingId = 1 },
		"duplicate nft": func(g *types.GenesisState) {
			l2 := l
			l2.Id = 2
			g.NextListingId = 3
			g.Listings = append(g.Listings, l2)
		},
		"remaining>quantity":  func(g *types.GenesisState) { g.Offers[0].Remaining = 4 },
		"item offer no nft":   func(g *types.GenesisState) { g.Offers[0].Kind = types.OFFER_KIND_ITEM },
		"collection with nft": func(g *types.GenesisState) { g.Offers[0].NftId = "1" },
		"zero price":          func(g *types.GenesisState) { g.Listings[0].Price = sdkmath.ZeroInt() },
		"bad seller":          func(g *types.GenesisState) { g.Listings[0].Seller = "x" },
		"zero next id":        func(g *types.GenesisState) { g.NextOfferId = 0 },
	}
	for name, mut := range bad {
		g := &types.GenesisState{Params: types.DefaultParams(), Listings: []types.Listing{l}, Offers: []types.Offer{o},
			NextListingId: 2, NextOfferId: 2}
		mut(g)
		require.Errorf(t, g.Validate(), name)
	}
}
