package types_test

import (
	"bytes"
	"strings"
	"testing"
	"time"

	sdkmath "cosmossdk.io/math"
	sdk "github.com/cosmos/cosmos-sdk/types"
	"github.com/stretchr/testify/require"

	"github.com/slipperyjar/degen-chain/chain/app/params"
	"github.com/slipperyjar/degen-chain/chain/x/names/types"
	nftlaunchtypes "github.com/slipperyjar/degen-chain/chain/x/nftlaunch/types"
	tokentypes "github.com/slipperyjar/degen-chain/chain/x/token/types"
)

func TestValidateName(t *testing.T) {
	for _, n := range []string{"abc", "anon", "a-b", "trench-rat-42", "000", strings.Repeat("z", 20), "ab-c", "abc--d"} {
		require.NoErrorf(t, types.ValidateName(n), "name %q", n)
	}
	for _, n := range []string{
		"", "ab", strings.Repeat("z", 21), "-abc", "abc-", "ABC", "an.on", "anon.degen", "an_on",
		"xn--abc", "ab--c", "\u0430non", // Cyrillic a (U+0430)
		"an on", "anon\u200b",
	} {
		require.ErrorIsf(t, types.ValidateName(n), types.ErrInvalidName, "name %q", n)
	}
}

func TestTLD(t *testing.T) {
	require.Equal(t, "."+params.CodeName, types.TLD)
	require.Equal(t, "anon", types.TrimTLD("anon.degen"))
	require.Equal(t, "anon", types.TrimTLD("ANON.DEGEN"))
	require.Equal(t, "anon", types.TrimTLD("anon"))
}

func TestPricing(t *testing.T) {
	p := types.DefaultParams()
	require.NoError(t, p.Validate())
	require.Equal(t, tokentypes.DisplayToBase(5_000), p.PricePerYear("abc"))
	require.Equal(t, tokentypes.DisplayToBase(1_000), p.PricePerYear("abcd"))
	require.Equal(t, tokentypes.DisplayToBase(100), p.PricePerYear("abcde"))
	require.Equal(t, tokentypes.DisplayToBase(100), p.PricePerYear(strings.Repeat("a", 20)))

	require.NoError(t, types.ValidateYears(1, p))
	require.NoError(t, types.ValidateYears(5, p))
	require.ErrorIs(t, types.ValidateYears(0, p), types.ErrInvalidYears)
	require.ErrorIs(t, types.ValidateYears(6, p), types.ErrInvalidYears)

	for name, mut := range map[string]func(*types.Params){
		"negative price": func(p *types.Params) { p.PriceLen3 = sdkmath.NewInt(-1) },
		"nil price":      func(p *types.Params) { p.PriceLen4 = sdkmath.Int{} },
		"zero years":     func(p *types.Params) { p.MaxYears = 0 },
		"many years":     func(p *types.Params) { p.MaxYears = types.MaxYearsLimit + 1 },
		"long grace":     func(p *types.Params) { p.GracePeriod = types.MaxGracePeriod + time.Second },
		"negative grace": func(p *types.Params) { p.GracePeriod = -time.Second },
	} {
		q := types.DefaultParams()
		mut(&q)
		require.ErrorIsf(t, q.Validate(), types.ErrInvalidParams, name)
	}
}

func TestStatus(t *testing.T) {
	exp := time.Date(2027, 1, 1, 0, 0, 0, 0, time.UTC)
	r := types.NameRecord{ExpiresAt: exp}
	grace := 30 * 24 * time.Hour
	require.Equal(t, types.NAME_STATUS_ACTIVE, r.Status(exp.Add(-time.Nanosecond), grace))
	require.Equal(t, types.NAME_STATUS_GRACE, r.Status(exp, grace))
	require.Equal(t, types.NAME_STATUS_GRACE, r.Status(exp.Add(grace-time.Nanosecond), grace))
	require.Equal(t, types.NAME_STATUS_AVAILABLE, r.Status(exp.Add(grace), grace))
	require.Equal(t, types.NAME_STATUS_AVAILABLE, r.Status(exp, 0))
}

func collection() string {
	var salt [nftlaunchtypes.SaltLength]byte
	return nftlaunchtypes.CollectionAddressString(nftlaunchtypes.DeriveCollectionAddress(bytes.Repeat([]byte{2}, 20), salt))
}

func TestRecords(t *testing.T) {
	ok := types.Records{
		Avatar:   "nft:" + collection() + "/7",
		X:        "https://x.com/anon",
		Telegram: "https://t.me/anon",
		Website:  "https://anon.example",
		Text:     "gm\nwagmi",
	}
	require.NoError(t, ok.Validate())
	require.NoError(t, types.Records{}.Validate())

	cls, id, err := types.ParseAvatar(ok.Avatar)
	require.NoError(t, err)
	require.Equal(t, collection(), cls)
	require.Equal(t, "7", id)

	bad := map[string]func(*types.Records){
		"avatar url":      func(r *types.Records) { r.Avatar = "https://img.example/a.png" },
		"avatar no id":    func(r *types.Records) { r.Avatar = "nft:" + collection() },
		"avatar bad id":   func(r *types.Records) { r.Avatar = "nft:" + collection() + "/01" },
		"avatar account":  func(r *types.Records) { r.Avatar = "nft:" + sdk.AccAddress(make([]byte, 20)).String() + "/1" },
		"x other host":    func(r *types.Records) { r.X = "https://evil.example/anon" },
		"telegram http":   func(r *types.Records) { r.Telegram = "http://t.me/anon" },
		"website js":      func(r *types.Records) { r.Website = "javascript:alert(1)" },
		"text bidi":       func(r *types.Records) { r.Text = "hi\u202e" },
		"text zero width": func(r *types.Records) { r.Text = "hi\u200b" },
		"text control":    func(r *types.Records) { r.Text = "hi\x00" },
		"text 257 runes":  func(r *types.Records) { r.Text = strings.Repeat("\u0436", 257) },
	}
	for name, mut := range bad {
		r := ok
		mut(&r)
		require.ErrorIsf(t, r.Validate(), types.ErrInvalidRecords, name)
	}
	r := ok
	r.Text = strings.Repeat("\u0436", 256)
	require.NoError(t, r.Validate())
}

func TestGenesis(t *testing.T) {
	owner := sdk.AccAddress(bytes.Repeat([]byte{3}, 20)).String()
	other := sdk.AccAddress(bytes.Repeat([]byte{4}, 20)).String()
	exp := time.Date(2027, 1, 1, 0, 0, 0, 0, time.UTC)
	require.NoError(t, types.DefaultGenesis().Validate())
	gs := types.GenesisState{Params: types.DefaultParams(), Names: []types.NameRecord{
		{Name: "anon", Owner: owner, ExpiresAt: exp, PrimaryFor: owner},
		{Name: "rat", Owner: owner, ExpiresAt: exp},
	}}
	require.NoError(t, gs.Validate())

	dup := gs
	dup.Names = append([]types.NameRecord{}, gs.Names...)
	dup.Names[1].Name = "anon"
	require.ErrorIs(t, dup.Validate(), types.ErrNameTaken)

	twoPrimary := gs
	twoPrimary.Names = append([]types.NameRecord{}, gs.Names...)
	twoPrimary.Names[1].PrimaryFor = owner
	require.ErrorIs(t, twoPrimary.Validate(), types.ErrInvalidRecords)

	foreign := gs
	foreign.Names = append([]types.NameRecord{}, gs.Names...)
	foreign.Names[0].PrimaryFor = other
	require.ErrorIs(t, foreign.Validate(), types.ErrInvalidRecords)
}
