package types

import sdkmath "cosmossdk.io/math"

// BpsDenominator is 100% in basis points.
const BpsDenominator = 10_000

var bpsDenominator = sdkmath.NewInt(BpsDenominator)

// MulBpsCeil returns ceil(amount × bps / 10000). Protocol fees round up: rounding always favors
// the protocol (CONTRIBUTING.md, 01 §10–§11).
func MulBpsCeil(amount sdkmath.Int, bps uint32) sdkmath.Int {
	num := amount.MulRaw(int64(bps))
	q := num.Quo(bpsDenominator)
	if !num.Mod(bpsDenominator).IsZero() {
		q = q.AddRaw(1)
	}
	return q
}

// MulBpsFloor returns floor(amount × bps / 10000). Royalties round down: the remainder stays
// with the seller, never with a third party.
func MulBpsFloor(amount sdkmath.Int, bps uint32) sdkmath.Int {
	return amount.MulRaw(int64(bps)).Quo(bpsDenominator)
}
