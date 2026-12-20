package types_test

import (
	"strings"
	"testing"

	sdkmath "cosmossdk.io/math"
	sdk "github.com/cosmos/cosmos-sdk/types"
	"github.com/stretchr/testify/require"

	"github.com/slipperyjar/degen-chain/chain/app/params"
	"github.com/slipperyjar/degen-chain/chain/x/token/types"
)

// unsafeRunes are the characters 01 §6 and the security rules call out explicitly.
var unsafeRunes = map[string]rune{
	"NUL":              0x0000,
	"TAB":              0x0009,
	"LF":               0x000A,
	"DEL":              0x007F,
	"C1 NEL":           0x0085,
	"NBSP":             0x00A0,
	"soft hyphen":      0x00AD,
	"Hangul filler":    0x3164,
	"braille blank":    0x2800,
	"ZWSP":             0x200B,
	"ZWNJ":             0x200C,
	"ZWJ":              0x200D,
	"LRM":              0x200E,
	"RLM":              0x200F,
	"line separator":   0x2028,
	"para separator":   0x2029,
	"LRE":              0x202A,
	"RLE":              0x202B,
	"PDF":              0x202C,
	"LRO":              0x202D,
	"RLO":              0x202E,
	"narrow NBSP":      0x202F,
	"word joiner":      0x2060,
	"LRI":              0x2066,
	"RLI":              0x2067,
	"FSI":              0x2068,
	"PDI":              0x2069,
	"ideographic sp":   0x3000,
	"BOM":              0xFEFF,
	"private use":      0xE000,
	"unassigned":       0x0378,
	"tag char":         0xE0041,
	"interlinear anch": 0xFFF9,
}

func TestIsUnsafeRune(t *testing.T) {
	for name, r := range unsafeRunes {
		require.Truef(t, types.IsUnsafeRune(r), "%s U+%04X must be unsafe", name, r)
	}
	for _, r := range []rune{' ', 'a', 'Z', '0', '$', '🐸', 'é', '\u0416', '中', '́' /* combining accent */} {
		require.Falsef(t, types.IsUnsafeRune(r), "U+%04X must be allowed", r)
	}
}

func TestValidateSymbol(t *testing.T) {
	for _, ok := range []string{"A", "PEPE", "DOGE2", "ABCDEFGHIJ", "0"} {
		require.NoError(t, types.ValidateSymbol(ok), ok)
	}
	for _, bad := range []string{"", "pepe", "PEPE!", "ABCDEFGHIJK", "PE PE", "ΡΕΡΕ" /* Greek */, "PEPE\u200b", "$PEPE"} {
		err := types.ValidateSymbol(bad)
		require.ErrorIs(t, err, types.ErrInvalidSymbol, bad)
	}
}

func TestValidateName(t *testing.T) {
	for _, ok := range []string{"Pepe", "Pepe the Frog 🐸", "\u0416\u0430\u0431\u0430", strings.Repeat("a", 32), "a b", "Café"} {
		require.NoError(t, types.ValidateName(ok), ok)
	}
	require.ErrorIs(t, types.ValidateName(""), types.ErrInvalidName)
	require.ErrorIs(t, types.ValidateName(strings.Repeat("a", 33)), types.ErrInvalidName)
	require.NoError(t, types.ValidateName(strings.Repeat("\u0416", 32)), "length counts characters, not bytes")
	require.ErrorIs(t, types.ValidateName(" Pepe"), types.ErrInvalidName)
	require.ErrorIs(t, types.ValidateName("Pepe "), types.ErrInvalidName)
	require.ErrorIs(t, types.ValidateName("Pe\xffpe"), types.ErrInvalidName, "invalid UTF-8")
	for name, r := range unsafeRunes {
		err := types.ValidateName("Pe" + string(r) + "pe")
		require.ErrorIsf(t, err, types.ErrInvalidName, "%s U+%04X", name, r)
	}
}

func TestValidateDecimals(t *testing.T) {
	require.NoError(t, types.ValidateDecimals(0))
	require.NoError(t, types.ValidateDecimals(18))
	require.ErrorIs(t, types.ValidateDecimals(19), types.ErrInvalidDecimals)
}

func TestValidateMetadata(t *testing.T) {
	p := types.DefaultParams()
	valid := types.Metadata{
		Description: "First line\nsecond line 🐸",
		ImageUri:    "ipfs://bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi",
		ImageSha256: strings.Repeat("ab", 32),
		X:           "https://x.com/degen",
		Telegram:    "https://t.me/degen",
		Website:     "https://degen.example/path?q=1",
	}
	require.NoError(t, types.ValidateMetadata(valid, p))
	require.NoError(t, types.ValidateMetadata(types.Metadata{}, p), "all fields are optional")

	cases := map[string]func(m *types.Metadata){
		"description too long":    func(m *types.Metadata) { m.Description = strings.Repeat("a", int(p.MaxDescriptionLen)+1) },
		"description RLO":         func(m *types.Metadata) { m.Description = "abc\u202egpj.exe" },
		"description ZWSP":        func(m *types.Metadata) { m.Description = "a\u200bb" },
		"description CR":          func(m *types.Metadata) { m.Description = "a\rb" },
		"description tab":         func(m *types.Metadata) { m.Description = "a\tb" },
		"image http":              func(m *types.Metadata) { m.ImageUri = "http://img.example/a.png" },
		"image javascript":        func(m *types.Metadata) { m.ImageUri = "javascript:alert(1)" },
		"image data":              func(m *types.Metadata) { m.ImageUri = "data:image/png;base64,AAAA" },
		"image ar not in params":  func(m *types.Metadata) { m.ImageUri = "ar://abc" },
		"image userinfo":          func(m *types.Metadata) { m.ImageUri = "https://user:pw@img.example/a.png" },
		"image too long":          func(m *types.Metadata) { m.ImageUri = "https://img.example/" + strings.Repeat("a", 512) },
		"image space":             func(m *types.Metadata) { m.ImageUri = "https://img.example/a b.png" },
		"image unicode":           func(m *types.Metadata) { m.ImageUri = "https://\u0456mg.example/a.png" },
		"image no host":           func(m *types.Metadata) { m.ImageUri = "https:///a.png" },
		"image relative":          func(m *types.Metadata) { m.ImageUri = "/a.png" },
		"sha256 uppercase":        func(m *types.Metadata) { m.ImageSha256 = strings.Repeat("AB", 32) },
		"sha256 short":            func(m *types.Metadata) { m.ImageSha256 = "abcd" },
		"x wrong host":            func(m *types.Metadata) { m.X = "https://evil.example/degen" },
		"x lookalike":             func(m *types.Metadata) { m.X = "https://x.com.evil.example/degen" },
		"x userinfo trick":        func(m *types.Metadata) { m.X = "https://x.com@evil.example/degen" },
		"x http":                  func(m *types.Metadata) { m.X = "http://x.com/degen" },
		"telegram wrong host":     func(m *types.Metadata) { m.Telegram = "https://telegram.example/degen" },
		"website javascript":      func(m *types.Metadata) { m.Website = "javascript:alert(1)" },
		"website http":            func(m *types.Metadata) { m.Website = "http://degen.example" },
		"website too long":        func(m *types.Metadata) { m.Website = "https://degen.example/" + strings.Repeat("a", 256) },
		"website control":         func(m *types.Metadata) { m.Website = "https://degen.example/\x01" },
		"website opaque":          func(m *types.Metadata) { m.Website = "https:degen.example" },
		"website bidi in path":    func(m *types.Metadata) { m.Website = "https://degen.example/\u202e" },
		"telegram userinfo empty": func(m *types.Metadata) { m.Telegram = "https://@t.me/degen" },
	}
	for name, mutate := range cases {
		m := valid
		mutate(&m)
		require.ErrorIs(t, types.ValidateMetadata(m, p), types.ErrInvalidMetadata, name)
	}

	// Allowed hosts are case-insensitive, and every listed X host is accepted.
	for _, x := range []string{"https://X.com/a", "https://twitter.com/a", "https://mobile.twitter.com/a", "https://www.x.com/a"} {
		m := valid
		m.X = x
		require.NoError(t, types.ValidateMetadata(m, p), x)
	}
	// ar:// becomes valid once governance allows it.
	p.AllowedImageSchemes = []string{"https", "ipfs", "ar"}
	m := valid
	m.ImageUri = "ar://bNbA3TEQVL60xlgCcqdz4ZPHFZ711cZ3hmkpGttDt_U"
	require.NoError(t, types.ValidateMetadata(m, p))
}

func TestValidateSupply(t *testing.T) {
	require.NoError(t, types.ValidateSupply(sdkmath.ZeroInt()))
	require.NoError(t, types.ValidateSupply(types.MaxSupply))
	require.ErrorIs(t, types.ValidateSupply(types.MaxSupply.AddRaw(1)), types.ErrSupplyCap)
	require.ErrorIs(t, types.ValidateSupply(sdkmath.NewInt(-1)), types.ErrInvalidAmount)
	require.ErrorIs(t, types.ValidateSupply(sdkmath.Int{}), types.ErrInvalidAmount)
	require.ErrorIs(t, types.ValidatePositive(sdkmath.ZeroInt()), types.ErrInvalidAmount)
	require.NoError(t, types.ValidatePositive(sdkmath.OneInt()))
	require.Equal(t, 128, types.MaxSupply.BigInt().BitLen())
}

func TestParams(t *testing.T) {
	p := types.DefaultParams()
	require.NoError(t, p.Validate())
	require.Equal(t, params.BaseDenom, p.CreationFee.Denom)
	require.Equal(t, sdkmath.NewIntWithDecimal(10, int(params.DenomExponent)), p.CreationFee.Amount)

	zeroFee := p
	zeroFee.CreationFee = sdk.NewCoin(params.BaseDenom, sdkmath.ZeroInt())
	require.NoError(t, zeroFee.Validate(), "a zero fee is allowed")

	bad := map[string]func(p *types.Params){
		"negative fee":      func(p *types.Params) { p.CreationFee = sdk.Coin{Denom: params.BaseDenom, Amount: sdkmath.NewInt(-1)} },
		"bad fee denom":     func(p *types.Params) { p.CreationFee = sdk.Coin{Denom: "!", Amount: sdkmath.OneInt()} },
		"zero desc":         func(p *types.Params) { p.MaxDescriptionLen = 0 },
		"huge desc":         func(p *types.Params) { p.MaxDescriptionLen = types.MaxDescriptionLenLimit + 1 },
		"no schemes":        func(p *types.Params) { p.AllowedImageSchemes = nil },
		"http scheme":       func(p *types.Params) { p.AllowedImageSchemes = []string{"https", "http"} },
		"javascript scheme": func(p *types.Params) { p.AllowedImageSchemes = []string{"javascript"} },
		"duplicate scheme":  func(p *types.Params) { p.AllowedImageSchemes = []string{"https", "https"} },
	}
	for name, mutate := range bad {
		q := types.DefaultParams()
		mutate(&q)
		require.ErrorIs(t, q.Validate(), types.ErrInvalidParams, name)
	}
}

func testToken(t *testing.T) types.Token {
	t.Helper()
	var salt [32]byte
	creator := sdk.AccAddress(make([]byte, 20))
	ta := types.DeriveTA(creator, salt)
	return types.Token{
		Ta:            types.TAString(ta),
		Denom:         types.DenomFromTA(ta),
		Creator:       creator.String(),
		Symbol:        "PEPE",
		Name:          "Pepe",
		Decimals:      6,
		Origin:        types.ORIGIN_STANDARD,
		MetadataAdmin: creator.String(),
		TotalSupply:   sdkmath.NewInt(1_000_000),
	}
}

func TestGenesisValidate(t *testing.T) {
	require.NoError(t, types.DefaultGenesis().Validate())

	tok := testToken(t)
	gs := types.GenesisState{Params: types.DefaultParams(), Tokens: []types.Token{tok}}
	require.NoError(t, gs.Validate())

	dup := gs
	dup.Tokens = []types.Token{tok, tok}
	require.ErrorIs(t, dup.Validate(), types.ErrTaExists)

	ibc := tok
	ibc.Origin = types.ORIGIN_IBC
	ibc.Denom = "ibc/27394FB092D2ECCD56123C74F36E4C1F926001CEADA9CA97EA622B25F41E5EB2"
	require.NoError(t, (&types.GenesisState{Params: types.DefaultParams(), Tokens: []types.Token{ibc}}).Validate())

	sameDenom := testToken(t)
	sameDenom.Ta = types.TAString(types.DeriveTA(sdk.AccAddress(make([]byte, 20)), [32]byte{1}))
	sameDenom.Origin = types.ORIGIN_IBC
	sameDenom.Denom = ibc.Denom
	require.ErrorIs(t, (&types.GenesisState{Params: types.DefaultParams(), Tokens: []types.Token{ibc, sameDenom}}).Validate(), types.ErrDenomExists)

	bad := map[string]func(t *types.Token){
		"denom mismatch":    func(t *types.Token) { t.Denom = "t/other" },
		"unspecified":       func(t *types.Token) { t.Origin = types.ORIGIN_UNSPECIFIED },
		"native origin":     func(t *types.Token) { t.Origin = types.ORIGIN_NATIVE },
		"ibc bad denom":     func(t *types.Token) { t.Origin = types.ORIGIN_IBC; t.Denom = "uatom" },
		"bad creator":       func(t *types.Token) { t.Creator = "cosmos1xyz" },
		"bad mint admin":    func(t *types.Token) { t.MintAdmin = "nope" },
		"bad symbol":        func(t *types.Token) { t.Symbol = "pepe" },
		"bad name":          func(t *types.Token) { t.Name = "\u202eepep" },
		"bad decimals":      func(t *types.Token) { t.Decimals = 19 },
		"bad metadata":      func(t *types.Token) { t.Metadata.Website = "javascript:alert(1)" },
		"supply over cap":   func(t *types.Token) { t.TotalSupply = types.MaxSupply.AddRaw(1) },
		"negative supply":   func(t *types.Token) { t.TotalSupply = sdkmath.NewInt(-1) },
		"short ta":          func(t *types.Token) { t.Ta = sdk.AccAddress(make([]byte, 20)).String() },
		"wrong ta prefix":   func(t *types.Token) { t.Ta = "cosmos1" + t.Ta[len(params.Bech32Prefix)+1:] },
		"denom wrong case":  func(t *types.Token) { t.Denom = strings.ToUpper(t.Denom) },
		"ibc empty hash":    func(t *types.Token) { t.Origin = types.ORIGIN_IBC; t.Denom = "ibc/" },
		"ibc invalid chars": func(t *types.Token) { t.Origin = types.ORIGIN_IBC; t.Denom = "ibc/ab cd" },
	}
	for name, mutate := range bad {
		tk := testToken(t)
		mutate(&tk)
		err := (&types.GenesisState{Params: types.DefaultParams(), Tokens: []types.Token{tk}}).Validate()
		require.Error(t, err, name)
	}

	badParams := gs
	badParams.Params.MaxDescriptionLen = 0
	require.ErrorIs(t, badParams.Validate(), types.ErrInvalidParams)
}

func TestBankMetadata(t *testing.T) {
	tok := testToken(t)
	tok.Metadata = types.Metadata{
		Description: "A frog",
		ImageUri:    "https://img.example/pepe.png",
		ImageSha256: strings.Repeat("0f", 32),
	}
	md := tok.BankMetadata()
	require.NoError(t, md.Validate())
	require.Equal(t, tok.Denom, md.Base)
	require.Equal(t, tok.Denom+"/PEPE", md.Display)
	require.Equal(t, "PEPE", md.Symbol)
	require.Equal(t, "Pepe", md.Name)
	require.Equal(t, "A frog", md.Description)
	require.Equal(t, tok.Metadata.ImageUri, md.URI)
	require.Equal(t, tok.Metadata.ImageSha256, md.URIHash)
	require.Len(t, md.DenomUnits, 2)
	require.Equal(t, uint32(0), md.DenomUnits[0].Exponent)
	require.Equal(t, uint32(6), md.DenomUnits[1].Exponent)

	// A 0-decimals token still has a valid bank metadata (display unit = base unit).
	tok.Decimals = 0
	require.NoError(t, tok.BankMetadata().Validate())
}
