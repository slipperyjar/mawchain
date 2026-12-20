package types

import (
	"crypto/ed25519"
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"fmt"
	"math/big"
	"strings"

	sdkmath "cosmossdk.io/math"
	"github.com/decred/dcrd/dcrec/secp256k1/v4"
	"github.com/decred/dcrd/dcrec/secp256k1/v4/ecdsa"

	"github.com/slipperyjar/degen-chain/chain/app/params"
)

// ReleaseDomain is the domain string of every release payload: "<CODENAME>_BRIDGE_V1"
// ("DEGEN_BRIDGE_V1"). It comes from the internal code name, so a public rebrand does not
// invalidate deployed contracts. The EVM contract and the Solana program receive it at
// deployment from packages/config (P14 §3).
var ReleaseDomain = strings.ToUpper(params.CodeName) + "_BRIDGE_V1"

// InboundDomain separates the inbound vote hash from every other hash of the chain.
var InboundDomain = params.CodeName + ":bridge:inbound:v1"

const (
	// EVMSignatureLength is r‖s‖v.
	EVMSignatureLength = 65
	// SolanaSignatureLen is an ed25519 signature.
	SolanaSignatureLen = ed25519.SignatureSize
)

// secp256k1 group order N and N/2 (signatures must have s ≤ N/2, like OpenZeppelin ECDSA).
var (
	secpN     = secp256k1.S256().N
	secpHalfN = new(big.Int).Rsh(secp256k1.S256().N, 1)
)

// EVMRelease is the input of the EVM release digest (P14 §3).
type EVMRelease struct {
	ChainID    uint64
	Bridge     []byte // 20 bytes: the DegenBridge contract
	OutboundID uint64
	Token      []byte // 20 bytes; zero for native ETH
	Recipient  []byte // 20 bytes
	Amount     sdkmath.Int
}

// abiWord left-pads b to a 32-byte ABI word.
func abiWord(b []byte) []byte {
	w := make([]byte, 32)
	copy(w[32-len(b):], b)
	return w
}

func uintWord(v uint64) []byte {
	var w [32]byte
	binary.BigEndian.PutUint64(w[24:], v)
	return w[:]
}

// EVMReleaseDigest is keccak256(abi.encode(domain, chainId, bridge, outboundId, token,
// recipient, amount)) with domain = ReleaseDomain as a dynamic `string` (P14 §3).
func EVMReleaseDigest(r EVMRelease) ([]byte, error) {
	if len(r.Bridge) != EVMAddressLength || len(r.Token) != EVMAddressLength || len(r.Recipient) != EVMAddressLength {
		return nil, fmt.Errorf("EVM addresses must have %d bytes", EVMAddressLength)
	}
	if r.Amount.IsNil() || r.Amount.IsNegative() || r.Amount.BigInt().BitLen() > 256 {
		return nil, fmt.Errorf("amount %v does not fit uint256", r.Amount)
	}
	domain := []byte(ReleaseDomain)
	enc := make([]byte, 0, 32*10)
	enc = append(enc, uintWord(7*32)...) // offset of the dynamic string after the 7 head words
	enc = append(enc, uintWord(r.ChainID)...)
	enc = append(enc, abiWord(r.Bridge)...)
	enc = append(enc, uintWord(r.OutboundID)...)
	enc = append(enc, abiWord(r.Token)...)
	enc = append(enc, abiWord(r.Recipient)...)
	enc = append(enc, abiWord(r.Amount.BigInt().Bytes())...)
	enc = append(enc, uintWord(uint64(len(domain)))...)
	padded := make([]byte, (len(domain)+31)/32*32)
	copy(padded, domain)
	enc = append(enc, padded...)
	return Keccak256(enc), nil
}

// EthSignedMessageHash is the EIP-191 hash the attesters sign:
// keccak256("\x19Ethereum Signed Message:\n32" ‖ digest).
func EthSignedMessageHash(digest []byte) []byte {
	return Keccak256([]byte("\x19Ethereum Signed Message:\n32"), digest)
}

// EVMAddressFromPubKey is the last 20 bytes of keccak256 of the uncompressed public key.
func EVMAddressFromPubKey(pub *secp256k1.PublicKey) []byte {
	return Keccak256(pub.SerializeUncompressed()[1:])[12:]
}

// RecoverEVMSigner returns the address that produced sig (r‖s‖v, v ∈ {27, 28}, low s) over
// the EIP-191 hash of digest.
func RecoverEVMSigner(digest, sig []byte) ([]byte, error) {
	if len(sig) != EVMSignatureLength {
		return nil, fmt.Errorf("signature has %d bytes, want %d", len(sig), EVMSignatureLength)
	}
	v := sig[64]
	if v != 27 && v != 28 {
		return nil, fmt.Errorf("signature v = %d, want 27 or 28", v)
	}
	s := new(big.Int).SetBytes(sig[32:64])
	if s.Sign() == 0 || s.Cmp(secpHalfN) > 0 {
		return nil, fmt.Errorf("signature s is zero or in the upper half of the curve order")
	}
	r := new(big.Int).SetBytes(sig[:32])
	if r.Sign() == 0 || r.Cmp(secpN) >= 0 {
		return nil, fmt.Errorf("signature r out of range")
	}
	compact := make([]byte, 65)
	compact[0] = v // 27 + recovery id, uncompressed key
	copy(compact[1:], sig[:64])
	pub, _, err := ecdsa.RecoverCompact(compact, EthSignedMessageHash(digest))
	if err != nil {
		return nil, err
	}
	return EVMAddressFromPubKey(pub), nil
}

// SignEVMRelease signs the EIP-191 hash of digest and returns r‖s‖v (TEST and attester helper).
func SignEVMRelease(key *secp256k1.PrivateKey, digest []byte) []byte {
	compact := ecdsa.SignCompact(key, EthSignedMessageHash(digest), false)
	out := make([]byte, EVMSignatureLength)
	copy(out, compact[1:])
	out[64] = compact[0] // 27 + recovery id (uncompressed)
	return out
}

// SolanaRelease is the input of the Solana release message (P14 §3).
type SolanaRelease struct {
	ProgramID  []byte // 32 bytes
	OutboundID uint64
	Mint       []byte // 32 bytes; all zero for native SOL
	Recipient  []byte // 32 bytes: the wallet that receives SOL or owns the token account
	Amount     uint64
}

// SolanaReleaseMessage is borsh({domain: String, program_id: Pubkey, outbound_id: u64,
// mint: Pubkey, recipient: Pubkey, amount: u64}); the attesters sign it with ed25519 as is.
func SolanaReleaseMessage(r SolanaRelease) ([]byte, error) {
	if len(r.ProgramID) != SolanaKeyLength || len(r.Mint) != SolanaKeyLength || len(r.Recipient) != SolanaKeyLength {
		return nil, fmt.Errorf("solana keys must have %d bytes", SolanaKeyLength)
	}
	domain := []byte(ReleaseDomain)
	out := make([]byte, 0, 4+len(domain)+32+8+32+32+8)
	out = binary.LittleEndian.AppendUint32(out, uint32(len(domain))) //nolint:gosec // a short constant string
	out = append(out, domain...)
	out = append(out, r.ProgramID...)
	out = binary.LittleEndian.AppendUint64(out, r.OutboundID)
	out = append(out, r.Mint...)
	out = append(out, r.Recipient...)
	out = binary.LittleEndian.AppendUint64(out, r.Amount)
	return out, nil
}

// VerifySolanaSignature checks an ed25519 signature of msg by pub.
func VerifySolanaSignature(pub, msg, sig []byte) error {
	if len(pub) != ed25519.PublicKeySize {
		return fmt.Errorf("public key has %d bytes", len(pub))
	}
	if len(sig) != SolanaSignatureLen {
		return fmt.Errorf("signature has %d bytes, want %d", len(sig), SolanaSignatureLen)
	}
	if !ed25519.Verify(ed25519.PublicKey(pub), msg, sig) {
		return fmt.Errorf("ed25519 signature does not verify")
	}
	return nil
}

// InboundPayloadHash is the hex sha256 of the canonical encoding of an inbound payload:
// every string length-prefixed (uvarint), the nonce as big-endian u64. Votes agree when their
// hashes are equal.
func InboundPayloadHash(p InboundPayload) string {
	h := sha256.New()
	writeStr := func(s string) {
		h.Write(binary.AppendUvarint(nil, uint64(len(s))))
		h.Write([]byte(s))
	}
	writeStr(InboundDomain)
	writeStr(p.OriginAsset)
	writeStr(p.Amount.String())
	writeStr(p.Recipient)
	h.Write(binary.BigEndian.AppendUint64(nil, p.DepositNonce))
	return hex.EncodeToString(h.Sum(nil))
}
