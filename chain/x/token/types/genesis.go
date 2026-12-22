package types

import (
	"fmt"
	"strings"

	sdk "github.com/cosmos/cosmos-sdk/types"
)

// DefaultGenesis returns the default genesis state: default params, no tokens.
func DefaultGenesis() *GenesisState {
	return &GenesisState{Params: DefaultParams(), Tokens: []Token{}}
}

// Validate performs stateless validation of the genesis state.
func (gs GenesisState) Validate() error {
	if err := gs.Params.Validate(); err != nil {
		return err
	}
	tas := make(map[string]bool, len(gs.Tokens))
	denoms := make(map[string]bool, len(gs.Tokens))
	for i, t := range gs.Tokens {
		if err := t.Validate(gs.Params); err != nil {
			return fmt.Errorf("tokens[%d]: %w", i, err)
		}
		if tas[t.Ta] {
			return ErrTaExists.Wrapf("tokens[%d]: duplicate ta %s", i, t.Ta)
		}
		if denoms[t.Denom] {
			return ErrDenomExists.Wrapf("tokens[%d]: duplicate denom %s", i, t.Denom)
		}
		tas[t.Ta], denoms[t.Denom] = true, true
	}
	return nil
}

// Validate checks a registry entry (used for genesis and as a sanity check).
func (t Token) Validate(p Params) error {
	ta, err := ParseTA(t.Ta)
	if err != nil {
		return err
	}
	switch t.Origin {
	case ORIGIN_LAUNCHPAD, ORIGIN_STANDARD, ORIGIN_BRIDGE:
		if t.Denom != DenomFromTA(ta) {
			return ErrInvalidDenom.Wrapf("denom %q, want %q", t.Denom, DenomFromTA(ta))
		}
	case ORIGIN_IBC:
		if err := ValidateExternalDenom(t.Denom); err != nil {
			return err
		}
	default:
		return ErrInvalidOrigin.Wrapf("%s", t.Origin)
	}
	if _, err := sdk.AccAddressFromBech32(t.Creator); err != nil {
		return ErrInvalidAddress.Wrapf("creator: %v", err)
	}
	for _, f := range []struct {
		name  string
		value string
	}{{"metadata_admin", t.MetadataAdmin}, {"mint_admin", t.MintAdmin}} {
		name, admin := f.name, f.value
		if admin == "" {
			continue
		}
		if _, err := sdk.AccAddressFromBech32(admin); err != nil {
			return ErrInvalidAddress.Wrapf("%s: %v", name, err)
		}
	}
	if err := ValidateSymbol(t.Symbol); err != nil {
		return err
	}
	if err := ValidateName(t.Name); err != nil {
		return err
	}
	if err := ValidateDecimals(t.Decimals); err != nil {
		return err
	}
	if err := ValidateMetadata(t.Metadata, p); err != nil {
		return err
	}
	return ValidateSupply(t.TotalSupply)
}

// ValidateExternalDenom checks that denom is a well-formed "ibc/{HASH}" bank denom.
func ValidateExternalDenom(denom string) error {
	if !strings.HasPrefix(denom, IBCDenomPrefix) || len(denom) == len(IBCDenomPrefix) {
		return ErrInvalidDenom.Wrapf("%q: external denoms must start with %q", denom, IBCDenomPrefix)
	}
	if err := sdk.ValidateDenom(denom); err != nil {
		return ErrInvalidDenom.Wrapf("%q: %v", denom, err)
	}
	return nil
}
