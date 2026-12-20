package types

import (
	"fmt"

	banktypes "github.com/cosmos/cosmos-sdk/x/bank/types"
)

// BankMetadata builds the x/bank DenomMetadata of a token so that standard clients show its
// symbol (01 §3): base unit = denom (exponent 0); for decimals > 0 a display unit
// "{denom}/{SYMBOL}" with exponent = decimals (bank requires display units to be valid denoms,
// and symbols may be shorter than the 3-character denom minimum).
func (t Token) BankMetadata() banktypes.Metadata {
	units := []*banktypes.DenomUnit{{Denom: t.Denom, Exponent: 0}}
	display := t.Denom
	if t.Decimals > 0 {
		display = fmt.Sprintf("%s/%s", t.Denom, t.Symbol)
		units = append(units, &banktypes.DenomUnit{Denom: display, Exponent: t.Decimals})
	}
	return banktypes.Metadata{
		Description: t.Metadata.Description,
		DenomUnits:  units,
		Base:        t.Denom,
		Display:     display,
		Name:        t.Name,
		Symbol:      t.Symbol,
		URI:         t.Metadata.ImageUri,
		URIHash:     t.Metadata.ImageSha256,
	}
}
