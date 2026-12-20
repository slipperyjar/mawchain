package app_test

import (
	"bufio"
	"os"
	"slices"
	"strings"
	"testing"

	"cosmossdk.io/log"
	sdkmath "cosmossdk.io/math"
	cmttypes "github.com/cometbft/cometbft/types"
	dbm "github.com/cosmos/cosmos-db"
	simtestutil "github.com/cosmos/cosmos-sdk/testutil/sims"
	sdk "github.com/cosmos/cosmos-sdk/types"
	authtypes "github.com/cosmos/cosmos-sdk/x/auth/types"
	banktypes "github.com/cosmos/cosmos-sdk/x/bank/types"
	govtypes "github.com/cosmos/cosmos-sdk/x/gov/types"
	govv1 "github.com/cosmos/cosmos-sdk/x/gov/types/v1"
	minttypes "github.com/cosmos/cosmos-sdk/x/mint/types"
	slashingtypes "github.com/cosmos/cosmos-sdk/x/slashing/types"
	stakingtypes "github.com/cosmos/cosmos-sdk/x/staking/types"
	"github.com/stretchr/testify/require"

	"github.com/slipperyjar/degen-chain/chain/accounts"
	"github.com/slipperyjar/degen-chain/chain/app"
	"github.com/slipperyjar/degen-chain/chain/app/params"
	"github.com/slipperyjar/degen-chain/chain/testutil/apptesting"
	tokentypes "github.com/slipperyjar/degen-chain/chain/x/token/types"
)

const chainSpec = "../../docs/knowledge/01-chain-spec.md"

// specModuleAccounts parses the table of 01 §2.5 into account → permissions.
func specModuleAccounts(t *testing.T) map[string][]string {
	t.Helper()
	f, err := os.Open(chainSpec)
	require.NoError(t, err)
	defer f.Close()

	out := map[string][]string{}
	inSection := false
	sc := bufio.NewScanner(f)
	for sc.Scan() {
		line := strings.TrimSpace(sc.Text())
		switch {
		case strings.HasPrefix(line, "### §2.5"):
			inSection = true
			continue
		case inSection && (strings.HasPrefix(line, "#") || line == "---"):
			inSection = false
		}
		if !inSection || !strings.HasPrefix(line, "| `") {
			continue
		}
		cells := strings.Split(strings.Trim(line, "|"), "|")
		require.GreaterOrEqual(t, len(cells), 2, line)
		var perms []string
		rights := strings.TrimSpace(cells[1])
		if rights != "—" {
			if i := strings.Index(rights, "("); i >= 0 {
				rights = rights[:i]
			}
			for _, r := range strings.Split(rights, ",") {
				perms = append(perms, strings.ToLower(strings.TrimSpace(r)))
			}
		}
		for _, name := range strings.Split(cells[0], ",") {
			out[strings.Trim(strings.TrimSpace(name), "`")] = perms
		}
	}
	require.NoError(t, sc.Err())
	require.NotEmpty(t, out, "01 §2.5 table not found")
	return out
}

func TestModuleAccountsMatchSpec(t *testing.T) {
	spec := specModuleAccounts(t)
	maccs := app.GetMaccPerms()

	protocol := map[string][]string{}
	for _, p := range accounts.Protocol() {
		protocol[p.Account] = p.Permissions
	}
	require.Len(t, protocol, len(spec))
	for name, perms := range spec {
		got, ok := protocol[name]
		require.Truef(t, ok, "account %q of 01 §2.5 is missing in accounts.Protocol", name)
		require.ElementsMatchf(t, perms, got, "permissions of %q", name)
		require.ElementsMatchf(t, perms, maccs[name], "app registers %q with other permissions", name)
	}
	// Standard accounts are registered too.
	for _, name := range []string{authtypes.FeeCollectorName, "distribution", minttypes.ModuleName,
		stakingtypes.BondedPoolName, stakingtypes.NotBondedPoolName, govtypes.ModuleName, "transfer", "nft"} {
		require.Contains(t, maccs, name)
	}
}

func TestBlockedAddresses(t *testing.T) {
	blocked := app.BlockedAddresses()
	for name := range app.GetMaccPerms() {
		if name == govtypes.ModuleName {
			require.NotContains(t, blocked, name, "gov receives deposits")
			continue
		}
		require.Truef(t, blocked[name], "module account %q must not receive MsgSend", name)
	}
}

func TestApplyNetworkGenesis(t *testing.T) {
	a := app.New(log.NewNopLogger(), dbm.NewMemDB(), nil, true, simtestutil.EmptyAppOptions{})
	cdc := a.AppCodec()
	gs, err := app.ApplyNetworkGenesis(cdc, a.DefaultGenesis())
	require.NoError(t, err)

	var staking stakingtypes.GenesisState
	require.NoError(t, cdc.UnmarshalJSON(gs[stakingtypes.ModuleName], &staking))
	require.Equal(t, params.BaseDenom, staking.Params.BondDenom)
	require.Equal(t, uint32(50), staking.Params.MaxValidators)
	require.Equal(t, app.UnbondingTime, staking.Params.UnbondingTime)

	var mint minttypes.GenesisState
	require.NoError(t, cdc.UnmarshalJSON(gs[minttypes.ModuleName], &mint))
	five := sdkmath.LegacyMustNewDecFromStr("0.05")
	require.Equal(t, params.BaseDenom, mint.Params.MintDenom)
	require.True(t, mint.Minter.Inflation.Equal(five))
	require.True(t, mint.Params.InflationMin.Equal(five))
	require.True(t, mint.Params.InflationMax.Equal(five))
	require.True(t, mint.Params.InflationRateChange.IsZero())
	require.Equal(t, uint64(31_557_600), mint.Params.BlocksPerYear)

	var slashing slashingtypes.GenesisState
	require.NoError(t, cdc.UnmarshalJSON(gs[slashingtypes.ModuleName], &slashing))
	require.Equal(t, int64(10_000), slashing.Params.SignedBlocksWindow)
	require.True(t, slashing.Params.MinSignedPerWindow.Equal(sdkmath.LegacyMustNewDecFromStr("0.5")))
	require.Equal(t, app.DowntimeJailDuration, slashing.Params.DowntimeJailDuration)
	require.True(t, slashing.Params.SlashFractionDoubleSign.Equal(sdkmath.LegacyMustNewDecFromStr("0.05")))
	require.True(t, slashing.Params.SlashFractionDowntime.Equal(sdkmath.LegacyMustNewDecFromStr("0.0001")))

	var gov govv1.GenesisState
	require.NoError(t, cdc.UnmarshalJSON(gs[govtypes.ModuleName], &gov))
	require.Equal(t, app.VotingPeriod, *gov.Params.VotingPeriod)
	require.Equal(t, app.ExpeditedVotingPeriod, *gov.Params.ExpeditedVotingPeriod)
	require.Equal(t, sdk.NewCoins(sdk.NewCoin(params.BaseDenom, tokentypes.DisplayToBase(1_000))), sdk.NewCoins(gov.Params.MinDeposit...))

	var bank banktypes.GenesisState
	require.NoError(t, cdc.UnmarshalJSON(gs[banktypes.ModuleName], &bank))
	require.Len(t, bank.DenomMetadata, 1)
	native := bank.DenomMetadata[0]
	require.Equal(t, params.BaseDenom, native.Base)
	require.Equal(t, params.DisplayDenom, native.Display)
	require.Equal(t, params.DenomExponent, native.DenomUnits[1].Exponent)

	var token tokentypes.GenesisState
	require.NoError(t, cdc.UnmarshalJSON(gs[tokentypes.ModuleName], &token))
	require.Equal(t, tokentypes.DefaultParams(), token.Params)

	// Idempotent: applying twice changes nothing (no duplicated denom metadata).
	again, err := app.ApplyNetworkGenesis(cdc, gs)
	require.NoError(t, err)
	require.Equal(t, gs, again)
}

func TestBech32AndDenomFromParams(t *testing.T) {
	cfg := sdk.GetConfig()
	require.Equal(t, params.Bech32Prefix, cfg.GetBech32AccountAddrPrefix())
	require.Equal(t, params.Bech32Prefix+"valoper", cfg.GetBech32ValidatorAddrPrefix())
	require.Equal(t, params.Bech32Prefix+"valcons", cfg.GetBech32ConsensusAddrPrefix())
	require.Equal(t, params.CoinType, cfg.GetCoinType())
	require.Equal(t, params.BaseDenom, sdk.DefaultBondDenom)
	require.True(t, strings.HasPrefix(sdk.AccAddress(make([]byte, 20)).String(), params.Bech32Prefix+"1"))
}

// TestNativeTransferTx is an end-to-end smoke test of the app: a signed MsgSend through ante
// handlers, fees to the fee collector, balances updated.
func TestNativeTransferTx(t *testing.T) {
	a := apptesting.Setup(t, 2)
	alice, bob := a.Accounts[0], a.Accounts[1]
	amount := sdk.NewCoins(sdk.NewCoin(params.BaseDenom, sdkmath.NewInt(123_456)))
	before := a.Balance(bob.Address, params.BaseDenom)
	res := a.DeliverTx(alice, 200_000, banktypes.NewMsgSend(alice.Address, bob.Address, amount))
	require.Equal(t, uint32(0), res.Code, res.Log)
	require.Equal(t, before.AddRaw(123_456), a.Balance(bob.Address, params.BaseDenom))

	// MsgSend into a protocol module account (e.g. the treasury) is refused.
	treasury := authtypes.NewModuleAddress(accounts.Treasury)
	res = a.DeliverTx(alice, 200_000, banktypes.NewMsgSend(alice.Address, treasury, amount))
	require.NotEqual(t, uint32(0), res.Code)
	require.Contains(t, res.Log, "not allowed to receive funds")
}

func TestOrderedModules(t *testing.T) {
	a := apptesting.Setup(t, 1)
	names := a.ModuleManager.ModuleNames()
	for _, m := range []string{"auth", "bank", "staking", "slashing", "distribution", "mint", "gov",
		"upgrade", "evidence", "feegrant", "authz", "consensus", "genutil", "ibc", "transfer", tokentypes.ModuleName,
		"amm", "launchpad", "nft", "nftlaunch", "nftmarket", "names", "bridge"} {
		require.Truef(t, slices.Contains(names, m), "module %q is not registered", m)
	}
	require.NoError(t, a.TokenKeeper.CheckSupplyInvariant(a.Ctx()))
	// Invariants of the P02, P03 and P14 modules are registered (crisis is not wired; tests run them).
	invariants := a.InvariantNames()
	for _, r := range []string{"token/supply", "nftlaunch/proceeds", "nftlaunch/supply", "nftmarket/offer-escrow", "nftmarket/nft-escrow", "names/index",
		"amm/pools", "amm/reserves", "amm/shares", "launchpad/curves", "launchpad/token-balance", "launchpad/quote-balance",
		"bridge/supply", "bridge/window", "bridge/outbound-index"} {
		require.Contains(t, invariants, r)
	}
	a.CheckInvariants()
}

// TestApplyConsensusParams: `degend init` replaces CometBFT's unlimited block gas and 21 MB blocks
// with the P19 limits, and evidence expires with the unbonding period.
func TestApplyConsensusParams(t *testing.T) {
	p := cmttypes.DefaultConsensusParams()
	require.EqualValues(t, -1, p.Block.MaxGas, "CometBFT default: no block gas limit")
	require.NoError(t, app.ApplyConsensusParams(p))
	require.Equal(t, app.BlockMaxGas, p.Block.MaxGas)
	require.Equal(t, app.BlockMaxBytes, p.Block.MaxBytes)
	require.Equal(t, app.UnbondingTime, p.Evidence.MaxAgeDuration)
	require.EqualValues(t, 86_400, p.Evidence.MaxAgeNumBlocks)
	require.LessOrEqual(t, p.Evidence.MaxBytes, p.Block.MaxBytes)
	require.NoError(t, p.ValidateBasic())
}
