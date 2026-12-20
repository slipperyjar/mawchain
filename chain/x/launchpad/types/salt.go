package types

import (
	"encoding/binary"
	"io"

	tokentypes "github.com/slipperyjar/degen-chain/chain/x/token/types"
)

// GrindSalt searches a salt whose TA (DeriveTA(creator, salt)) ends with suffix: it reads 32 random
// bytes from entropy and then counts up in the last 8 bytes. With a 3-character suffix the
// expected number of tries is 32^3 = 32 768. It gives up with ErrTaSuffix after maxTries.
func GrindSalt(creator []byte, suffix string, entropy io.Reader, maxTries uint64) ([tokentypes.SaltLength]byte, []byte, error) {
	var salt [tokentypes.SaltLength]byte
	if err := ValidateTASuffix(suffix); err != nil {
		return salt, nil, err
	}
	if _, err := io.ReadFull(entropy, salt[:]); err != nil {
		return salt, nil, err
	}
	start := binary.BigEndian.Uint64(salt[tokentypes.SaltLength-8:])
	for i := uint64(0); i < maxTries; i++ {
		binary.BigEndian.PutUint64(salt[tokentypes.SaltLength-8:], start+i)
		ta := tokentypes.DeriveTA(creator, salt)
		if HasTASuffix(tokentypes.TAString(ta), suffix) {
			return salt, ta, nil
		}
	}
	return salt, nil, ErrTaSuffix.Wrapf("no salt with suffix %q in %d tries", suffix, maxTries)
}
