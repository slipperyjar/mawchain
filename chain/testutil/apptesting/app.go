// Package apptesting runs the real degend App in-process for integration tests:
// genesis with the network parameters of 01 §4, one validator, funded test accounts,
// direct keeper/msg-server access and full signed-tx delivery through FinalizeBlock.
package apptesting

import (
	"encoding/json"
	"math/rand"
	"testing"
	"time"

	"cosmossdk.io/log"
	sdkmath "cosmossdk.io/math"
	abci "github.com/cometbft/cometbft/abci/types"
	cmtproto "github.com/cometbft/cometbft/proto/tendermint/types"
	cmttypes "github.com/cometbft/cometbft/types"
	dbm "github.com/cosmos/cosmos-db"
	"github.com/cosmos/cosmos-sdk/baseapp"
	"github.com/cosmos/cosmos-sdk/crypto/keys/secp256k1"
	cryptotypes "github.com/cosmos/cosmos-sdk/crypto/types"
	"github.com/cosmos/cosmos-sdk/testutil/mock"
	simtestutil "github.com/cosmos/cosmos-sdk/testutil/sims"
	sdk "github.com/cosmos/cosmos-sdk/types"
	authtypes "github.com/cosmos/cosmos-sdk/x/auth/types"
	banktypes "github.com/cosmos/cosmos-sdk/x/bank/types"
	"github.com/stretchr/testify/require"

	"github.com/slipperyjar/degen-chain/chain/app"
	"github.com/slipperyjar/degen-chain/chain/app/params"
	"github.com/slipperyjar/degen-chain/chain/invariants"
	tokentypes "github.com/slipperyjar/degen-chain/chain/x/token/types"
)

// InitialBalanceDisplay is the native balance of every test account, in display units.
const InitialBalanceDisplay = 1_000_000

// GasPrice is the fee rate used by DeliverTx (the network default minimum gas price).
var GasPrice = sdk.NewDecCoinFromDec(params.BaseDenom, sdkmath.LegacyMustNewDecFromStr("0.01"))

// Account is a funded test account (TEST ONLY key, random per run).
type Account struct {
	PrivKey cryptotypes.PrivKey
	Address sdk.AccAddress
}

// TestApp is an in-process degend app.
type TestApp struct {
	*app.App
	t        testing.TB
	Accounts []Account
	time     time.Time
}

// Setup starts an app at height 1 with nAccounts funded accounts.
func Setup(t testing.TB, nAccounts int) *TestApp {
	t.Helper()
	a := app.New(log.NewNopLogger(), dbm.NewMemDB(), nil, true, simtestutil.EmptyAppOptions{},
		baseapp.SetChainID(params.ChainIDLocal))

	privVal := mock.NewPV()
	pubKey, err := privVal.GetPubKey()
	require.NoError(t, err)
	valSet := cmttypes.NewValidatorSet([]*cmttypes.Validator{cmttypes.NewValidator(pubKey, 1)})

	accs := make([]Account, nAccounts+1) // the extra account owns the validator delegation
	genAccs := make([]authtypes.GenesisAccount, 0, len(accs))
	balances := make([]banktypes.Balance, 0, len(accs))
	coins := sdk.NewCoins(sdk.NewCoin(params.BaseDenom, tokentypes.DisplayToBase(InitialBalanceDisplay)))
	for i := range accs {
		pk := secp256k1.GenPrivKey()
		addr := sdk.AccAddress(pk.PubKey().Address())
		accs[i] = Account{PrivKey: pk, Address: addr}
		genAccs = append(genAccs, authtypes.NewBaseAccount(addr, pk.PubKey(), uint64(i), 0))
		balances = append(balances, banktypes.Balance{Address: addr.String(), Coins: coins})
	}

	genesis, err := app.ApplyNetworkGenesis(a.AppCodec(), a.DefaultGenesis())
	require.NoError(t, err)
	genesis, err = simtestutil.GenesisStateWithValSet(a.AppCodec(), genesis, valSet, genAccs, balances...)
	require.NoError(t, err)
	stateBytes, err := json.Marshal(genesis)
	require.NoError(t, err)

	start := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	_, err = a.InitChain(&abci.RequestInitChain{
		ChainId:         params.ChainIDLocal,
		Validators:      []abci.ValidatorUpdate{},
		ConsensusParams: simtestutil.DefaultConsensusParams,
		AppStateBytes:   stateBytes,
		InitialHeight:   1,
		Time:            start,
	})
	require.NoError(t, err)

	ta := &TestApp{App: a, t: t, Accounts: accs[1:], time: start}
	ta.NextBlock()
	return ta
}

// Ctx returns an uncached context at the next height: writes go straight to the committed
// store, which is what keeper-level tests want.
func (a *TestApp) Ctx() sdk.Context {
	return a.NewUncachedContext(false, cmtproto.Header{
		ChainID: params.ChainIDLocal,
		Height:  a.LastBlockHeight() + 1,
		Time:    a.time,
	})
}

// NextBlock finalizes and commits an empty block one second later.
func (a *TestApp) NextBlock() {
	a.t.Helper()
	a.deliver(nil)
}

// DeliverTx signs msgs with signer, delivers them in a new block and returns the tx result.
func (a *TestApp) DeliverTx(signer Account, gas uint64, msgs ...sdk.Msg) *abci.ExecTxResult {
	a.t.Helper()
	acc := a.AuthKeeper.GetAccount(a.Ctx(), signer.Address)
	require.NotNil(a.t, acc, "signer account must exist")
	fee := sdk.NewCoins(sdk.NewCoin(params.BaseDenom, TxFee(gas)))
	entropy := rand.New(rand.NewSource(1)) //nolint:gosec // deterministic test-only signing entropy
	tx, err := simtestutil.GenSignedMockTx(
		entropy, a.TxConfig(), msgs, fee, gas, params.ChainIDLocal,
		[]uint64{acc.GetAccountNumber()}, []uint64{acc.GetSequence()}, signer.PrivKey,
	)
	require.NoError(a.t, err)
	bz, err := a.TxConfig().TxEncoder()(tx)
	require.NoError(a.t, err)
	res := a.deliver([][]byte{bz})
	require.Len(a.t, res.TxResults, 1)
	return res.TxResults[0]
}

// TxFee is the fee DeliverTx pays for gas: gas × GasPrice, rounded up.
func TxFee(gas uint64) sdkmath.Int {
	return GasPrice.Amount.MulInt(sdkmath.NewIntFromUint64(gas)).Ceil().TruncateInt()
}

func (a *TestApp) deliver(txs [][]byte) *abci.ResponseFinalizeBlock {
	a.time = a.time.Add(time.Second)
	res, err := a.FinalizeBlock(&abci.RequestFinalizeBlock{
		Height: a.LastBlockHeight() + 1,
		Time:   a.time,
		Txs:    txs,
	})
	require.NoError(a.t, err)
	_, err = a.Commit()
	require.NoError(a.t, err)
	return res
}

// Balance returns the balance of addr in denom.
func (a *TestApp) Balance(addr sdk.AccAddress, denom string) sdkmath.Int {
	return a.BankKeeper.GetBalance(a.Ctx(), addr, denom).Amount
}

// ModuleBalance returns the balance of a module account in denom.
func (a *TestApp) ModuleBalance(module, denom string) sdkmath.Int {
	return a.Balance(authtypes.NewModuleAddress(module), denom)
}

// Now returns the time of the last committed block; Ctx and the next block build on it.
func (a *TestApp) Now() time.Time { return a.time }

// AdvanceTime moves the chain clock forward by d without producing a block: the next
// block (and Ctx) is d later than the last one. EndBlockers run on the next block.
func (a *TestApp) AdvanceTime(d time.Duration) {
	a.t.Helper()
	require.GreaterOrEqual(a.t, d, time.Duration(0), "time only moves forward")
	a.time = a.time.Add(d)
}

// Invariants returns the invariants of every app module that provides some.
func (a *TestApp) Invariants() []invariants.Invariant {
	var all []invariants.Invariant
	for _, name := range a.ModuleManager.ModuleNames() {
		if m, ok := a.ModuleManager.Modules[name].(invariants.Provider); ok {
			all = append(all, m.Invariants()...)
		}
	}
	return all
}

// CheckInvariants runs every module invariant against committed state and fails the test on
// the first broken one.
func (a *TestApp) CheckInvariants() {
	a.t.Helper()
	all := a.Invariants()
	require.NotEmpty(a.t, all, "no invariants registered")
	require.NoError(a.t, invariants.Run(a.Ctx(), all))
}

// InvariantNames lists the registered invariant routes (module/name).
func (a *TestApp) InvariantNames() []string {
	var out []string
	for _, inv := range a.Invariants() {
		out = append(out, inv.Route())
	}
	return out
}
