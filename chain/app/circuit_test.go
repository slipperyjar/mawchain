package app_test

import (
	"strings"
	"testing"
	"time"

	sdkmath "cosmossdk.io/math"
	circuittypes "cosmossdk.io/x/circuit/types"
	sdk "github.com/cosmos/cosmos-sdk/types"
	"github.com/cosmos/cosmos-sdk/x/authz"
	banktypes "github.com/cosmos/cosmos-sdk/x/bank/types"
	"github.com/stretchr/testify/require"

	"github.com/slipperyjar/degen-chain/chain/app"
	"github.com/slipperyjar/degen-chain/chain/app/params"
	"github.com/slipperyjar/degen-chain/chain/testutil/apptesting"
	tokentypes "github.com/slipperyjar/degen-chain/chain/x/token/types"
)

func TestCircuitBreakableMsgURLs(t *testing.T) {
	a := apptesting.Setup(t, 1)
	urls, err := app.CircuitBreakableMsgURLs(a.InterfaceRegistry())
	require.NoError(t, err)
	for _, want := range []string{
		"/degen.amm.v1.MsgSwapExactIn", "/degen.launchpad.v1.MsgBuy", "/degen.bridge.v1.MsgBridgeOut",
		"/degen.nftmarket.v1.MsgBuy", "/degen.names.v1.MsgRegister", "/degen.token.v1.MsgUpdateMetadata",
		"/degen.bridge.v1.MsgUnpause",
	} {
		require.Contains(t, urls, want)
	}
	require.NotContains(t, urls, "/degen.bridge.v1.MsgPause", "the guardian pause stays available")
	for _, u := range urls {
		require.True(t, strings.HasPrefix(u, "/degen."), u)
		for _, gov := range []string{"MsgUpdateParams", "MsgUpdateBridgeParams", "MsgRegisterExternal"} {
			require.False(t, strings.HasSuffix(u, "."+gov), "%s must stay with governance", u)
		}
	}
}

// TestCircuitBreaker trips a module message with a breaker account and checks that it is refused
// on its own and inside authz.MsgExec, that other messages still work, and that a reset restores it.
func TestCircuitBreaker(t *testing.T) {
	a := apptesting.Setup(t, 3)
	breaker, alice, bob := a.Accounts[0], a.Accounts[1], a.Accounts[2]
	urls, err := app.CircuitBreakableMsgURLs(a.InterfaceRegistry())
	require.NoError(t, err)
	require.NoError(t, a.CircuitBreakerKeeper.Permissions.Set(a.Ctx(), breaker.Address, circuittypes.Permissions{
		Level: circuittypes.Permissions_LEVEL_SOME_MSGS, LimitTypeUrls: urls,
	}))

	const createURL = "/degen.token.v1.MsgCreateToken"
	create := func(salt byte) *tokentypes.MsgCreateToken {
		var s [tokentypes.SaltLength]byte
		s[0] = salt
		return &tokentypes.MsgCreateToken{
			Creator: alice.Address.String(), Salt: s[:], Symbol: "CIRC", Name: "Circuit test",
			Decimals: 6, InitialSupply: sdkmath.NewInt(1_000_000),
		}
	}

	// A breaker account cannot touch governance messages.
	res := a.DeliverTx(breaker, 300_000, &circuittypes.MsgTripCircuitBreaker{
		Authority: breaker.Address.String(), MsgTypeUrls: []string{"/degen.token.v1.MsgUpdateParams"},
	})
	require.NotEqual(t, uint32(0), res.Code)

	res = a.DeliverTx(breaker, 300_000, &circuittypes.MsgTripCircuitBreaker{
		Authority: breaker.Address.String(), MsgTypeUrls: []string{createURL},
	})
	require.Equal(t, uint32(0), res.Code, res.Log)

	res = a.DeliverTx(alice, 400_000, create(1))
	require.NotEqual(t, uint32(0), res.Code)
	require.Contains(t, res.Log, "not allowed")

	// Nested in authz.MsgExec: bob executes alice's message under a generic grant.
	grant, err := authz.NewMsgGrant(alice.Address, bob.Address,
		authz.NewGenericAuthorization(createURL), ptr(a.Now().Add(time.Hour)))
	require.NoError(t, err)
	res = a.DeliverTx(alice, 300_000, grant)
	require.Equal(t, uint32(0), res.Code, res.Log)
	exec := authz.NewMsgExec(bob.Address, []sdk.Msg{create(2)})
	res = a.DeliverTx(bob, 500_000, &exec)
	require.NotEqual(t, uint32(0), res.Code)
	require.Contains(t, res.Log, "circuit breaker disables execution")

	// Other messages keep working while the breaker is tripped.
	send := banktypes.NewMsgSend(alice.Address, bob.Address,
		sdk.NewCoins(sdk.NewCoin(params.BaseDenom, sdkmath.NewInt(1))))
	res = a.DeliverTx(alice, 200_000, send)
	require.Equal(t, uint32(0), res.Code, res.Log)

	res = a.DeliverTx(breaker, 300_000, &circuittypes.MsgResetCircuitBreaker{
		Authority: breaker.Address.String(), MsgTypeUrls: []string{createURL},
	})
	require.Equal(t, uint32(0), res.Code, res.Log)
	res = a.DeliverTx(alice, 400_000, create(3))
	require.Equal(t, uint32(0), res.Code, res.Log)
}

func ptr[T any](v T) *T { return &v }
