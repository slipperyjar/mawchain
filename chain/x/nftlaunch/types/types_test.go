package types_test

import (
	"bytes"
	"crypto/sha256"
	"strings"
	"testing"
	"time"

	sdkmath "cosmossdk.io/math"
	sdk "github.com/cosmos/cosmos-sdk/types"
	"github.com/stretchr/testify/require"
	"pgregory.net/rapid"

	"github.com/slipperyjar/degen-chain/chain/app/params"
	"github.com/slipperyjar/degen-chain/chain/x/nftlaunch/types"
	tokentypes "github.com/slipperyjar/degen-chain/chain/x/token/types"
)

func TestMulBps(t *testing.T) {
	cases := []struct {
		amount      int64
		bps         uint32
		ceil, floor int64
	}{
		{0, 250, 0, 0},
		{1, 250, 1, 0},
		{39, 250, 1, 0},
		{40, 250, 1, 1},
		{41, 250, 2, 1},
		{10_000, 250, 250, 250},
		{10_001, 1, 2, 1},
		{999, 10_000, 999, 999},
		{1_000_000, 0, 0, 0},
	}
	for _, c := range cases {
		require.Equalf(t, c.ceil, types.MulBpsCeil(sdkmath.NewInt(c.amount), c.bps).Int64(), "ceil(%d×%d)", c.amount, c.bps)
		require.Equalf(t, c.floor, types.MulBpsFloor(sdkmath.NewInt(c.amount), c.bps).Int64(), "floor(%d×%d)", c.amount, c.bps)
	}
}

func TestMulBpsProperties(t *testing.T) {
	rapid.Check(t, func(t *rapid.T) {
		amount := sdkmath.NewIntFromUint64(rapid.Uint64().Draw(t, "amount"))
		bps := rapid.Uint32Range(0, types.BpsDenominator).Draw(t, "bps")
		c, f := types.MulBpsCeil(amount, bps), types.MulBpsFloor(amount, bps)
		exact := amount.MulRaw(int64(bps))
		// floor×10000 <= amount×bps <= ceil×10000, and they differ by at most one unit.
		require.True(t, f.MulRaw(types.BpsDenominator).LTE(exact))
		require.True(t, c.MulRaw(types.BpsDenominator).GTE(exact))
		require.True(t, c.Sub(f).LTE(sdkmath.OneInt()))
		require.True(t, c.LTE(amount))
	})
}

func TestCollectionAddress(t *testing.T) {
	require.Equal(t, "degen:coll:v1", types.CollectionDomain)
	creator := bytes.Repeat([]byte{0x11}, 20)
	var salt [types.SaltLength]byte
	salt[31] = 7
	got := types.DeriveCollectionAddress(creator, salt)
	want := sha256.Sum256(append(append([]byte("degen:coll:v1"), creator...), salt[:]...))
	require.Equal(t, want[:], got)

	s := types.CollectionAddressString(got)
	require.True(t, strings.HasPrefix(s, params.Bech32Prefix+"1"))
	back, err := types.ParseCollectionAddress(s)
	require.NoError(t, err)
	require.Equal(t, got, back)

	// Different salt or creator → different address; an account address (20 bytes) is rejected.
	salt[31] = 8
	require.NotEqual(t, got, types.DeriveCollectionAddress(creator, salt))
	_, err = types.ParseCollectionAddress(sdk.AccAddress(creator).String())
	require.ErrorIs(t, err, types.ErrInvalidCollection)
	_, err = types.ParseCollectionAddress(sdk.MustBech32ifyAddressBytes("cosmos", got))
	require.ErrorIs(t, err, types.ErrInvalidCollection)
	_, err = types.ParseCollectionAddress("maw1notbech32")
	require.ErrorIs(t, err, types.ErrInvalidCollection)

	_, err = types.SaltFromBytes(make([]byte, 31))
	require.ErrorIs(t, err, types.ErrInvalidSalt)
}

func TestValidateLabels(t *testing.T) {
	require.NoError(t, types.ValidateSymbol("DGNPUNK"))
	for _, s := range []string{"", "lower", "TOOLONGSYMBOL", "A-B", "Ä"} {
		require.ErrorIsf(t, types.ValidateSymbol(s), types.ErrInvalidCollection, "symbol %q", s)
	}
	require.NoError(t, types.ValidateCollectionName("Trench Rats"))
	for _, s := range []string{"", " lead", "trail ", "bi\u202edi", "zero\u200bwidth", "new\nline", strings.Repeat("a", 65)} {
		require.ErrorIsf(t, types.ValidateCollectionName(s), types.ErrInvalidCollection, "name %q", s)
	}
	require.NoError(t, types.ValidateDescription(""))
	require.NoError(t, types.ValidateDescription("line one\nline two"))
	require.Error(t, types.ValidateDescription(strings.Repeat("a", 1001)))
	require.Error(t, types.ValidateDescription("ctrl\x07"))
}

func TestValidateURIs(t *testing.T) {
	require.NoError(t, types.ValidateURI("image_uri", ""))
	require.NoError(t, types.ValidateURI("image_uri", "https://img.example/a.png"))
	require.NoError(t, types.ValidateURI("image_uri", "ipfs://bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi"))
	for _, u := range []string{"http://img.example/a.png", "javascript:alert(1)", "data:text/html,x", "https://" + strings.Repeat("a", 510)} {
		require.Errorf(t, types.ValidateURI("image_uri", u), "uri %q", u)
	}
	require.NoError(t, types.ValidateBaseURI("ipfs://bafy/"))
	require.Error(t, types.ValidateBaseURI("ipfs://bafy"))
	require.Error(t, types.ValidateBaseURI(""))
}

func phase(name string, start time.Time, end *time.Time, price int64) types.Phase {
	return types.Phase{Name: name, StartTime: start, EndTime: end, Price: sdkmath.NewInt(price)}
}

func ptr(t time.Time) *time.Time { return &t }

func TestValidatePhases(t *testing.T) {
	t0 := time.Date(2026, 3, 1, 12, 0, 0, 0, time.UTC)
	t1, t2 := t0.Add(time.Hour), t0.Add(2*time.Hour)
	root := make([]byte, 32)

	ok := []types.Phase{phase("Allowlist", t0, ptr(t1), 100), phase("Public", t1, nil, 200)}
	ok[0].MerkleRoot = root
	require.NoError(t, types.ValidatePhases(ok))
	require.NoError(t, types.ValidatePhases(nil))

	bad := map[string][]types.Phase{
		"open-ended not last": {phase("A", t0, nil, 1), phase("B", t1, nil, 1)},
		"overlap":             {phase("A", t0, ptr(t2), 1), phase("B", t1, nil, 1)},
		"end before start":    {phase("A", t1, ptr(t0), 1)},
		"end equals start":    {phase("A", t1, ptr(t1), 1)},
		"no start":            {phase("A", time.Unix(0, 0).UTC(), nil, 1)},
		"negative price":      {phase("A", t0, nil, -1)},
		"price above cap":     {{Name: "A", StartTime: t0, Price: tokentypes.MaxSupply.AddRaw(1)}},
		"empty name":          {phase("", t0, nil, 1)},
		"short root":          {{Name: "A", StartTime: t0, Price: sdkmath.OneInt(), MerkleRoot: make([]byte, 31)}},
	}
	for name, phases := range bad {
		require.ErrorIsf(t, types.ValidatePhases(phases), types.ErrInvalidPhases, name)
	}
	many := make([]types.Phase, types.MaxPhases+1)
	for i := range many {
		s := t0.Add(time.Duration(i) * time.Hour)
		many[i] = phase("P", s, ptr(s.Add(time.Hour)), 1)
	}
	require.ErrorIs(t, types.ValidatePhases(many), types.ErrInvalidPhases)
	require.NoError(t, types.ValidatePhases(many[:types.MaxPhases]))
}

func TestActivePhase(t *testing.T) {
	t0 := time.Date(2026, 3, 1, 12, 0, 0, 0, time.UTC)
	t1 := t0.Add(time.Hour)
	phases := []types.Phase{phase("A", t0, ptr(t1), 1), phase("B", t1.Add(time.Minute), nil, 1)}
	require.Equal(t, -1, types.ActivePhase(phases, t0.Add(-time.Second)))
	require.Equal(t, 0, types.ActivePhase(phases, t0))
	require.Equal(t, 0, types.ActivePhase(phases, t1.Add(-time.Nanosecond)))
	require.Equal(t, -1, types.ActivePhase(phases, t1)) // end is exclusive; gap until B
	require.Equal(t, 1, types.ActivePhase(phases, t1.Add(time.Minute)))
	require.Equal(t, 1, types.ActivePhase(phases, t1.Add(1000*time.Hour)))
}

func validCollection() types.Collection {
	creator := sdk.AccAddress(bytes.Repeat([]byte{1}, 20))
	var salt [types.SaltLength]byte
	return types.Collection{
		Address:          types.CollectionAddressString(types.DeriveCollectionAddress(creator, salt)),
		Creator:          creator.String(),
		Symbol:           "RATS",
		Name:             "Trench Rats",
		PlaceholderUri:   "ipfs://bafy/hidden.json",
		MaxSupply:        100,
		RoyaltyBps:       500,
		RoyaltyRecipient: creator.String(),
		Transferable:     true,
		Phases:           []types.Phase{phase("Public", time.Unix(1_800_000_000, 0).UTC(), nil, 10)},
		PhaseMinted:      []uint32{0},
		Proceeds:         sdkmath.ZeroInt(),
	}
}

func TestCollectionValidate(t *testing.T) {
	require.NoError(t, validCollection().Validate())
	bad := map[string]func(*types.Collection){
		"no uris":          func(c *types.Collection) { c.PlaceholderUri = "" },
		"base without /":   func(c *types.Collection) { c.BaseUri = "ipfs://bafy" },
		"zero supply":      func(c *types.Collection) { c.MaxSupply = 0 },
		"huge supply":      func(c *types.Collection) { c.MaxSupply = types.MaxSupplyLimit + 1 },
		"minted > supply":  func(c *types.Collection) { c.Minted = 101 },
		"royalty > 10%":    func(c *types.Collection) { c.RoyaltyBps = 1001 },
		"phase_minted len": func(c *types.Collection) { c.PhaseMinted = nil },
		"phase sum":        func(c *types.Collection) { c.PhaseMinted = []uint32{1} },
		"nil proceeds":     func(c *types.Collection) { c.Proceeds = sdkmath.Int{} },
		"bad address":      func(c *types.Collection) { c.Address = c.Creator },
		"bad recipient":    func(c *types.Collection) { c.RoyaltyRecipient = "x" },
	}
	for name, mut := range bad {
		c := validCollection()
		mut(&c)
		require.Errorf(t, c.Validate(), name)
	}
}

func TestTokenURIAndNftID(t *testing.T) {
	c := validCollection()
	require.False(t, c.Revealed())
	require.Equal(t, "ipfs://bafy/hidden.json", c.TokenURI("7"))
	c.BaseUri = "ipfs://bafyreveal/"
	require.True(t, c.Revealed())
	require.Equal(t, "ipfs://bafyreveal/7.json", c.TokenURI("7"))

	for id, want := range map[string]uint32{"1": 1, "42": 42, "100000": 100000} {
		got, err := types.ParseNftID(id)
		require.NoError(t, err)
		require.Equal(t, want, got)
	}
	for _, id := range []string{"", "0", "01", "-1", "1a", "1000000", " 1"} {
		_, err := types.ParseNftID(id)
		require.ErrorIsf(t, err, types.ErrNftNotFound, "id %q", id)
	}
}

func TestParamsAndGenesis(t *testing.T) {
	p := types.DefaultParams()
	require.Equal(t, uint32(250), p.MintFeeBps)
	require.NoError(t, p.Validate())
	p.MintFeeBps = types.MaxMintFeeBps + 1
	require.ErrorIs(t, p.Validate(), types.ErrInvalidParams)
	require.NoError(t, types.DefaultGenesis().Validate())

	gs := types.DefaultGenesis()
	c := validCollection()
	gs.Collections = []types.Collection{c, c}
	require.Error(t, gs.Validate(), "duplicate collection")
}
