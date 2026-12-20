package types_test

import (
	"testing"

	sdkmath "cosmossdk.io/math"
	sdk "github.com/cosmos/cosmos-sdk/types"
	authtypes "github.com/cosmos/cosmos-sdk/x/auth/types"
	"github.com/stretchr/testify/require"

	"github.com/slipperyjar/degen-chain/chain/app/params"
	"github.com/slipperyjar/degen-chain/chain/x/amm/types"
	tokentypes "github.com/slipperyjar/degen-chain/chain/x/token/types"
)

func TestDefaultParamsMatchSpec(t *testing.T) {
	p := types.DefaultParams()
	require.NoError(t, p.Validate())
	// 01 §7 (TUNE).
	require.Equal(t, []uint32{10, 30, 100}, p.AllowedFeeTiers)
	require.Equal(t, uint32(1667), p.ProtocolFeeShareBps)
	require.Equal(t, sdk.NewCoin(params.BaseDenom, tokentypes.DisplayToBase(50)), p.PoolCreationFee)
	require.Equal(t, uint32(3), p.MaxHops)
	require.Equal(t, uint32(30), p.GraduationFeeTier)
}

func TestParamsValidate(t *testing.T) {
	cases := map[string]func(*types.Params){
		"no tiers":         func(p *types.Params) { p.AllowedFeeTiers = nil },
		"zero tier":        func(p *types.Params) { p.AllowedFeeTiers = []uint32{0, 30} },
		"tier 100%":        func(p *types.Params) { p.AllowedFeeTiers = []uint32{30, types.BpsDenominator} },
		"duplicate tier":   func(p *types.Params) { p.AllowedFeeTiers = []uint32{30, 30} },
		"share above 100%": func(p *types.Params) { p.ProtocolFeeShareBps = types.BpsDenominator + 1 },
		"negative fee": func(p *types.Params) {
			p.PoolCreationFee = sdk.Coin{Denom: params.BaseDenom, Amount: sdkmath.NewInt(-1)}
		},
		"zero hops":            func(p *types.Params) { p.MaxHops = 0 },
		"too many hops":        func(p *types.Params) { p.MaxHops = types.MaxHopsLimit + 1 },
		"graduation tier gone": func(p *types.Params) { p.GraduationFeeTier = 50 },
	}
	for name, mutate := range cases {
		t.Run(name, func(t *testing.T) {
			p := types.DefaultParams()
			mutate(&p)
			require.ErrorIs(t, p.Validate(), types.ErrInvalidParams)
		})
	}
	p := types.DefaultParams()
	p.PoolCreationFee = sdk.NewCoin(params.BaseDenom, sdkmath.ZeroInt())
	require.NoError(t, p.Validate(), "a zero creation fee is allowed")
}

func validPool(id uint64) types.Pool {
	return types.Pool{
		Id: id, Denom0: "aaa", Denom1: "bbb", Reserve0: sdkmath.NewInt(5000), Reserve1: sdkmath.NewInt(7000),
		FeeBps: 30, LpDenom: types.LPDenom(id), TotalShares: sdkmath.NewInt(5916),
		Creator: authtypes.NewModuleAddress("x").String(), Source: types.POOL_SOURCE_USER, CreatedHeight: 3,
	}
}

func TestGenesisValidate(t *testing.T) {
	require.NoError(t, types.DefaultGenesis().Validate())
	gs := types.GenesisState{Params: types.DefaultParams(), Pools: []types.Pool{validPool(1), validPool(2)}, NextPoolId: 3}
	gs.Pools[1].FeeBps = 100
	require.NoError(t, gs.Validate())

	bad := map[string]func(*types.GenesisState){
		"next id 0":        func(g *types.GenesisState) { g.NextPoolId = 0 },
		"id ≥ next":        func(g *types.GenesisState) { g.NextPoolId = 2 },
		"duplicate id":     func(g *types.GenesisState) { g.Pools[1].Id = 1; g.Pools[1].LpDenom = types.LPDenom(1) },
		"duplicate pair":   func(g *types.GenesisState) { g.Pools[1].FeeBps = 30 },
		"unsorted denoms":  func(g *types.GenesisState) { g.Pools[0].Denom0, g.Pools[0].Denom1 = "bbb", "aaa" },
		"wrong lp denom":   func(g *types.GenesisState) { g.Pools[0].LpDenom = "amm/9" },
		"zero reserve":     func(g *types.GenesisState) { g.Pools[0].Reserve0 = sdkmath.ZeroInt() },
		"shares below min": func(g *types.GenesisState) { g.Pools[0].TotalShares = sdkmath.NewInt(999) },
		"lp as asset":      func(g *types.GenesisState) { g.Pools[0].Denom0 = "amm/7" },
		"no source":        func(g *types.GenesisState) { g.Pools[0].Source = types.POOL_SOURCE_UNSPECIFIED },
		"bad creator":      func(g *types.GenesisState) { g.Pools[0].Creator = "nope" },
		"id 0":             func(g *types.GenesisState) { g.Pools[0].Id = 0; g.Pools[0].LpDenom = types.LPDenom(0) },
	}
	for name, mutate := range bad {
		t.Run(name, func(t *testing.T) {
			g := gs
			g.Pools = append([]types.Pool(nil), gs.Pools...)
			mutate(&g)
			require.Error(t, g.Validate())
		})
	}
}

func TestPoolHelpers(t *testing.T) {
	p := validPool(4)
	require.Equal(t, "amm/4", p.LpDenom)
	require.True(t, types.IsLPDenom(p.LpDenom))
	d0, d1 := types.SortDenoms("zz", "aa")
	require.Equal(t, []string{"aa", "zz"}, []string{d0, d1})
	other, err := p.Other("aaa")
	require.NoError(t, err)
	require.Equal(t, "bbb", other)
	_, err = p.Other("ccc")
	require.ErrorIs(t, err, types.ErrInvalidRoute)
	rIn, rOut, err := p.Reserves("bbb")
	require.NoError(t, err)
	require.Equal(t, []sdkmath.Int{sdkmath.NewInt(7000), sdkmath.NewInt(5000)}, []sdkmath.Int{rIn, rOut})
	p.ApplySwap("bbb", sdkmath.NewInt(10), sdkmath.NewInt(3))
	require.Equal(t, sdkmath.NewInt(4997), p.Reserve0)
	require.Equal(t, sdkmath.NewInt(7010), p.Reserve1)
	md := types.LPMetadata(p)
	require.NoError(t, md.Validate())
	require.Equal(t, "amm/4", md.Base)
	require.Equal(t, uint32(types.LPDecimals), md.DenomUnits[1].Exponent)
}
