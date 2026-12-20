package types_test

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"flag"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"

	authtypes "github.com/cosmos/cosmos-sdk/x/auth/types"
	"github.com/stretchr/testify/require"

	"github.com/slipperyjar/degen-chain/chain/app/params"
	"github.com/slipperyjar/degen-chain/chain/x/token/types"
)

// updateVectors regenerates packages/config/vectors/ta.json (02 §9). Without the flag the test
// compares against the committed file: `make -C chain vectors` passes it.
var updateVectors = flag.Bool("update-vectors", false, "rewrite packages/config/vectors/ta.json")

var taVectorPath = filepath.Join("..", "..", "..", "..", "packages", "config", "vectors", "ta.json")

// TAVector is one case of ta.json: {creator, saltHex, ta} (02 §9).
type TAVector struct {
	Creator string `json:"creator"`
	SaltHex string `json:"saltHex"`
	TA      string `json:"ta"`
}

func filled(b byte, n int) []byte { return bytes.Repeat([]byte{b}, n) }

func seq(start byte, n int) []byte {
	out := make([]byte, n)
	for i := range out {
		out[i] = start + byte(i)
	}
	return out
}

func h(s string) []byte { sum := sha256.Sum256([]byte(s)); return sum[:] }

// vectorInputs are 20 (creator, salt) pairs: boundary bytes, module accounts, the deterministic
// bridge and external salts, and pseudo-random pairs.
func vectorInputs() [][2][]byte {
	bridge := types.BridgeSalt("solana-devnet", "So11111111111111111111111111111111111111112")
	bridgeEVM := types.BridgeSalt("base-sepolia", "0x4200000000000000000000000000000000000006")
	external := types.ExternalSalt("ibc/27394FB092D2ECCD56123C74F36E4C1F926001CEADA9CA97EA622B25F41E5EB2")
	return [][2][]byte{
		{filled(0x00, 20), filled(0x00, 32)},
		{filled(0xff, 20), filled(0xff, 32)},
		{filled(0x00, 20), filled(0xff, 32)},
		{filled(0xff, 20), filled(0x00, 32)},
		{seq(0x01, 20), seq(0x01, 32)},
		{seq(0x80, 20), seq(0xe0, 32)},
		{filled(0x01, 20), append(filled(0x00, 31), 0x01)},
		{append(filled(0x00, 19), 0x01), filled(0x00, 32)},
		{authtypes.NewModuleAddress("token"), filled(0x00, 32)},
		{authtypes.NewModuleAddress("launchpad"), h("salt-launchpad")},
		{authtypes.NewModuleAddress("bridge"), bridge[:]},
		{authtypes.NewModuleAddress("bridge"), bridgeEVM[:]},
		{authtypes.NewModuleAddress("gov"), external[:]},
		{h("creator-1")[:20], h("salt-1")},
		{h("creator-2")[:20], h("salt-2")},
		{h("creator-3")[:20], h("salt-3")},
		{h("creator-4")[:20], h("salt-4")},
		{h("creator-5")[:20], h("salt-5")},
		{h("creator-6")[:20], h("salt-6")},
		{h("creator-7")[:20], h("salt-7")},
	}
}

func buildVectors(t *testing.T) []TAVector {
	t.Helper()
	inputs := vectorInputs()
	require.Len(t, inputs, 20)
	out := make([]TAVector, 0, len(inputs))
	for _, in := range inputs {
		salt, err := types.SaltFromBytes(in[1])
		require.NoError(t, err)
		ta := types.DeriveTA(in[0], salt)
		out = append(out, TAVector{
			Creator: types.TAString(in[0]), // bech32 of the 20 creator bytes = account address
			SaltHex: hex.EncodeToString(in[1]),
			TA:      types.TAString(ta),
		})
	}
	return out
}

func TestTAVectors(t *testing.T) {
	vectors := buildVectors(t)
	bz, err := json.MarshalIndent(vectors, "", "  ")
	require.NoError(t, err)
	bz = append(bz, '\n')

	if *updateVectors {
		require.NoError(t, os.WriteFile(taVectorPath, bz, 0o600))
		t.Logf("wrote %d vectors to %s", len(vectors), taVectorPath)
		return
	}
	committed, err := os.ReadFile(taVectorPath)
	require.NoError(t, err, "missing %s: run `make -C chain vectors`", taVectorPath)
	require.Equal(t, string(committed), string(bz),
		"ta.json is stale: run `make -C chain vectors` and commit the result")
}

func TestDeriveTAMatchesSpecFormula(t *testing.T) {
	creator := seq(0x10, 20)
	var salt [types.SaltLength]byte
	copy(salt[:], seq(0x40, 32))

	// 01 §2.3: sha256("<codename>:ta:v1" || creator(20) || salt(32)).
	want := sha256.Sum256(append(append([]byte(params.CodeName+":ta:v1"), creator...), salt[:]...))
	got := types.DeriveTA(creator, salt)
	require.Equal(t, want[:], got)
	require.Len(t, got, types.TALength)
	require.True(t, types.IsTA(got))
	require.False(t, types.IsTA(creator))

	// A different salt or creator gives a different TA.
	salt[0] ^= 1
	require.NotEqual(t, got, types.DeriveTA(creator, salt))
}

func TestTAEncoding(t *testing.T) {
	var salt [types.SaltLength]byte
	ta := types.DeriveTA(seq(1, 20), salt)
	s := types.TAString(ta)

	hrp1 := params.Bech32Prefix + "1"
	require.True(t, strings.HasPrefix(s, hrp1))
	// 32 bytes = 52 data characters + 6 checksum characters after "<hrp>1" (01 §2.3).
	require.Len(t, s, len(hrp1)+58)

	back, err := types.ParseTA(s)
	require.NoError(t, err)
	require.Equal(t, ta, back)

	denom := types.DenomFromTA(ta)
	require.Equal(t, types.DenomPrefix+s, denom)
	fromDenom, err := types.TAFromDenom(denom)
	require.NoError(t, err)
	require.Equal(t, ta, fromDenom)

	// An account address (20 bytes) is not a TA.
	_, err = types.ParseTA(types.TAString(seq(1, 20)))
	require.ErrorIs(t, err, types.ErrInvalidTA)
	// Wrong prefix, garbage and wrong denom prefix are rejected.
	_, err = types.ParseTA("cosmos1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqgmmzgr")
	require.ErrorIs(t, err, types.ErrInvalidTA)
	_, err = types.ParseTA("not-an-address")
	require.ErrorIs(t, err, types.ErrInvalidTA)
	_, err = types.TAFromDenom("ibc/" + s)
	require.ErrorIs(t, err, types.ErrInvalidDenom)
}

func TestDeterministicSalts(t *testing.T) {
	b := types.BridgeSalt("solana-devnet", "abc")
	require.Equal(t, sha256.Sum256([]byte("bridge:solana-devnet:abc")), b)
	e := types.ExternalSalt("ibc/ABC")
	require.Equal(t, sha256.Sum256([]byte("external:ibc/ABC")), e)

	_, err := types.SaltFromBytes(make([]byte, 31))
	require.ErrorIs(t, err, types.ErrInvalidSalt)
	_, err = types.SaltFromBytes(make([]byte, 33))
	require.ErrorIs(t, err, types.ErrInvalidSalt)
}

func ExampleDeriveTA() {
	var salt [types.SaltLength]byte
	ta := types.DeriveTA(make([]byte, 20), salt)
	fmt.Println(len(ta), types.IsTA(ta))
	// Output: 32 true
}
