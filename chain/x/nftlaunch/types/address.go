package types

import (
	"crypto/sha256"
	"fmt"

	"github.com/cosmos/cosmos-sdk/types/bech32"

	"github.com/slipperyjar/degen-chain/chain/app/params"
)

const (
	// CollectionAddressLength is the length of a Collection Address in bytes (01 §2.4).
	CollectionAddressLength = 32

	// SaltLength is the length of the creator-chosen salt in bytes.
	SaltLength = 32
)

// CollectionDomain is the domain separator of the collection hash: "<codename>:coll:v1"
// (01 §2.4). The codename survives a rebrand, so collection addresses stay stable.
var CollectionDomain = params.CodeName + ":coll:v1"

// DeriveCollectionAddress returns sha256(CollectionDomain || creator || salt).
func DeriveCollectionAddress(creator []byte, salt [SaltLength]byte) []byte {
	h := sha256.New()
	h.Write([]byte(CollectionDomain))
	h.Write(creator)
	h.Write(salt[:])
	return h.Sum(nil)
}

// CollectionAddressString encodes collection address bytes as bech32 with the account HRP.
// The result is the x/nft class_id of the collection.
func CollectionAddressString(addr []byte) string {
	s, err := bech32.ConvertAndEncode(params.Bech32Prefix, addr)
	if err != nil {
		// ConvertAndEncode only fails on an invalid HRP or > 255 bytes; both are programming errors.
		panic(fmt.Sprintf("encode collection address: %v", err))
	}
	return s
}

// ParseCollectionAddress decodes a bech32 Collection Address and checks the HRP and the length.
func ParseCollectionAddress(s string) ([]byte, error) {
	hrp, bz, err := bech32.DecodeAndConvert(s)
	if err != nil {
		return nil, ErrInvalidCollection.Wrapf("address %q: %v", s, err)
	}
	if hrp != params.Bech32Prefix {
		return nil, ErrInvalidCollection.Wrapf("address %q: prefix %q, want %q", s, hrp, params.Bech32Prefix)
	}
	if len(bz) != CollectionAddressLength {
		return nil, ErrInvalidCollection.Wrapf("address %q: %d bytes, want %d", s, len(bz), CollectionAddressLength)
	}
	return bz, nil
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
