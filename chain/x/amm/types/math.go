package types

import (
	"math/big"

	sdkmath "cosmossdk.io/math"
)

// Pure constant-product math of x/amm (01 §7). Every function works on integers in base units
// and rounds in favor of the pool: what the pool pays out is rounded down, what the user pays in
// is rounded up. Intermediate products use big.Int, so no input can overflow halfway; a result
// that does not fit into the 256 bits of math.Int returns ErrOverflow.

// BpsDenominator is 100% in basis points.
const BpsDenominator = 10_000

// MinimumLiquidity is the part of the first liquidity locked in the burn account forever, so that
// total_shares never returns to zero and the share price cannot be inflated from an empty pool.
var MinimumLiquidity = sdkmath.NewInt(1000)

var (
	bigBps   = big.NewInt(BpsDenominator)
	bigBpsSq = big.NewInt(BpsDenominator * BpsDenominator)
	bigOne   = big.NewInt(1)
)

// MulDivFloor returns floor(a * b / c) for non-negative a, b and positive c.
func MulDivFloor(a, b, c *big.Int) *big.Int {
	p := new(big.Int).Mul(a, b)
	return p.Quo(p, c)
}

// MulDivCeil returns ceil(a * b / c) for non-negative a, b and positive c.
func MulDivCeil(a, b, c *big.Int) *big.Int {
	p := new(big.Int).Mul(a, b)
	q, r := new(big.Int).QuoRem(p, c, new(big.Int))
	if r.Sign() > 0 {
		q.Add(q, bigOne)
	}
	return q
}

// CeilDiv returns ceil(a / b) for non-negative a and positive b.
func CeilDiv(a, b *big.Int) *big.Int {
	return MulDivCeil(a, bigOne, b)
}

// ToInt converts a non-negative big.Int into math.Int or fails with ErrOverflow.
func ToInt(x *big.Int) (sdkmath.Int, error) {
	if x.BitLen() > sdkmath.MaxBitLen {
		return sdkmath.Int{}, ErrOverflow.Wrapf("%d bits", x.BitLen())
	}
	return sdkmath.NewIntFromBigInt(x), nil
}

func positive(name string, x sdkmath.Int) error {
	if x.IsNil() || !x.IsPositive() {
		return ErrInvalidAmount.Wrapf("%s must be positive", name)
	}
	return nil
}

func checkFee(feeBps, protoShareBps uint32) error {
	if feeBps >= BpsDenominator {
		return ErrInvalidFeeTier.Wrapf("fee %d bps must be below %d", feeBps, BpsDenominator)
	}
	if protoShareBps > BpsDenominator {
		return ErrInvalidParams.Wrapf("protocol share %d bps exceeds %d", protoShareBps, BpsDenominator)
	}
	return nil
}

// SwapFee returns the whole swap fee charged on amountIn: amountIn - floor(amountIn*(10000-fee)/10000).
func SwapFee(amountIn sdkmath.Int, feeBps uint32) sdkmath.Int {
	afterFee := MulDivFloor(amountIn.BigInt(), big.NewInt(int64(BpsDenominator-feeBps)), bigBps)
	return amountIn.Sub(sdkmath.NewIntFromBigInt(afterFee))
}

// ProtocolFee returns floor(amountIn * feeBps * protoShareBps / 1e8): the treasury part of the fee.
func ProtocolFee(amountIn sdkmath.Int, feeBps, protoShareBps uint32) sdkmath.Int {
	rate := new(big.Int).Mul(big.NewInt(int64(feeBps)), big.NewInt(int64(protoShareBps)))
	return sdkmath.NewIntFromBigInt(MulDivFloor(amountIn.BigInt(), rate, bigBpsSq))
}

// SwapExactIn sells amountIn into a pool with reserves (rIn, rOut):
//
//	protocol_fee = floor(amount_in * fee_bps * protocol_share_bps / 1e8)   → treasury
//	in_after_fee = floor(amount_in * (10000 - fee_bps) / 10000)
//	amount_out   = floor(r_out * in_after_fee / (r_in + in_after_fee))
//
// The input reserve grows by amount_in - protocol_fee, the output reserve shrinks by amount_out.
// amount_out == 0 is ErrZeroOutput: a trade must never eat the input without a result.
func SwapExactIn(rIn, rOut, amountIn sdkmath.Int, feeBps, protoShareBps uint32) (amountOut, protocolFee sdkmath.Int, err error) {
	if err := checkFee(feeBps, protoShareBps); err != nil {
		return amountOut, protocolFee, err
	}
	if err := positive("reserve in", rIn); err != nil {
		return amountOut, protocolFee, ErrInsufficientLiquidity.Wrap(err.Error())
	}
	if err := positive("reserve out", rOut); err != nil {
		return amountOut, protocolFee, ErrInsufficientLiquidity.Wrap(err.Error())
	}
	if err := positive("amount in", amountIn); err != nil {
		return amountOut, protocolFee, err
	}
	inAfterFee := MulDivFloor(amountIn.BigInt(), big.NewInt(int64(BpsDenominator-feeBps)), bigBps)
	denom := new(big.Int).Add(rIn.BigInt(), inAfterFee)
	out := MulDivFloor(rOut.BigInt(), inAfterFee, denom)
	if out.Sign() == 0 {
		return amountOut, protocolFee, ErrZeroOutput.Wrapf("%s in gives nothing out", amountIn)
	}
	if amountOut, err = ToInt(out); err != nil {
		return amountOut, protocolFee, err
	}
	return amountOut, ProtocolFee(amountIn, feeBps, protoShareBps), nil
}

// SwapExactOut buys exactly amountOut from a pool with reserves (rIn, rOut); everything the user
// pays is rounded up:
//
//	in_after_fee = ceil(r_in * amount_out / (r_out - amount_out))
//	amount_in    = ceil(in_after_fee * 10000 / (10000 - fee_bps))
//	protocol_fee = floor(amount_in * fee_bps * protocol_share_bps / 1e8)
//
// SwapExactIn(amount_in) always yields at least amount_out.
func SwapExactOut(rIn, rOut, amountOut sdkmath.Int, feeBps, protoShareBps uint32) (amountIn, protocolFee sdkmath.Int, err error) {
	if err := checkFee(feeBps, protoShareBps); err != nil {
		return amountIn, protocolFee, err
	}
	if err := positive("reserve in", rIn); err != nil {
		return amountIn, protocolFee, ErrInsufficientLiquidity.Wrap(err.Error())
	}
	if err := positive("amount out", amountOut); err != nil {
		return amountIn, protocolFee, err
	}
	if rOut.IsNil() || amountOut.GTE(rOut) {
		return amountIn, protocolFee, ErrInsufficientLiquidity.Wrapf("amount out %s ≥ reserve %s", amountOut, rOut)
	}
	inAfterFee := MulDivCeil(rIn.BigInt(), amountOut.BigInt(), new(big.Int).Sub(rOut.BigInt(), amountOut.BigInt()))
	in := MulDivCeil(inAfterFee, bigBps, big.NewInt(int64(BpsDenominator-feeBps)))
	if amountIn, err = ToInt(in); err != nil {
		return amountIn, protocolFee, err
	}
	return amountIn, ProtocolFee(amountIn, feeBps, protoShareBps), nil
}

// Isqrt returns floor(sqrt(x)) for x ≥ 0.
func Isqrt(x sdkmath.Int) sdkmath.Int {
	if !x.IsPositive() {
		return sdkmath.ZeroInt()
	}
	return sdkmath.NewIntFromBigInt(new(big.Int).Sqrt(x.BigInt()))
}

// InitialShares returns the LP shares of the first deposit (a, b): isqrt(a*b) - MINIMUM_LIQUIDITY.
// The pool's total_shares is isqrt(a*b); MINIMUM_LIQUIDITY of it goes to the burn account.
func InitialShares(a, b sdkmath.Int) (sdkmath.Int, error) {
	if err := positive("amount a", a); err != nil {
		return sdkmath.Int{}, err
	}
	if err := positive("amount b", b); err != nil {
		return sdkmath.Int{}, err
	}
	root := new(big.Int).Sqrt(new(big.Int).Mul(a.BigInt(), b.BigInt()))
	shares := root.Sub(root, MinimumLiquidity.BigInt())
	if shares.Sign() <= 0 {
		return sdkmath.Int{}, ErrInsufficientLiquidity.Wrapf("isqrt(%s * %s) must exceed %s", a, b, MinimumLiquidity)
	}
	return ToInt(shares)
}

// AddLiquidityShares returns the shares for a deposit of at most (max0, max1) into a pool with
// reserves (r0, r1) and totalShares, and the amounts actually taken:
//
//	shares  = min(floor(max0 * S / r0), floor(max1 * S / r1))
//	amountX = ceil(shares * rX / S)   (≤ maxX; the rest stays with the depositor)
func AddLiquidityShares(r0, r1, totalShares, max0, max1 sdkmath.Int) (shares, amount0, amount1 sdkmath.Int, err error) {
	for _, f := range []struct {
		name  string
		value sdkmath.Int
	}{{"reserve0", r0}, {"reserve1", r1}, {"total shares", totalShares}} {
		name, v := f.name, f.value
		if err := positive(name, v); err != nil {
			return shares, amount0, amount1, ErrInsufficientLiquidity.Wrap(err.Error())
		}
	}
	if err := positive("max_a", max0); err != nil {
		return shares, amount0, amount1, err
	}
	if err := positive("max_b", max1); err != nil {
		return shares, amount0, amount1, err
	}
	s := totalShares.BigInt()
	s0 := MulDivFloor(max0.BigInt(), s, r0.BigInt())
	s1 := MulDivFloor(max1.BigInt(), s, r1.BigInt())
	sh := s0
	if s1.Cmp(s0) < 0 {
		sh = s1
	}
	if sh.Sign() == 0 {
		return shares, amount0, amount1, ErrZeroOutput.Wrap("deposit too small for one share")
	}
	a0 := MulDivCeil(sh, r0.BigInt(), s)
	a1 := MulDivCeil(sh, r1.BigInt(), s)
	if shares, err = ToInt(sh); err != nil {
		return shares, amount0, amount1, err
	}
	if amount0, err = ToInt(a0); err != nil {
		return shares, amount0, amount1, err
	}
	amount1, err = ToInt(a1)
	return shares, amount0, amount1, err
}

// RemoveLiquidityAmounts returns floor(shares * rX / S) of each reserve. Both amounts must be
// positive (ErrZeroOutput), and shares must stay below totalShares: MINIMUM_LIQUIDITY never leaves.
func RemoveLiquidityAmounts(r0, r1, totalShares, shares sdkmath.Int) (amount0, amount1 sdkmath.Int, err error) {
	if err := positive("shares", shares); err != nil {
		return amount0, amount1, err
	}
	if err := positive("total shares", totalShares); err != nil {
		return amount0, amount1, ErrInsufficientLiquidity.Wrap(err.Error())
	}
	if shares.GTE(totalShares) {
		return amount0, amount1, ErrInsufficientLiquidity.Wrapf("shares %s ≥ total shares %s", shares, totalShares)
	}
	s := totalShares.BigInt()
	a0 := MulDivFloor(shares.BigInt(), r0.BigInt(), s)
	a1 := MulDivFloor(shares.BigInt(), r1.BigInt(), s)
	if a0.Sign() == 0 || a1.Sign() == 0 {
		return amount0, amount1, ErrZeroOutput.Wrapf("%s shares redeem %s and %s", shares, a0, a1)
	}
	return sdkmath.NewIntFromBigInt(a0), sdkmath.NewIntFromBigInt(a1), nil
}

// KNotDecreased reports whether r0' * r1' ≥ r0 * r1.
func KNotDecreased(r0, r1, newR0, newR1 sdkmath.Int) bool {
	k := new(big.Int).Mul(r0.BigInt(), r1.BigInt())
	k2 := new(big.Int).Mul(newR0.BigInt(), newR1.BigInt())
	return k2.Cmp(k) >= 0
}
