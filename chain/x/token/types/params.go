package types

import (
	"slices"

	sdkmath "cosmossdk.io/math"
	sdk "github.com/cosmos/cosmos-sdk/types"

	"github.com/slipperyjar/degen-chain/chain/app/params"
)

// Default parameter values (01 §6, TUNE).
const (
	// DefaultCreationFeeDisplay is the creation fee in display units of the native coin.
	DefaultCreationFeeDisplay = 10
	// DefaultMaxDescriptionLen caps Metadata.description.
	DefaultMaxDescriptionLen = 280
	// MaxDescriptionLenLimit is the upper bound governance may set for max_description_len.
	MaxDescriptionLenLimit = 4096
)

// DisplayToBase converts whole display units of the native coin into base units.
func DisplayToBase(display int64) sdkmath.Int {
	return sdkmath.NewInt(display).Mul(sdkmath.NewIntWithDecimal(1, int(params.DenomExponent)))
}

// DefaultParams returns the default x/token parameters.
func DefaultParams() Params {
	return Params{
		CreationFee:         sdk.NewCoin(params.BaseDenom, DisplayToBase(DefaultCreationFeeDisplay)),
		MaxDescriptionLen:   DefaultMaxDescriptionLen,
		AllowedImageSchemes: []string{"https", "ipfs"},
	}
}

// Validate checks the parameters.
func (p Params) Validate() error {
	if err := p.CreationFee.Validate(); err != nil {
		return ErrInvalidParams.Wrapf("creation_fee: %v", err)
	}
	if p.MaxDescriptionLen == 0 || p.MaxDescriptionLen > MaxDescriptionLenLimit {
		return ErrInvalidParams.Wrapf("max_description_len: %d, want 1..%d", p.MaxDescriptionLen, MaxDescriptionLenLimit)
	}
	if len(p.AllowedImageSchemes) == 0 {
		return ErrInvalidParams.Wrap("allowed_image_schemes: empty")
	}
	seen := make(map[string]bool, len(p.AllowedImageSchemes))
	for _, s := range p.AllowedImageSchemes {
		if !slices.Contains(SafeImageSchemes, s) {
			return ErrInvalidParams.Wrapf("allowed_image_schemes: %q is not one of %v", s, SafeImageSchemes)
		}
		if seen[s] {
			return ErrInvalidParams.Wrapf("allowed_image_schemes: duplicate %q", s)
		}
		seen[s] = true
	}
	return nil
}
