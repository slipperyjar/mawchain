package cmd

import (
	"testing"

	"cosmossdk.io/log"
	circuittypes "cosmossdk.io/x/circuit/types"
	dbm "github.com/cosmos/cosmos-db"
	simtestutil "github.com/cosmos/cosmos-sdk/testutil/sims"
	"github.com/stretchr/testify/require"

	"github.com/slipperyjar/degen-chain/chain/app"
)

func TestSetCircuitBreaker(t *testing.T) {
	a := app.New(log.NewNopLogger(), dbm.NewMemDB(), nil, true, simtestutil.EmptyAppOptions{})
	cdc := a.AppCodec()
	addr1, addr2 := addrN(1).String(), addrN(2).String()

	state, err := SetCircuitBreaker(cdc, a.InterfaceRegistry(), a.DefaultGenesis(), addr1)
	require.NoError(t, err)
	state, err = SetCircuitBreaker(cdc, a.InterfaceRegistry(), state, addr2)
	require.NoError(t, err)
	state, err = SetCircuitBreaker(cdc, a.InterfaceRegistry(), state, addr1) // replaces, no duplicate
	require.NoError(t, err)

	var gs circuittypes.GenesisState
	require.NoError(t, cdc.UnmarshalJSON(state[circuittypes.ModuleName], &gs))
	require.Len(t, gs.AccountPermissions, 2)
	want, err := app.CircuitBreakableMsgURLs(a.InterfaceRegistry())
	require.NoError(t, err)
	for _, p := range gs.AccountPermissions {
		require.Equal(t, circuittypes.Permissions_LEVEL_SOME_MSGS, p.Permissions.Level)
		require.Equal(t, want, p.Permissions.LimitTypeUrls)
	}

	_, err = SetCircuitBreaker(cdc, a.InterfaceRegistry(), state, "not-an-address")
	require.Error(t, err)
}
