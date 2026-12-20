package types

// Default parameter values (01 §10, TUNE).
const (
	// DefaultMintFeeBps is the platform share of mint payments: 250 = 2.5%.
	DefaultMintFeeBps = 250
	// MaxMintFeeBps is the upper bound governance may set for mint_fee_bps (10%).
	MaxMintFeeBps = 1000
)

// DefaultParams returns the default x/nftlaunch parameters.
func DefaultParams() Params {
	return Params{MintFeeBps: DefaultMintFeeBps}
}

// Validate checks the parameters.
func (p Params) Validate() error {
	if p.MintFeeBps > MaxMintFeeBps {
		return ErrInvalidParams.Wrapf("mint_fee_bps: %d, max %d", p.MintFeeBps, MaxMintFeeBps)
	}
	return nil
}
