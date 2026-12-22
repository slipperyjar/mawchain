package types

import (
	"fmt"

	sdkmath "cosmossdk.io/math"
	sdk "github.com/cosmos/cosmos-sdk/types"

	tokentypes "github.com/slipperyjar/degen-chain/chain/x/token/types"
)

// DefaultGenesis returns the default genesis state: default params, no curves.
func DefaultGenesis() *GenesisState {
	return &GenesisState{Params: DefaultParams(), Curves: []Curve{}}
}

// Validate performs stateless validation of the genesis state.
func (gs GenesisState) Validate() error {
	if err := gs.Params.Validate(); err != nil {
		return err
	}
	seen := make(map[string]bool, len(gs.Curves))
	for i, c := range gs.Curves {
		if err := c.Validate(); err != nil {
			return fmt.Errorf("curves[%d]: %w", i, err)
		}
		if seen[c.Ta] {
			return ErrInvalidParams.Wrapf("curves[%d]: duplicate ta %s", i, c.Ta)
		}
		seen[c.Ta] = true
	}
	return nil
}

// Validate checks a stored curve (genesis and invariants).
func (c Curve) Validate() error {
	ta, err := tokentypes.ParseTA(c.Ta)
	if err != nil {
		return err
	}
	if c.Denom != tokentypes.DenomFromTA(ta) {
		return ErrInvalidParams.Wrapf("curve %s: denom %q, want %q", c.Ta, c.Denom, tokentypes.DenomFromTA(ta))
	}
	if _, err := sdk.AccAddressFromBech32(c.Creator); err != nil {
		return ErrInvalidAddress.Wrapf("curve %s creator: %v", c.Ta, err)
	}
	for _, f := range []struct {
		name  string
		value sdkmath.Int
	}{{"v_quote", c.VQuote}, {"v_token", c.VToken}, {"r_quote", c.RQuote}, {"r_token", c.RToken}, {"reserved_token", c.ReservedToken}, {"creator_fees_accrued", c.CreatorFeesAccrued}, {"initial_real_token", c.InitialRealToken}} {
		name, v := f.name, f.value
		if v.IsNil() || v.IsNegative() {
			return ErrInvalidAmount.Wrapf("curve %s: %s must be non-negative", c.Ta, name)
		}
	}
	if err := c.State().validate(); err != nil {
		return fmt.Errorf("curve %s: %w", c.Ta, err)
	}
	if !c.InitialRealToken.IsPositive() || c.RToken.GT(c.InitialRealToken) {
		return ErrInvalidAmount.Wrapf("curve %s: r_token must be within 0..initial_real_token", c.Ta)
	}
	if c.Complete {
		if !c.RToken.IsZero() || !c.RQuote.IsZero() || !c.ReservedToken.IsZero() || c.GraduatedPoolId == 0 {
			return ErrInvalidParams.Wrapf("curve %s: a complete curve has no reserves and a pool id", c.Ta)
		}
	} else if c.GraduatedPoolId != 0 || !c.RToken.IsPositive() {
		return ErrInvalidParams.Wrapf("curve %s: an active curve has tokens left and no pool", c.Ta)
	}
	return nil
}
