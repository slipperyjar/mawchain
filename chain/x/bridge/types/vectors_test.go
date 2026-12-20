package types_test

import (
	"bytes"
	"crypto/ed25519"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"flag"
	"os"
	"path/filepath"
	"testing"

	sdkmath "cosmossdk.io/math"
	"github.com/cosmos/btcutil/base58"
	"github.com/cosmos/cosmos-sdk/types/bech32"
	"github.com/decred/dcrd/dcrec/secp256k1/v4"
	"github.com/stretchr/testify/require"

	"github.com/slipperyjar/degen-chain/chain/app/params"
	"github.com/slipperyjar/degen-chain/chain/x/bridge/types"
	tokentypes "github.com/slipperyjar/degen-chain/chain/x/token/types"
)

// updateVectors regenerates packages/config/vectors/bridge.json (02 §9). Without the flag the
// test compares against the committed file: `make -C chain vectors` passes it.
var updateVectors = flag.Bool("update-vectors", false, "rewrite packages/config/vectors/bridge.json")

var bridgeVectorPath = filepath.Join("..", "..", "..", "..", "packages", "config", "vectors", "bridge.json")

// BridgeVectors is the bridge.json format (packages/config/vectors/README.md).
type BridgeVectors struct {
	Domain       string            `json:"domain"`
	EVM          []EVMVector       `json:"evm"`
	Solana       []SolanaVector    `json:"solana"`
	Recipients   []RecipientVector `json:"recipients"`
	Assets       []AssetVector     `json:"assets"`
	EVMAddresses []AddressVector   `json:"evmAddresses"`
}

// EVMVector: a release on an EVM chain, its digest, the EIP-191 hash and TEST ONLY signatures.
type EVMVector struct {
	Name          string      `json:"name"`
	ChainID       uint64      `json:"chainId"`
	Bridge        string      `json:"bridge"`
	OutboundID    uint64      `json:"outboundId,string"`
	Token         string      `json:"token"`
	Recipient     string      `json:"recipient"`
	Amount        string      `json:"amount"`
	EncodedHex    string      `json:"encodedHex"`
	DigestHex     string      `json:"digestHex"`
	EthSignedHex  string      `json:"ethSignedHashHex"`
	Signatures    []EVMSigVec `json:"signatures"`
	ExpectInvalid bool        `json:"expectInvalid,omitempty"`
}

// EVMSigVec is a TEST ONLY key and its RFC 6979 low-s signature (r‖s‖v).
type EVMSigVec struct {
	PrivKeyHex   string `json:"privKeyHex"`
	Signer       string `json:"signer"`
	SignatureHex string `json:"signatureHex"`
}

// SolanaVector: a release on Solana, the borsh message and TEST ONLY ed25519 signatures.
type SolanaVector struct {
	Name       string      `json:"name"`
	ProgramID  string      `json:"programId"`
	OutboundID uint64      `json:"outboundId,string"`
	Mint       string      `json:"mint"`
	Recipient  string      `json:"recipient"`
	Amount     string      `json:"amount"`
	MessageHex string      `json:"messageHex"`
	Signatures []SolSigVec `json:"signatures"`
}

// SolSigVec is a TEST ONLY ed25519 seed, its public key and signature.
type SolSigVec struct {
	SeedHex      string `json:"seedHex"`
	Signer       string `json:"signer"`
	SignatureHex string `json:"signatureHex"`
}

// RecipientVector: a Degen deposit recipient and whether the deposit contract/program must accept it.
type RecipientVector struct {
	Name    string `json:"name"`
	Address string `json:"address"`
	Valid   bool   `json:"valid"`
}

// AssetVector: the wrapped TA of an origin asset (01 §2.3).
type AssetVector struct {
	OriginChain   string `json:"originChain"`
	OriginAddress string `json:"originAddress"`
	TA            string `json:"ta"`
}

// AddressVector: EIP-55 parsing (valid = accepted by ParseEVMAddress).
type AddressVector struct {
	Address string `json:"address"`
	Valid   bool   `json:"valid"`
}

func h32(label string) []byte { s := sha256.Sum256([]byte(label)); return s[:] }

func evmKey(i int) *secp256k1.PrivateKey {
	return secp256k1.PrivKeyFromBytes(h32("TEST ONLY bridge vector evm key " + keyLetter(i)))
}

func solKey(i int) ed25519.PrivateKey {
	return ed25519.NewKeyFromSeed(h32("TEST ONLY bridge vector solana key " + keyLetter(i)))
}

// keyLetter names the i-th test key "a", "b", … (i < 26).
func keyLetter(i int) string {
	return "abcdefghijklmnopqrstuvwxyz"[i : i+1]
}

func amount(s string) sdkmath.Int {
	v, ok := sdkmath.NewIntFromString(s)
	if !ok {
		panic(s)
	}
	return v
}

func buildVectors(t *testing.T) BridgeVectors {
	t.Helper()
	v := BridgeVectors{Domain: types.ReleaseDomain}
	addr := func(b []byte) string { return types.EVMChecksum(b) }
	bridge := addr(h32("bridge contract")[:20])
	usdc := addr(h32("usdc")[:20])
	evmCases := []struct {
		name      string
		chainID   uint64
		bridge    string
		id        uint64
		token     string
		recipient string
		amount    string
	}{
		{"native ETH, small id", 84532, bridge, 1, types.EVMNativeAsset, addr(h32("alice")[:20]), "1000000000000000"},
		{"test USDC", 84532, bridge, 2, usdc, addr(h32("bob")[:20]), "2500000"},
		{"max uint64 id, large amount", 84532, bridge, ^uint64(0), usdc, addr(h32("carol")[:20]), "340282366920938463463374607431768211455"},
		{"local anvil chain", 31337, addr(h32("anvil bridge")[:20]), 7, types.EVMNativeAsset, addr(h32("dave")[:20]), "1"},
		{"uint256 max amount", 1, bridge, 3, usdc, addr(bytes.Repeat([]byte{0xff}, 20)), "115792089237316195423570985008687907853269984665640564039457584007913129639935"},
	}
	for _, c := range evmCases {
		b, _ := types.ParseEVMAddress(c.bridge)
		tok, _ := types.ParseEVMAddress(c.token)
		rcp, _ := types.ParseEVMAddress(c.recipient)
		digest, err := types.EVMReleaseDigest(types.EVMRelease{ChainID: c.chainID, Bridge: b, OutboundID: c.id, Token: tok, Recipient: rcp, Amount: amount(c.amount)})
		require.NoError(t, err)
		ev := EVMVector{
			Name: c.name, ChainID: c.chainID, Bridge: c.bridge, OutboundID: c.id, Token: c.token, Recipient: c.recipient, Amount: c.amount,
			EncodedHex: hex.EncodeToString(abiEncodeForVector(t, c.chainID, b, c.id, tok, rcp, amount(c.amount))),
			DigestHex:  hex.EncodeToString(digest), EthSignedHex: hex.EncodeToString(types.EthSignedMessageHash(digest)),
		}
		for i := 0; i < 3; i++ {
			k := evmKey(i)
			sig := types.SignEVMRelease(k, digest)
			signer, err := types.RecoverEVMSigner(digest, sig)
			require.NoError(t, err)
			require.Equal(t, types.EVMAddressFromPubKey(k.PubKey()), signer)
			ev.Signatures = append(ev.Signatures, EVMSigVec{
				PrivKeyHex: hex.EncodeToString(k.Serialize()), Signer: types.EVMChecksum(signer), SignatureHex: hex.EncodeToString(sig),
			})
		}
		v.EVM = append(v.EVM, ev)
	}

	b58 := func(b []byte) string { return base58.Encode(b) }
	program := b58(h32("bridge program"))
	devUSDC := b58(h32("devnet usdc mint"))
	solCases := []struct {
		name, program string
		id            uint64
		mint          string
		recipient     string
		amount        uint64
	}{
		{"native SOL", program, 1, types.SolanaNativeAsset, b58(h32("alice sol")), 1_000_000},
		{"devnet USDC", program, 2, devUSDC, b58(h32("bob sol")), 2_500_000},
		{"max u64", program, ^uint64(0), devUSDC, b58(h32("carol sol")), ^uint64(0)},
		{"local validator program", b58(h32("local program")), 7, types.SolanaNativeAsset, b58(h32("dave sol")), 1},
	}
	for _, c := range solCases {
		p, _ := types.ParseSolanaKey(c.program)
		m, _ := types.ParseSolanaKey(c.mint)
		r, _ := types.ParseSolanaKey(c.recipient)
		msg, err := types.SolanaReleaseMessage(types.SolanaRelease{ProgramID: p, OutboundID: c.id, Mint: m, Recipient: r, Amount: c.amount})
		require.NoError(t, err)
		sv := SolanaVector{
			Name: c.name, ProgramID: c.program, OutboundID: c.id, Mint: c.mint, Recipient: c.recipient,
			Amount: sdkmath.NewIntFromUint64(c.amount).String(), MessageHex: hex.EncodeToString(msg),
		}
		for i := 0; i < 3; i++ {
			k := solKey(i)
			sv.Signatures = append(sv.Signatures, SolSigVec{
				SeedHex: hex.EncodeToString(k.Seed()), Signer: b58(k.Public().(ed25519.PublicKey)),
				SignatureHex: hex.EncodeToString(ed25519.Sign(k, msg)),
			})
		}
		v.Solana = append(v.Solana, sv)
	}

	acc := func(b []byte) string {
		s, err := bech32.ConvertAndEncode(params.Bech32Prefix, b)
		require.NoError(t, err)
		return s
	}
	valid := acc(h32("recipient")[:20])
	flip := []byte(valid)
	if flip[len(flip)-1] == 'q' {
		flip[len(flip)-1] = 'p'
	} else {
		flip[len(flip)-1] = 'q'
	}
	upper := []byte(valid)
	for i := range upper {
		if upper[i] >= 'a' && upper[i] <= 'z' {
			upper[i] -= 'a' - 'A'
		}
	}
	other, err := bech32.ConvertAndEncode("cosmos", h32("recipient")[:20])
	require.NoError(t, err)
	v.Recipients = []RecipientVector{
		{"valid account", valid, true},
		{"valid account (zero bytes)", acc(make([]byte, 20)), true},
		{"valid account (0xff bytes)", acc(bytes.Repeat([]byte{0xff}, 20)), true},
		{"bad checksum", string(flip), false},
		{"uppercase", string(upper), false},
		{"other prefix", other, false},
		{"token address (32 bytes)", acc(h32("token")), false},
		{"too short (19 bytes)", acc(h32("short")[:19]), false},
		{"empty", "", false},
		{"no separator", "degenqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq", false},
		{"invalid character b", valid[:10] + "b" + valid[11:], false},
		{"mixed case", valid[:10] + string(upper[10:11]) + valid[11:], false},
	}

	for _, a := range [][2]string{
		{"base-sepolia", types.EVMNativeAsset}, {"base-sepolia", usdc},
		{"solana-devnet", types.SolanaNativeAsset}, {"solana-devnet", devUSDC},
		{"evm-local", types.EVMNativeAsset}, {"solana-local", types.SolanaNativeAsset},
	} {
		v.Assets = append(v.Assets, AssetVector{OriginChain: a[0], OriginAddress: a[1], TA: tokentypes.TAString(types.WrappedTA(a[0], a[1]))})
	}

	// EIP-55 examples from the EIP plus refusals.
	for _, a := range []AddressVector{
		{"0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed", true},
		{"0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359", true},
		{"0xdbF03B407c01E7cD3CBea99509d93f8DDDC8C6FB", true},
		{"0xD1220A0cf47c7B9Be7A2E6BA89F429762e7b9aDb", true},
		{types.EVMNativeAsset, true},
		{"0x5aaeb6053f3e94c9b9a09f33669435e7ef1beaed", false},
		{"0x5AAEB6053F3E94C9B9A09F33669435E7EF1BEAED", false},
		{"0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAeD", false},
		{"5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed", false},
		{"0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeA", false},
	} {
		_, err := types.ParseEVMAddress(a.Address)
		require.Equal(t, a.Valid, err == nil, a.Address)
		v.EVMAddresses = append(v.EVMAddresses, a)
	}
	return v
}

// abiEncodeForVector is the abi.encode byte string whose keccak is the digest (for debugging
// contract mismatches): head words, then the dynamic domain string.
func abiEncodeForVector(t *testing.T, chainID uint64, bridge []byte, id uint64, token, recipient []byte, amt sdkmath.Int) []byte {
	t.Helper()
	word := func(b []byte) []byte { w := make([]byte, 32); copy(w[32-len(b):], b); return w }
	num := func(x uint64) []byte {
		b := make([]byte, 8)
		for i := 7; i >= 0; i-- {
			b[i] = byte(x)
			x >>= 8
		}
		return word(b)
	}
	domain := []byte(types.ReleaseDomain)
	out := append([]byte{}, num(224)...)
	out = append(out, num(chainID)...)
	out = append(out, word(bridge)...)
	out = append(out, num(id)...)
	out = append(out, word(token)...)
	out = append(out, word(recipient)...)
	out = append(out, word(amt.BigInt().Bytes())...)
	out = append(out, num(uint64(len(domain)))...)
	pad := make([]byte, (len(domain)+31)/32*32)
	copy(pad, domain)
	return append(out, pad...)
}

func TestBridgeVectors(t *testing.T) {
	v := buildVectors(t)
	for _, e := range v.EVM {
		enc, _ := hex.DecodeString(e.EncodedHex)
		digest, _ := hex.DecodeString(e.DigestHex)
		require.Equal(t, types.Keccak256(enc), digest, e.Name)
	}
	out, err := json.MarshalIndent(v, "", "  ")
	require.NoError(t, err)
	out = append(out, '\n')
	if *updateVectors {
		require.NoError(t, os.WriteFile(bridgeVectorPath, out, 0o644)) //nolint:gosec // shared fixture, world-readable
		return
	}
	have, err := os.ReadFile(bridgeVectorPath)
	require.NoError(t, err, "run `make -C chain vectors` to create bridge.json")
	require.Equal(t, string(have), string(out), "bridge.json is stale: run `make -C chain vectors`")
}
