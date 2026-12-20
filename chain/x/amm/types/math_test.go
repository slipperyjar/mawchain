package types_test

import (
	"math/big"
	"testing"

	sdkmath "cosmossdk.io/math"
	"github.com/stretchr/testify/require"

	"github.com/slipperyjar/degen-chain/chain/x/amm/types"
	tokentypes "github.com/slipperyjar/degen-chain/chain/x/token/types"
)

func i(n int64) sdkmath.Int { return sdkmath.NewInt(n) }

func TestSwapExactInFormula(t *testing.T) {
	// r_in = 1_000_000, r_out = 2_000_000, in = 10_000, fee 30 bps, protocol share 1667 bps:
	// protocol = floor(10000*30*1667/1e8) = 5; after fee = floor(10000*9970/10000) = 9970;
	// out = floor(2e6*9970/(1e6+9970)) = 19743.16… → 19743.
	out, proto, err := types.SwapExactIn(i(1_000_000), i(2_000_000), i(10_000), 30, 1667)
	require.NoError(t, err)
	require.Equal(t, i(19743), out)
	require.Equal(t, i(5), proto)
	require.Equal(t, i(30), types.SwapFee(i(10_000), 30))
}

func TestSwapExactInRoundsDownAndRejectsDust(t *testing.T) {
	// 1 base unit at 30 bps: after fee floor(0.997) = 0 → nothing out.
	_, _, err := types.SwapExactIn(i(1_000_000), i(1_000_000), i(1), 30, 1667)
	require.ErrorIs(t, err, types.ErrZeroOutput)

	// Balanced pool, 2 in: after fee 1, out = floor(1e6*1/(1e6+1)) = 0.
	_, _, err = types.SwapExactIn(i(1_000_000), i(1_000_000), i(2), 30, 1667)
	require.ErrorIs(t, err, types.ErrZeroOutput)

	// Smallest pool and smallest positive trade.
	out, proto, err := types.SwapExactIn(i(1), i(1_000_000), i(2), 30, 1667)
	require.NoError(t, err)
	require.Equal(t, i(500_000), out) // floor(1e6*1/(1+1))
	require.True(t, proto.IsZero())
}

func TestSwapExactInErrors(t *testing.T) {
	_, _, err := types.SwapExactIn(i(0), i(10), i(5), 30, 0)
	require.ErrorIs(t, err, types.ErrInsufficientLiquidity)
	_, _, err = types.SwapExactIn(i(10), i(0), i(5), 30, 0)
	require.ErrorIs(t, err, types.ErrInsufficientLiquidity)
	_, _, err = types.SwapExactIn(i(10), i(10), i(0), 30, 0)
	require.ErrorIs(t, err, types.ErrInvalidAmount)
	_, _, err = types.SwapExactIn(i(10), i(10), i(5), types.BpsDenominator, 0)
	require.ErrorIs(t, err, types.ErrInvalidFeeTier)
	_, _, err = types.SwapExactIn(i(10), i(10), i(5), 30, types.BpsDenominator+1)
	require.ErrorIs(t, err, types.ErrInvalidParams)
}

func TestSwapExactOutFormula(t *testing.T) {
	// Buy 19743 out of (1e6, 2e6) at 30 bps: in_after_fee = ceil(1e6*19743/(2e6-19743)) = 9970 (9969.99…),
	// amount_in = ceil(9970*10000/9970) = 10000.
	in, proto, err := types.SwapExactOut(i(1_000_000), i(2_000_000), i(19743), 30, 1667)
	require.NoError(t, err)
	require.Equal(t, i(10_000), in)
	require.Equal(t, i(5), proto)

	// Rounds up: buying 1 unit always costs at least 1 + fee.
	in, _, err = types.SwapExactOut(i(1_000_000), i(1_000_000), i(1), 30, 1667)
	require.NoError(t, err)
	require.Equal(t, i(3), in) // in_after_fee = ceil(1e6/999999) = 2, amount_in = ceil(2*10000/9970) = 3
}

func TestSwapExactOutErrors(t *testing.T) {
	_, _, err := types.SwapExactOut(i(10), i(10), i(10), 30, 0)
	require.ErrorIs(t, err, types.ErrInsufficientLiquidity)
	_, _, err = types.SwapExactOut(i(10), i(10), i(11), 30, 0)
	require.ErrorIs(t, err, types.ErrInsufficientLiquidity)
	_, _, err = types.SwapExactOut(i(0), i(10), i(1), 30, 0)
	require.ErrorIs(t, err, types.ErrInsufficientLiquidity)
	_, _, err = types.SwapExactOut(i(10), i(10), i(0), 30, 0)
	require.ErrorIs(t, err, types.ErrInvalidAmount)
}

func TestIsqrt(t *testing.T) {
	for _, c := range []struct{ x, want int64 }{{0, 0}, {1, 1}, {2, 1}, {3, 1}, {4, 2}, {15, 3}, {16, 4}, {1_000_000, 1000}, {999_999, 999}} {
		require.Equal(t, i(c.want), types.Isqrt(i(c.x)), "isqrt(%d)", c.x)
	}
	// (2^128 - 1)^2 → 2^128 - 1.
	maxSupply := tokentypes.MaxSupply
	require.Equal(t, maxSupply, types.Isqrt(maxSupply.Mul(maxSupply)))
	require.True(t, types.Isqrt(i(-5)).IsZero())
}

func TestInitialShares(t *testing.T) {
	s, err := types.InitialShares(i(1_000_000), i(4_000_000))
	require.NoError(t, err)
	require.Equal(t, i(2_000_000-1000), s)

	// isqrt(1000*1000) = 1000 = MINIMUM_LIQUIDITY → nothing left for the creator.
	_, err = types.InitialShares(i(1000), i(1000))
	require.ErrorIs(t, err, types.ErrInsufficientLiquidity)
	s, err = types.InitialShares(i(1001), i(1001))
	require.NoError(t, err)
	require.Equal(t, i(1), s)
	_, err = types.InitialShares(i(0), i(5))
	require.ErrorIs(t, err, types.ErrInvalidAmount)

	// Two maximal supplies: the product needs all 256 bits and still works.
	maxSupply := tokentypes.MaxSupply
	s, err = types.InitialShares(maxSupply, maxSupply)
	require.NoError(t, err)
	require.Equal(t, maxSupply.Sub(types.MinimumLiquidity), s)
}

func TestAddLiquidityShares(t *testing.T) {
	// Pool 1000:4000, S = 2000. Deposit up to 100:1000 → shares = min(200, 500) = 200;
	// amounts = ceil(200*1000/2000) = 100, ceil(200*4000/2000) = 400.
	sh, a0, a1, err := types.AddLiquidityShares(i(1000), i(4000), i(2000), i(100), i(1000))
	require.NoError(t, err)
	require.Equal(t, i(200), sh)
	require.Equal(t, i(100), a0)
	require.Equal(t, i(400), a1)

	// Rounding up: pool 3:7, S = 4; deposit 1:3 → shares = min(floor(4/3), floor(12/7)) = 1;
	// amounts ceil(3/4) = 1, ceil(7/4) = 2.
	sh, a0, a1, err = types.AddLiquidityShares(i(3), i(7), i(4), i(1), i(3))
	require.NoError(t, err)
	require.Equal(t, []sdkmath.Int{i(1), i(1), i(2)}, []sdkmath.Int{sh, a0, a1})

	_, _, _, err = types.AddLiquidityShares(i(1_000_000), i(1_000_000), i(1000), i(1), i(1))
	require.ErrorIs(t, err, types.ErrZeroOutput)
	_, _, _, err = types.AddLiquidityShares(i(10), i(10), i(10), i(0), i(1))
	require.ErrorIs(t, err, types.ErrInvalidAmount)
}

func TestRemoveLiquidityAmounts(t *testing.T) {
	a0, a1, err := types.RemoveLiquidityAmounts(i(1000), i(4000), i(2000), i(500))
	require.NoError(t, err)
	require.Equal(t, i(250), a0)
	require.Equal(t, i(1000), a1)

	// floor: 1 share of 3 out of (10, 10) → 3 and 3, the pool keeps the remainder.
	a0, a1, err = types.RemoveLiquidityAmounts(i(10), i(10), i(3), i(1))
	require.NoError(t, err)
	require.Equal(t, i(3), a0)
	require.Equal(t, i(3), a1)

	_, _, err = types.RemoveLiquidityAmounts(i(10), i(10_000), i(10_000), i(1))
	require.ErrorIs(t, err, types.ErrZeroOutput)
	_, _, err = types.RemoveLiquidityAmounts(i(10), i(10), i(10), i(10))
	require.ErrorIs(t, err, types.ErrInsufficientLiquidity)
	_, _, err = types.RemoveLiquidityAmounts(i(10), i(10), i(10), i(0))
	require.ErrorIs(t, err, types.ErrInvalidAmount)
}

func TestGiantAmountsDoNotOverflow(t *testing.T) {
	maxSupply := tokentypes.MaxSupply
	half := maxSupply.QuoRaw(2)
	out, proto, err := types.SwapExactIn(half, half, half, 100, 10_000)
	require.NoError(t, err)
	require.True(t, out.LT(half))
	require.Equal(t, types.ProtocolFee(half, 100, 10_000), proto)
	require.True(t, types.KNotDecreased(half, half, half.Add(half).Sub(proto), half.Sub(out)))

	in, _, err := types.SwapExactOut(maxSupply, maxSupply, half, 30, 1667)
	require.NoError(t, err)
	require.True(t, in.GT(maxSupply)) // more than the whole reserve: still exact, no overflow

	// Buying all but one unit of a maximal reserve costs ≈ 2^256: beyond math.Int.
	_, _, err = types.SwapExactOut(maxSupply, maxSupply, maxSupply.SubRaw(1), 30, 1667)
	require.ErrorIs(t, err, types.ErrOverflow)

	// The result itself beyond 256 bits is an error, not a panic.
	huge := sdkmath.NewIntFromBigInt(new(big.Int).Sub(new(big.Int).Lsh(big.NewInt(1), 255), big.NewInt(1)))
	_, _, err = types.SwapExactOut(huge, i(2), i(1), 9999, 0)
	require.ErrorIs(t, err, types.ErrOverflow)
}

func TestMulDiv(t *testing.T) {
	require.Equal(t, int64(3), types.MulDivFloor(big.NewInt(7), big.NewInt(3), big.NewInt(7)).Int64())
	require.Equal(t, int64(2), types.MulDivFloor(big.NewInt(5), big.NewInt(3), big.NewInt(7)).Int64())
	require.Equal(t, int64(3), types.MulDivCeil(big.NewInt(5), big.NewInt(3), big.NewInt(7)).Int64())
	require.Equal(t, int64(3), types.MulDivCeil(big.NewInt(7), big.NewInt(3), big.NewInt(7)).Int64())
	require.Equal(t, int64(0), types.CeilDiv(big.NewInt(0), big.NewInt(7)).Int64())
	require.Equal(t, int64(1), types.CeilDiv(big.NewInt(1), big.NewInt(7)).Int64())
}
