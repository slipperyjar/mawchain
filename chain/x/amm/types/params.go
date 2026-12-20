package types

import (
	"slices"

	sdk "github.com/cosmos/cosmos-sdk/types"

	"github.com/slipperyjar/degen-chain/chain/app/params"
	tokentypes "github.com/slipperyjar/degen-chain/chain/x/token/types"
)

// Default parameter values (01 §7, TUNE).
const (
	// DefaultProtocolFeeShareBps is ≈ 1/6 of the swap fee.
	DefaultProtocolFeeShareBps = 1667
	// DefaultPoolCreationFeeDisplay is the pool creation fee in display units of the native coin.
	DefaultPoolCreationFeeDisplay = 50
	// DefaultMaxHops caps swap routes.
	DefaultMaxHops = 3
	// DefaultGraduationFeeTier is the fee tier of graduation pools.
	DefaultGraduationFeeTier = 30
	// MaxHopsLimit is the most governance may set for max_hops (gas of one tx stays bounded).
	MaxHopsLimit = 8
	// MaxFeeTiers caps the number of allowed fee tiers.
	MaxFeeTiers = 16
)

// DefaultFeeTiers are the allowed swap fees in bps: 0.1%, 0.3%, 1%.
func DefaultFeeTiers() []uint32 { return []uint32{10, 30, 100} }

// DefaultParams returns the default x/amm parameters.
func DefaultParams() Params {
	return Params{
		AllowedFeeTiers:     DefaultFeeTiers(),
		ProtocolFeeShareBps: DefaultProtocolFeeShareBps,
		PoolCreationFee:     sdk.NewCoin(params.BaseDenom, tokentypes.DisplayToBase(DefaultPoolCreationFeeDisplay)),
		MaxHops:             DefaultMaxHops,
		GraduationFeeTier:   DefaultGraduationFeeTier,
	}
}

// Validate checks the parameters.
func (p Params) Validate() error {
	if len(p.AllowedFeeTiers) == 0 || len(p.AllowedFeeTiers) > MaxFeeTiers {
		return ErrInvalidParams.Wrapf("allowed_fee_tiers: %d tiers, want 1..%d", len(p.AllowedFeeTiers), MaxFeeTiers)
	}
	seen := make(map[uint32]bool, len(p.AllowedFeeTiers))
	for _, t := range p.AllowedFeeTiers {
		if t == 0 || t >= BpsDenominator {
			return ErrInvalidParams.Wrapf("allowed_fee_tiers: %d bps, want 1..%d", t, BpsDenominator-1)
		}
		if seen[t] {
			return ErrInvalidParams.Wrapf("allowed_fee_tiers: duplicate %d", t)
		}
		seen[t] = true
	}
	if p.ProtocolFeeShareBps > BpsDenominator {
		return ErrInvalidParams.Wrapf("protocol_fee_share_bps: %d > %d", p.ProtocolFeeShareBps, BpsDenominator)
	}
	if err := p.PoolCreationFee.Validate(); err != nil {
		return ErrInvalidParams.Wrapf("pool_creation_fee: %v", err)
	}
	if p.MaxHops == 0 || p.MaxHops > MaxHopsLimit {
		return ErrInvalidParams.Wrapf("max_hops: %d, want 1..%d", p.MaxHops, MaxHopsLimit)
	}
	if !p.IsAllowedFeeTier(p.GraduationFeeTier) {
		return ErrInvalidParams.Wrapf("graduation_fee_tier %d is not in allowed_fee_tiers %v", p.GraduationFeeTier, p.AllowedFeeTiers)
	}
	return nil
}

// IsAllowedFeeTier reports whether feeBps is one of the allowed fee tiers.
func (p Params) IsAllowedFeeTier(feeBps uint32) bool {
	return slices.Contains(p.AllowedFeeTiers, feeBps)
}
