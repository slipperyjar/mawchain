package keeper_test

import (
	"crypto/ed25519"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"testing"

	sdkmath "cosmossdk.io/math"
	abci "github.com/cometbft/cometbft/abci/types"
	"github.com/cosmos/btcutil/base58"
	sdk "github.com/cosmos/cosmos-sdk/types"
	authtypes "github.com/cosmos/cosmos-sdk/x/auth/types"
	govtypes "github.com/cosmos/cosmos-sdk/x/gov/types"
	"github.com/cosmos/gogoproto/proto"
	"github.com/decred/dcrd/dcrec/secp256k1/v4"
	"github.com/stretchr/testify/require"

	"github.com/slipperyjar/degen-chain/chain/testutil/apptesting"
	"github.com/slipperyjar/degen-chain/chain/x/bridge/keeper"
	"github.com/slipperyjar/degen-chain/chain/x/bridge/types"
	tokentypes "github.com/slipperyjar/degen-chain/chain/x/token/types"
)

// Test networks of the fixture: an EVM chain and a Solana chain with one native and one token
// asset each. Contract and program addresses are fixed TEST ONLY values.
const (
	evmChain = "base-sepolia"
	solChain = "solana-devnet"
	evmID    = uint64(84532)
)

var (
	evmBridge  = types.EVMChecksum(seqBytes(0xb0, 20))
	evmUSDC    = types.EVMChecksum(seqBytes(0x10, 20))
	solProgram = base58.Encode(seqBytes(0x40, 32))
	solUSDC    = base58.Encode(seqBytes(0x60, 32))
)

func seqBytes(start byte, n int) []byte {
	out := make([]byte, n)
	for i := range out {
		out[i] = start + byte(i)
	}
	return out
}

// attesterKeys are the external release keys of one attester (TEST ONLY, derived from a label).
type attesterKeys struct {
	evm *secp256k1.PrivateKey
	sol ed25519.PrivateKey
}

func newAttesterKeys(label string) attesterKeys {
	seed := sha256.Sum256([]byte("TEST ONLY bridge attester " + label))
	solSeed := sha256.Sum256(append(seed[:], 's'))
	return attesterKeys{evm: secp256k1.PrivKeyFromBytes(seed[:]), sol: ed25519.NewKeyFromSeed(solSeed[:])}
}

func (k attesterKeys) evmAddr() string {
	return types.EVMChecksum(types.EVMAddressFromPubKey(k.evm.PubKey()))
}

func (k attesterKeys) solAddr() string {
	return base58.Encode(k.sol.Public().(ed25519.PublicKey))
}

type fixture struct {
	*apptesting.TestApp
	msg       types.MsgServer
	query     types.QueryServer
	gov       string
	attesters []apptesting.Account
	keys      []attesterKeys
	guardian  apptesting.Account
	users     []apptesting.Account
}

// setup starts an app with 3 attesters (threshold 2), a guardian and nUsers funded users, and
// registers the four test assets with the given limits.
func setup(t testing.TB, nUsers int) *fixture {
	t.Helper()
	a := apptesting.Setup(t, 4+nUsers)
	f := &fixture{
		TestApp:   a,
		msg:       keeper.NewMsgServerImpl(a.BridgeKeeper),
		query:     keeper.NewQueryServerImpl(a.BridgeKeeper),
		gov:       authtypes.NewModuleAddress(govtypes.ModuleName).String(),
		attesters: a.Accounts[:3],
		guardian:  a.Accounts[3],
		users:     a.Accounts[4:],
	}
	for i := range f.attesters {
		f.keys = append(f.keys, newAttesterKeys(fmt.Sprint(i)))
	}
	_, err := f.msg.UpdateBridgeParams(f.Ctx(), &types.MsgUpdateBridgeParams{Authority: f.gov, Params: f.params()})
	require.NoError(t, err)
	return f
}

func display(n int64, decimals int) sdkmath.Int {
	return sdkmath.NewInt(n).Mul(sdkmath.NewIntWithDecimal(1, decimals))
}

func (f *fixture) params() types.Params {
	p := types.Params{Threshold: 2, Guardian: f.guardian.Address.String()}
	for i, acc := range f.attesters {
		p.Attesters = append(p.Attesters, types.Attester{
			Operator: acc.Address.String(), EvmSigner: f.keys[i].evmAddr(), SolanaSigner: f.keys[i].solAddr(),
		})
	}
	p.Chains = []types.ChainConfig{
		{Id: evmChain, Kind: types.CHAIN_KIND_EVM, Confirmations: 12, Enabled: true, EvmChainId: evmID, BridgeAddress: evmBridge},
		{Id: solChain, Kind: types.CHAIN_KIND_SOLANA, Enabled: true, BridgeAddress: solProgram},
	}
	p.Assets = []types.Asset{
		asset(evmChain, types.EVMNativeAsset, "ETH", "Ether (Base Sepolia)", 18, display(1, 15), display(10, 18), display(50, 18)),
		asset(evmChain, evmUSDC, "USDC", "Test USDC (Base Sepolia)", 6, display(1, 6), display(10_000, 6), display(50_000, 6)),
		asset(solChain, types.SolanaNativeAsset, "SOL", "SOL (Solana devnet)", 9, display(1, 6), display(100, 9), display(500, 9)),
		asset(solChain, solUSDC, "USDC", "Devnet USDC (Solana)", 6, display(1, 6), display(10_000, 6), display(50_000, 6)),
	}
	return p
}

func asset(chain, addr, symbol, name string, decimals uint32, minAmt, maxTx, daily sdkmath.Int) types.Asset {
	return types.Asset{
		OriginChain: chain, OriginAddress: addr, Symbol: symbol, Name: name, Decimals: decimals,
		MinAmount: minAmt, MaxPerTx: maxTx, DailyLimit: daily, Enabled: true,
	}
}

func (f *fixture) currentParams(t testing.TB) types.Params {
	t.Helper()
	p, err := f.BridgeKeeper.GetParams(f.Ctx())
	require.NoError(t, err)
	return p
}

func (f *fixture) assetTA(t testing.TB, chain, origin string) []byte {
	t.Helper()
	a, ok := f.currentParams(t).FindAsset(chain, origin)
	require.True(t, ok)
	ta, err := tokentypes.ParseTA(a.Ta)
	require.NoError(t, err)
	return ta
}

func evmTx(n int) string {
	sum := sha256.Sum256([]byte(fmt.Sprint("evm tx ", n)))
	return "0x" + hex.EncodeToString(sum[:])
}

func solTx(n int) string {
	a := sha256.Sum256([]byte(fmt.Sprint("sol tx a ", n)))
	b := sha256.Sum256([]byte(fmt.Sprint("sol tx b ", n)))
	return base58.Encode(append(a[:], b[:]...))
}

func (f *fixture) inbound(attester int, chain, tx string, idx uint32, origin string, amount sdkmath.Int, recipient sdk.AccAddress, nonce uint64) *types.MsgSubmitInbound {
	return &types.MsgSubmitInbound{
		Attester: f.attesters[attester].Address.String(), Chain: chain, OriginTxId: tx, EventIndex: idx,
		OriginAsset: origin, Amount: amount, Recipient: recipient.String(), DepositNonce: nonce,
	}
}

// deposit delivers threshold identical votes for a deposit and returns the last response.
func (f *fixture) deposit(t testing.TB, chain, tx, origin string, amount sdkmath.Int, recipient sdk.AccAddress, nonce uint64) *types.MsgSubmitInboundResponse {
	t.Helper()
	var res *types.MsgSubmitInboundResponse
	for i := 0; i < 2; i++ {
		var err error
		res, err = f.msg.SubmitInbound(f.Ctx(), f.inbound(i, chain, tx, 0, origin, amount, recipient, nonce))
		require.NoError(t, err)
	}
	return res
}

// sign produces attester i's release signature of outbound id.
func (f *fixture) sign(t testing.TB, i int, id uint64) []byte {
	t.Helper()
	res, err := f.query.Outbound(f.Ctx(), &types.QueryOutboundRequest{Id: id})
	require.NoError(t, err)
	chain, ok := f.currentParams(t).FindChain(res.Outbound.DestChain)
	require.True(t, ok)
	if chain.Kind == types.CHAIN_KIND_EVM {
		return types.SignEVMRelease(f.keys[i].evm, res.ReleasePayload)
	}
	return ed25519.Sign(f.keys[i].sol, res.ReleasePayload)
}

func (f *fixture) checkInvariants(t testing.TB) {
	t.Helper()
	f.CheckInvariants()
}

// typedEvents returns all events of the given proto type from ABCI events.
func typedEvents[T proto.Message](t testing.TB, events []abci.Event) []T {
	t.Helper()
	var zero T
	name := proto.MessageName(zero)
	var out []T
	for _, ev := range events {
		if ev.Type != name {
			continue
		}
		msg, err := sdk.ParseTypedEvent(ev)
		require.NoError(t, err)
		out = append(out, msg.(T))
	}
	return out
}

func ctxEvents(ctx sdk.Context) []abci.Event {
	return ctx.EventManager().ABCIEvents()
}
