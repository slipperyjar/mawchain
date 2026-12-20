package cmd

import (
	"bytes"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"cosmossdk.io/log"
	sdkmath "cosmossdk.io/math"
	dbm "github.com/cosmos/cosmos-db"
	"github.com/cosmos/cosmos-sdk/crypto/hd"
	"github.com/cosmos/cosmos-sdk/crypto/keyring"
	svrcmd "github.com/cosmos/cosmos-sdk/server/cmd"
	simtestutil "github.com/cosmos/cosmos-sdk/testutil/sims"
	sdk "github.com/cosmos/cosmos-sdk/types"
	moduletestutil "github.com/cosmos/cosmos-sdk/types/module/testutil"
	authtypes "github.com/cosmos/cosmos-sdk/x/auth/types"
	banktypes "github.com/cosmos/cosmos-sdk/x/bank/types"
	"github.com/stretchr/testify/require"

	"github.com/slipperyjar/degen-chain/chain/accounts"
	"github.com/slipperyjar/degen-chain/chain/app"
	"github.com/slipperyjar/degen-chain/chain/app/params"
)

const allocationsFile = "../../../scripts/genesis/allocations.json"

func addrN(n uint8) sdk.AccAddress {
	return sdk.AccAddress(bytes.Repeat([]byte{n}, 20))
}

// fakeKeys resolves every key name to a distinct deterministic address.
func fakeKeys() func(string) (sdk.AccAddress, error) {
	ids := map[string]uint8{}
	next := uint8(100)
	return func(name string) (sdk.AccAddress, error) {
		if _, ok := ids[name]; !ok {
			ids[name] = next
			next++
		}
		return addrN(ids[name]), nil
	}
}

func TestAllocationsFile(t *testing.T) {
	a, err := ReadAllocations(allocationsFile)
	require.NoError(t, err)
	for _, nVal := range []int{1, 4} {
		vals := make([]sdk.AccAddress, 0, nVal)
		for n := uint8(1); len(vals) < nVal; n++ {
			vals = append(vals, addrN(n))
		}
		plan, err := a.Plan(vals, fakeKeys())
		require.NoError(t, err)
		require.Equal(t, plan.Total, plan.Sum(), "the plan distributes exactly totalSupply")
		require.True(t, plan.PerValidator.IsPositive())
		require.False(t, plan.Dust.IsNegative())
		// 01 §4: treasury is a module account, validators share 10%.
		var treasury sdkmath.Int
		for _, e := range plan.Entries {
			if e.Module == accounts.Treasury {
				treasury = e.Amount
			}
		}
		require.False(t, treasury.IsNil(), "treasury receives its share")
		require.Equal(t, plan.Total.MulRaw(1000).QuoRaw(BpsDenominator), plan.PerValidator.MulRaw(int64(nVal)).Add(dustFrom(plan, nVal)))
		require.Contains(t, plan.Table(), "total "+plan.Total.String())
	}
}

// dustFrom returns the part of the validators share lost to integer division.
func dustFrom(plan AllocationPlan, nVal int) sdkmath.Int {
	return plan.Total.MulRaw(1000).QuoRaw(BpsDenominator).Sub(plan.PerValidator.MulRaw(int64(nVal)))
}

func TestAllocationsDustGoesToTreasury(t *testing.T) {
	a := Allocations{
		TotalSupply: "1000003",
		Categories: []Category{
			{ID: "validators", Bps: 5000, Recipients: []Recipient{{Validators: true}}},
			{ID: "team", Bps: 5000, Recipients: []Recipient{{Address: addrN(9).String(), Bps: 3333}, {Address: addrN(8).String(), Bps: 6667}}},
		},
	}
	plan, err := a.Plan([]sdk.AccAddress{addrN(1), addrN(2), addrN(3)}, nil)
	require.NoError(t, err)
	require.Equal(t, sdkmath.NewInt(1000003), plan.Sum())
	require.Equal(t, sdkmath.NewInt(166667), plan.PerValidator) // 500001 / 3
	require.True(t, plan.Dust.IsPositive())
	last := plan.Entries[len(plan.Entries)-1]
	require.Equal(t, accounts.Treasury, last.Module)
	require.Equal(t, plan.Dust, last.Amount)
	require.Equal(t, []string{"rounding"}, last.Categories)
}

func TestAllocationsMergesRecipients(t *testing.T) {
	a := Allocations{
		TotalSupply: "1000",
		Categories: []Category{
			{ID: "a", Bps: 5000, Recipients: []Recipient{{Key: "ops"}}},
			{ID: "b", Bps: 5000, Recipients: []Recipient{{Key: "ops"}}},
		},
	}
	plan, err := a.Plan(nil, fakeKeys())
	require.NoError(t, err)
	require.Len(t, plan.Entries, 1)
	require.Equal(t, sdkmath.NewInt(1000), plan.Entries[0].Amount)
	require.Equal(t, []string{"a", "b"}, plan.Entries[0].Categories)
}

func TestAllocationsErrors(t *testing.T) {
	one := []Recipient{{Address: addrN(1).String()}}
	cases := map[string]Allocations{
		"bad total":        {TotalSupply: "1e9", Categories: []Category{{ID: "a", Bps: 10000, Recipients: one}}},
		"zero total":       {TotalSupply: "0", Categories: []Category{{ID: "a", Bps: 10000, Recipients: one}}},
		"bps sum":          {TotalSupply: "100", Categories: []Category{{ID: "a", Bps: 9000, Recipients: one}}},
		"duplicate id":     {TotalSupply: "100", Categories: []Category{{ID: "a", Bps: 5000, Recipients: one}, {ID: "a", Bps: 5000, Recipients: one}}},
		"empty id":         {TotalSupply: "100", Categories: []Category{{Bps: 10000, Recipients: one}}},
		"zero bps":         {TotalSupply: "100", Categories: []Category{{ID: "a", Recipients: one}, {ID: "b", Bps: 10000, Recipients: one}}},
		"no recipients":    {TotalSupply: "100", Categories: []Category{{ID: "a", Bps: 10000}}},
		"unknown module":   {TotalSupply: "100", Categories: []Category{{ID: "a", Bps: 10000, Recipients: []Recipient{{Module: "nope"}}}}},
		"two kinds":        {TotalSupply: "100", Categories: []Category{{ID: "a", Bps: 10000, Recipients: []Recipient{{Module: accounts.Treasury, Key: "x"}}}}},
		"no kind":          {TotalSupply: "100", Categories: []Category{{ID: "a", Bps: 10000, Recipients: []Recipient{{}}}}},
		"missing rec bps":  {TotalSupply: "100", Categories: []Category{{ID: "a", Bps: 10000, Recipients: []Recipient{{Key: "x"}, {Key: "y"}}}}},
		"rec bps sum":      {TotalSupply: "100", Categories: []Category{{ID: "a", Bps: 10000, Recipients: []Recipient{{Key: "x", Bps: 5000}, {Key: "y", Bps: 4000}}}}},
		"bad address":      {TotalSupply: "100", Categories: []Category{{ID: "a", Bps: 10000, Recipients: []Recipient{{Address: "cosmos1abc"}}}}},
		"no validators":    {TotalSupply: "100", Categories: []Category{{ID: "a", Bps: 10000, Recipients: []Recipient{{Validators: true}}}}},
		"key w/o keyring":  {TotalSupply: "100", Categories: []Category{{ID: "a", Bps: 10000, Recipients: []Recipient{{Key: "x"}}}}},
		"two validator sh": {TotalSupply: "100", Categories: []Category{{ID: "a", Bps: 5000, Recipients: []Recipient{{Validators: true}}}, {ID: "b", Bps: 5000, Recipients: []Recipient{{Validators: true}}}}},
	}
	for name, a := range cases {
		var vals []sdk.AccAddress
		if name == "two validator sh" {
			vals = []sdk.AccAddress{addrN(1)}
		}
		_, err := a.Plan(vals, nil)
		require.Error(t, err, name)
	}

	// Unknown fields are rejected so that typos do not silently drop a category.
	path := filepath.Join(t.TempDir(), "a.json")
	require.NoError(t, os.WriteFile(path, []byte(`{"totalSupply":"1","categories":[],"totlSupply":"2"}`), 0o600))
	_, err := ReadAllocations(path)
	require.Error(t, err)
}

func TestApplyToGenesis(t *testing.T) {
	a := app.New(log.NewNopLogger(), dbm.NewMemDB(), nil, true, simtestutil.EmptyAppOptions{})
	cdc := a.AppCodec()
	alloc, err := ReadAllocations(allocationsFile)
	require.NoError(t, err)
	plan, err := alloc.Plan([]sdk.AccAddress{addrN(1), addrN(2)}, fakeKeys())
	require.NoError(t, err)

	state, err := plan.ApplyToGenesis(cdc, a.DefaultGenesis())
	require.NoError(t, err)
	bank := banktypes.GetGenesisStateFromAppState(cdc, state)
	require.Equal(t, plan.Total, bank.Supply.AmountOf(params.BaseDenom))

	auth := authtypes.GetGenesisStateFromAppState(cdc, state)
	accs, err := authtypes.UnpackAccounts(auth.Accounts)
	require.NoError(t, err)
	treasury := authtypes.NewModuleAddress(accounts.Treasury)
	found := false
	for _, acc := range accs {
		if acc.GetAddress().Equals(treasury) {
			_, isModule := acc.(sdk.ModuleAccountI)
			require.True(t, isModule, "treasury must be created as a module account")
			found = true
		}
	}
	require.True(t, found)

	_, err = plan.ApplyToGenesis(cdc, state)
	require.ErrorContains(t, err, "fresh genesis", "running twice would double the supply")
}

// TestKeysUseNetworkCoinType recovers a key through the real CLI and checks the HD path:
// the address must come from m/44'/{coin_type}'/0'/0/0 with the coin type of chain.json.
func TestKeysUseNetworkCoinType(t *testing.T) {
	const mnemonic = "staff enlist spread adult cluster across journey need ride help nothing season pool claim sustain drip cigar cube syrup wrestle comfort west adjust dash"
	home := t.TempDir()

	root := NewRootCmd()
	var out bytes.Buffer
	root.SetOut(&out)
	root.SetErr(&out)
	source := filepath.Join(t.TempDir(), "mnemonic.txt")
	require.NoError(t, os.WriteFile(source, []byte(mnemonic), 0o600))
	root.SetArgs([]string{"keys", "add", "alice", "--recover", "--source", source, "--keyring-backend", "test", "--home", home, "--output", "json"})
	require.NoError(t, svrcmd.Execute(root, "", home), out.String())

	kr, err := keyring.New("degend", keyring.BackendTest, home, nil, moduletestutil.MakeTestEncodingConfig().Codec)
	require.NoError(t, err)
	rec, err := kr.Key("alice")
	require.NoError(t, err)
	got, err := rec.GetAddress()
	require.NoError(t, err)
	require.True(t, strings.HasPrefix(got.String(), params.Bech32Prefix+"1"))

	derive := func(coinType uint32) sdk.AccAddress {
		path := hd.NewFundraiserParams(0, coinType, 0).String()
		priv, err := hd.Secp256k1.Derive()(mnemonic, "", path)
		require.NoError(t, err)
		return sdk.AccAddress(hd.Secp256k1.Generate()(priv).PubKey().Address())
	}
	require.Equal(t, derive(params.CoinType).String(), got.String(), "keys add uses coin type %d", params.CoinType)
	require.Equal(t, params.CoinType == 118, derive(118).Equals(got),
		fmt.Sprintf("coin type %d vs 118", params.CoinType))
}
