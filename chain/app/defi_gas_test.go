package app_test

import (
	"fmt"
	"strings"
	"testing"

	sdkmath "cosmossdk.io/math"
	sdk "github.com/cosmos/cosmos-sdk/types"
	"github.com/stretchr/testify/require"

	"github.com/slipperyjar/degen-chain/chain/app/params"
	"github.com/slipperyjar/degen-chain/chain/testutil/apptesting"
	ammtypes "github.com/slipperyjar/degen-chain/chain/x/amm/types"
	lptypes "github.com/slipperyjar/degen-chain/chain/x/launchpad/types"
	tokentypes "github.com/slipperyjar/degen-chain/chain/x/token/types"
)

// gasCeilings are the limits the SDK may rely on for its gas cache (P05): a tx above its ceiling
// fails this test, so a gas regression is noticed before clients run out of gas. Measured values
// are logged and recorded in DECISIONS.md (P02).
var gasCeilings = map[string]int64{
	"launchpad.MsgCreate":           250_000,
	"launchpad.MsgCreate+dev buy":   300_000,
	"launchpad.MsgBuy":              150_000,
	"launchpad.MsgSell":             150_000,
	"launchpad.MsgBuy (graduation)": 400_000,
	"launchpad.MsgClaimCreatorFees": 100_000,
	"amm.MsgCreatePool":             250_000,
	"amm.MsgAddLiquidity":           150_000,
	"amm.MsgRemoveLiquidity":        150_000,
	"amm.MsgSwapExactIn (1 hop)":    150_000,
	"amm.MsgSwapExactIn (3 hops)":   250_000,
	"amm.MsgSwapExactOut (1 hop)":   150_000,
	"amm.MsgSwapExactOut (3 hops)":  250_000,
}

// TestDeFiGas measures the gas of every x/amm and x/launchpad message through DeliverTx.
func TestDeFiGas(t *testing.T) {
	a := apptesting.Setup(t, 3)
	native := params.BaseDenom
	alice, bob := a.Accounts[0], a.Accounts[1]
	lp, err := a.LaunchpadKeeper.GetParams(a.Ctx())
	require.NoError(t, err)
	const limit = 2_000_000
	var order []string
	used := map[string]int64{}
	measure := func(name string, signer apptesting.Account, msg sdk.Msg) {
		t.Helper()
		res := deliverOK(t, a, signer, limit, msg)
		used[name] = res.GasUsed
		order = append(order, name)
	}

	// Launchpad.
	salt := grindSalt(t, alice.Address, lp.RequiredTaSuffix, 1)
	measure("launchpad.MsgCreate", alice, &lptypes.MsgCreate{
		Creator: alice.Address.String(), Salt: salt[:], Symbol: "GAS", Name: "Gas coin",
		DevBuyQuote: sdkmath.ZeroInt(), MinTokensOut: sdkmath.ZeroInt(),
	})
	ta := tokentypes.TAString(tokentypes.DeriveTA(alice.Address, salt))
	salt2 := grindSalt(t, alice.Address, lp.RequiredTaSuffix, 2)
	measure("launchpad.MsgCreate+dev buy", alice, &lptypes.MsgCreate{
		Creator: alice.Address.String(), Salt: salt2[:], Symbol: "GAS2", Name: "Gas coin 2",
		DevBuyQuote: tokentypes.DisplayToBase(100), MinTokensOut: sdkmath.ZeroInt(),
	})
	measure("launchpad.MsgBuy", bob, &lptypes.MsgBuy{Buyer: bob.Address.String(), Ta: ta, QuoteIn: tokentypes.DisplayToBase(500), MinTokensOut: sdkmath.ZeroInt()})
	measure("launchpad.MsgSell", bob, &lptypes.MsgSell{Seller: bob.Address.String(), Ta: ta, TokensIn: lptypes.Tokens(1_000_000), MinQuoteOut: sdkmath.ZeroInt()})
	measure("launchpad.MsgBuy (graduation)", bob, &lptypes.MsgBuy{Buyer: bob.Address.String(), Ta: ta, QuoteIn: tokentypes.DisplayToBase(20_000), MinTokensOut: sdkmath.ZeroInt()})
	measure("launchpad.MsgClaimCreatorFees", alice, &lptypes.MsgClaimCreatorFees{Creator: alice.Address.String(), Ta: ta})

	// AMM: three standard tokens and the route native → A → B → C.
	denoms := make([]string, 3)
	for i := range denoms {
		s := make([]byte, tokentypes.SaltLength)
		s[0] = byte(100 + i)
		res := deliverOK(t, a, alice, limit, &tokentypes.MsgCreateToken{
			Creator: alice.Address.String(), Salt: s, Symbol: fmt.Sprintf("HOP%d", i), Name: fmt.Sprintf("Hop %d", i),
			Decimals: 6, InitialSupply: lptypes.Tokens(1_000_000_000),
		})
		ev := typedEvents[*tokentypes.EventTokenCreated](t, res.Events)
		require.Len(t, ev, 1)
		denoms[i] = ev[0].Denom
	}
	big := lptypes.Tokens(10_000_000)
	measure("amm.MsgCreatePool", alice, &ammtypes.MsgCreatePool{
		Creator: alice.Address.String(), DenomA: native, AmountA: tokentypes.DisplayToBase(10_000), DenomB: denoms[0], AmountB: big, FeeBps: 30,
	})
	deliverOK(t, a, alice, limit, &ammtypes.MsgCreatePool{Creator: alice.Address.String(), DenomA: denoms[0], AmountA: big, DenomB: denoms[1], AmountB: big, FeeBps: 30})
	deliverOK(t, a, alice, limit, &ammtypes.MsgCreatePool{Creator: alice.Address.String(), DenomA: denoms[1], AmountA: big, DenomB: denoms[2], AmountB: big, FeeBps: 100})
	p1, err := a.AMMKeeper.GetPoolByPair(a.Ctx(), native, denoms[0], 30)
	require.NoError(t, err)
	p2, err := a.AMMKeeper.GetPoolByPair(a.Ctx(), denoms[0], denoms[1], 30)
	require.NoError(t, err)
	p3, err := a.AMMKeeper.GetPoolByPair(a.Ctx(), denoms[1], denoms[2], 100)
	require.NoError(t, err)
	measure("amm.MsgAddLiquidity", alice, &ammtypes.MsgAddLiquidity{
		Sender: alice.Address.String(), PoolId: p1.Id, MaxA: tokentypes.DisplayToBase(100), MaxB: big, MinShares: sdkmath.ZeroInt(),
	})
	measure("amm.MsgRemoveLiquidity", alice, &ammtypes.MsgRemoveLiquidity{
		Sender: alice.Address.String(), PoolId: p1.Id, Shares: sdkmath.NewInt(1_000_000), MinA: sdkmath.ZeroInt(), MinB: sdkmath.ZeroInt(),
	})
	one := []ammtypes.SwapRoute{{PoolId: p1.Id, DenomOut: denoms[0]}}
	three := []ammtypes.SwapRoute{{PoolId: p1.Id, DenomOut: denoms[0]}, {PoolId: p2.Id, DenomOut: denoms[1]}, {PoolId: p3.Id, DenomOut: denoms[2]}}
	measure("amm.MsgSwapExactIn (1 hop)", bob, &ammtypes.MsgSwapExactIn{
		Sender: bob.Address.String(), Routes: one, TokenIn: sdk.NewCoin(native, tokentypes.DisplayToBase(10)), MinAmountOut: sdkmath.OneInt(),
	})
	measure("amm.MsgSwapExactIn (3 hops)", bob, &ammtypes.MsgSwapExactIn{
		Sender: bob.Address.String(), Routes: three, TokenIn: sdk.NewCoin(native, tokentypes.DisplayToBase(10)), MinAmountOut: sdkmath.OneInt(),
	})
	measure("amm.MsgSwapExactOut (1 hop)", bob, &ammtypes.MsgSwapExactOut{
		Sender: bob.Address.String(), Routes: one, TokenOut: sdk.NewCoin(denoms[0], lptypes.Tokens(1_000)), MaxAmountIn: tokentypes.DisplayToBase(100),
	})
	measure("amm.MsgSwapExactOut (3 hops)", bob, &ammtypes.MsgSwapExactOut{
		Sender: bob.Address.String(), Routes: three, TokenOut: sdk.NewCoin(denoms[2], lptypes.Tokens(1_000)), MaxAmountIn: tokentypes.DisplayToBase(100),
	})

	var report strings.Builder
	report.WriteString("\n| Message | Gas used | Ceiling |\n|---|---|---|\n")
	for _, name := range order {
		fmt.Fprintf(&report, "| `%s` | %d | %d |\n", name, used[name], gasCeilings[name])
	}
	t.Log(report.String())
	require.Len(t, order, len(gasCeilings))
	for _, name := range order {
		ceiling, ok := gasCeilings[name]
		require.True(t, ok, "no ceiling for %s", name)
		require.LessOrEqual(t, used[name], ceiling, "%s uses more gas than its ceiling", name)
	}
	require.NoError(t, a.App.CheckInvariants(a.Ctx()))
}
