package types

import (
	"crypto/sha256"
	"fmt"
	"strings"

	"github.com/cosmos/cosmos-sdk/types/bech32"

	"github.com/slipperyjar/degen-chain/chain/app/params"
)

const (
	// TALength is the length of a Token Address in bytes (01 §2.3). Account addresses have 20.
	TALength = 32

	// SaltLength is the length of the creator-chosen salt in bytes.
	SaltLength = 32

	// DenomPrefix prefixes the bank denom of every token minted by x/token: "t/{TA}".
	DenomPrefix = "t/"

	// IBCDenomPrefix prefixes IBC voucher denoms that MsgRegisterExternal accepts.
	IBCDenomPrefix = "ibc/"
)

// TADomain is the domain separator of the TA hash: "<codename>:ta:v1" (01 §2.3).
// The codename is internal and survives a rebrand, so TAs stay stable.
var TADomain = params.CodeName + ":ta:v1"

// DeriveTA returns sha256(TADomain || creator || salt), the 32 bytes of a Token Address.
// creator is the raw account address (20 bytes for user and module accounts).
func DeriveTA(creator []byte, salt [SaltLength]byte) []byte {
	h := sha256.New()
	h.Write([]byte(TADomain))
	h.Write(creator)
	h.Write(salt[:])
	return h.Sum(nil)
}

// TAString encodes TA bytes as bech32 with the account HRP from chain.json.
func TAString(ta []byte) string {
	s, err := bech32.ConvertAndEncode(params.Bech32Prefix, ta)
	if err != nil {
		// ConvertAndEncode only fails on an invalid HRP or > 255 bytes; both are programming errors.
		panic(fmt.Sprintf("encode TA: %v", err))
	}
	return s
}

// ParseTA decodes a bech32 Token Address and checks the HRP and the 32-byte length.
func ParseTA(s string) ([]byte, error) {
	hrp, bz, err := bech32.DecodeAndConvert(s)
	if err != nil {
		return nil, ErrInvalidTA.Wrapf("%q: %v", s, err)
	}
	if hrp != params.Bech32Prefix {
		return nil, ErrInvalidTA.Wrapf("%q: prefix %q, want %q", s, hrp, params.Bech32Prefix)
	}
	if !IsTA(bz) {
		return nil, ErrInvalidTA.Wrapf("%q: %d bytes, a TA has %d", s, len(bz), TALength)
	}
	return bz, nil
}

// DenomFromTA returns the bank denom of a token minted by x/token: "t/{TA}".
func DenomFromTA(ta []byte) string {
	return DenomPrefix + TAString(ta)
}

// TAFromDenom parses a "t/{TA}" denom back to TA bytes.
func TAFromDenom(denom string) ([]byte, error) {
	rest, ok := strings.CutPrefix(denom, DenomPrefix)
	if !ok {
		return nil, ErrInvalidDenom.Wrapf("%q has no %q prefix", denom, DenomPrefix)
	}
	return ParseTA(rest)
}

// IsTA reports whether raw address bytes have the length of a Token Address.
// Account and module addresses are 20 bytes; TAs are 32.
func IsTA(addr []byte) bool {
	return len(addr) == TALength
}

// ExternalSalt is the deterministic salt of an external (IBC) denom registered by governance:
// sha256("external:" + denom). The creator is the authority (gov module account).
func ExternalSalt(denom string) [SaltLength]byte {
	return sha256.Sum256([]byte("external:" + denom))
}

// BridgeSalt is the deterministic salt of a bridged asset (01 §2.3):
// sha256("bridge:" + originChain + ":" + originAddress). The creator is the bridge module account.
func BridgeSalt(originChain, originAddress string) [SaltLength]byte {
	return sha256.Sum256([]byte("bridge:" + originChain + ":" + originAddress))
}

// SaltFromBytes converts a byte slice to a salt, checking its length.
func SaltFromBytes(bz []byte) ([SaltLength]byte, error) {
	var salt [SaltLength]byte
	if len(bz) != SaltLength {
		return salt, ErrInvalidSalt.Wrapf("salt has %d bytes, want %d", len(bz), SaltLength)
	}
	copy(salt[:], bz)
	return salt, nil
}
