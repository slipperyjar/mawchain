package types

import (
	"bytes"
	"encoding/hex"
	"fmt"
	"regexp"
	"strings"

	"github.com/cosmos/btcutil/base58"
	"golang.org/x/crypto/sha3"
)

const (
	// EVMAddressLength is the length of an EVM address in bytes.
	EVMAddressLength = 20
	// SolanaKeyLength is the length of a Solana public key (and program id, mint) in bytes.
	SolanaKeyLength = 32
	// SolanaSignatureLength is the length of a Solana transaction signature in bytes.
	SolanaSignatureLength = 64
)

// Native asset sentinels: the zero address on EVM and the all-zero key (the System Program id)
// on Solana stand for the network coin (ETH, SOL) in asset configs and payloads.
var (
	EVMNativeAsset    = "0x0000000000000000000000000000000000000000"
	SolanaNativeAsset = base58.Encode(make([]byte, SolanaKeyLength))
)

var (
	evmHex      = regexp.MustCompile(`^0x[0-9a-fA-F]{40}$`)
	evmTxHash   = regexp.MustCompile(`^0x[0-9a-f]{64}$`)
	chainIDExpr = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{1,31}$`)
)

// Keccak256 returns the legacy Keccak-256 hash used by Ethereum.
func Keccak256(data ...[]byte) []byte {
	h := sha3.NewLegacyKeccak256()
	for _, d := range data {
		h.Write(d)
	}
	return h.Sum(nil)
}

// EVMChecksum returns the EIP-55 mixed-case form of a 20-byte address.
func EVMChecksum(addr []byte) string {
	lower := hex.EncodeToString(addr)
	hash := Keccak256([]byte(lower))
	out := make([]byte, len(lower))
	for i := range lower {
		c := lower[i]
		nibble := hash[i/2]
		if i%2 == 0 {
			nibble >>= 4
		}
		if c >= 'a' && c <= 'f' && nibble&0x0f >= 8 {
			c -= 'a' - 'A'
		}
		out[i] = c
	}
	return "0x" + string(out)
}

// ParseEVMAddress accepts only the exact EIP-55 checksum form, so a typo in a mixed-case
// address and an unchecked lowercase address are both refused. The zero address is the
// checksum form of itself and is accepted here; callers refuse it where it makes no sense.
func ParseEVMAddress(s string) ([]byte, error) {
	if !evmHex.MatchString(s) {
		return nil, fmt.Errorf("%q is not a 0x-prefixed 20-byte hex address", s)
	}
	bz, err := hex.DecodeString(s[2:])
	if err != nil {
		return nil, fmt.Errorf("%q: %w", s, err)
	}
	if want := EVMChecksum(bz); s != want {
		return nil, fmt.Errorf("%q fails the EIP-55 checksum (want %s)", s, want)
	}
	return bz, nil
}

// ParseSolanaKey decodes a base58 public key and checks it is the canonical 32-byte encoding.
func ParseSolanaKey(s string) ([]byte, error) {
	if s == "" || len(s) > 44 {
		return nil, fmt.Errorf("%q is not a base58 32-byte public key", s)
	}
	bz := base58.Decode(s)
	if len(bz) != SolanaKeyLength || base58.Encode(bz) != s {
		return nil, fmt.Errorf("%q is not a base58 32-byte public key", s)
	}
	return bz, nil
}

// ValidateOriginTxID checks the format of a deposit transaction id on a chain of kind.
func ValidateOriginTxID(kind ChainKind, id string) error {
	switch kind {
	case CHAIN_KIND_EVM:
		if !evmTxHash.MatchString(id) {
			return ErrInvalidOriginTx.Wrapf("%q is not a 0x + 64 lowercase hex tx hash", id)
		}
	case CHAIN_KIND_SOLANA:
		if len(id) > 88 {
			return ErrInvalidOriginTx.Wrapf("%q is not a base58 64-byte signature", id)
		}
		bz := base58.Decode(id)
		if len(bz) != SolanaSignatureLength || base58.Encode(bz) != id {
			return ErrInvalidOriginTx.Wrapf("%q is not a base58 64-byte signature", id)
		}
	default:
		return ErrUnknownChain.Wrapf("chain kind %s", kind)
	}
	return nil
}

// ParseExternalAddress parses an account or token address of a chain kind into raw bytes.
func ParseExternalAddress(kind ChainKind, s string) ([]byte, error) {
	switch kind {
	case CHAIN_KIND_EVM:
		return ParseEVMAddress(s)
	case CHAIN_KIND_SOLANA:
		return ParseSolanaKey(s)
	default:
		return nil, fmt.Errorf("unknown chain kind %s", kind)
	}
}

// ValidateDestAddress checks a withdrawal destination: an EIP-55 address on EVM, a base58 public
// key on Solana; the all-zero address is refused on both (tokens sent there are lost).
func ValidateDestAddress(kind ChainKind, s string) ([]byte, error) {
	bz, err := ParseExternalAddress(kind, s)
	if err != nil {
		return nil, ErrInvalidDestAddress.Wrap(err.Error())
	}
	if bytes.Equal(bz, make([]byte, len(bz))) {
		return nil, ErrInvalidDestAddress.Wrapf("%s is the zero address", s)
	}
	return bz, nil
}

// ValidateChainID checks the id format of an external network ("base-sepolia").
func ValidateChainID(id string) error {
	if !chainIDExpr.MatchString(id) {
		return fmt.Errorf("chain id %q must match %s", id, chainIDExpr)
	}
	return nil
}

// IsNativeAsset reports whether origin is the native coin sentinel of its chain kind.
func IsNativeAsset(kind ChainKind, origin string) bool {
	switch kind {
	case CHAIN_KIND_EVM:
		return strings.EqualFold(origin, EVMNativeAsset)
	case CHAIN_KIND_SOLANA:
		return origin == SolanaNativeAsset
	}
	return false
}
