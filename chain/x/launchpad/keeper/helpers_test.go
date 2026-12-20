package keeper_test

import (
	"crypto/sha256"
	"encoding/binary"
	"testing"

	sdkmath "cosmossdk.io/math"
	abci "github.com/cometbft/cometbft/abci/types"
	sdk "github.com/cosmos/cosmos-sdk/types"
	authtypes "github.com/cosmos/cosmos-sdk/x/auth/types"
	govtypes "github.com/cosmos/cosmos-sdk/x/gov/types"
	"github.com/cosmos/gogoproto/proto"
	"github.com/stretchr/testify/require"

	"github.com/slipperyjar/degen-chain/chain/app/params"
	"github.com/slipperyjar/degen-chain/chain/testutil/apptesting"
	ammkeeper "github.com/slipperyjar/degen-chain/chain/x/amm/keeper"
	ammtypes "github.com/slipperyjar/degen-chain/chain/x/amm/types"
	"github.com/slipperyjar/degen-chain/chain/x/launchpad/keeper"
	"github.com/slipperyjar/degen-chain/chain/x/launchpad/types"
	tokentypes "github.com/slipperyjar/degen-chain/chain/x/token/types"
)

type fixture struct {
	*apptesting.TestApp
	msg     types.MsgServer
	query   types.QueryServer
	ammMsg  ammtypes.MsgServer
	ammQ    ammtypes.QueryServer
	gov     string
	nextSlt uint64
}

func setup(t testing.TB, nAccounts int) *fixture {
	t.Helper()
	a := apptesting.Setup(t, nAccounts)
	return &fixture{
		TestApp: a,
		msg:     keeper.NewMsgServerImpl(a.LaunchpadKeeper),
		query:   keeper.NewQueryServerImpl(a.LaunchpadKeeper),
		ammMsg:  ammkeeper.NewMsgServerImpl(a.AMMKeeper),
		ammQ:    ammkeeper.NewQueryServerImpl(a.AMMKeeper),
		gov:     authtypes.NewModuleAddress(govtypes.ModuleName).String(),
	}
}

// grind returns a salt whose TA matches the current required suffix (deterministic per fixture).
func (f *fixture) grind(t testing.TB, creator sdk.AccAddress) [tokentypes.SaltLength]byte {
	t.Helper()
	p, err := f.LaunchpadKeeper.GetParams(f.Ctx())
	require.NoError(t, err)
	f.nextSlt++
	seed := sha256.Sum256(binary.BigEndian.AppendUint64(creator.Bytes(), f.nextSlt))
	salt, _, err := types.GrindSalt(creator, p.RequiredTaSuffix, bytesReader(seed[:]), 1<<24)
	require.NoError(t, err)
	return salt
}

type fixedReader []byte

func (r fixedReader) Read(p []byte) (int, error) { return copy(p, r), nil }

func bytesReader(b []byte) fixedReader { return fixedReader(b) }

func (f *fixture) createMsg(t testing.TB, creator sdk.AccAddress, devBuy sdkmath.Int) *types.MsgCreate {
	salt := f.grind(t, creator)
	return &types.MsgCreate{
		Creator: creator.String(), Salt: salt[:], Symbol: "PEPE", Name: "Pepe on a curve",
		Metadata:    tokentypes.Metadata{Description: "Testnet frog", ImageUri: "https://img.example/pepe.png"},
		DevBuyQuote: devBuy, MinTokensOut: sdkmath.ZeroInt(),
	}
}

// mustCreate launches a coin through the msg server (uncached context) and returns its TA bytes.
func (f *fixture) mustCreate(t testing.TB, creator sdk.AccAddress, devBuy sdkmath.Int) []byte {
	t.Helper()
	res, err := f.msg.Create(f.Ctx(), f.createMsg(t, creator, devBuy))
	require.NoError(t, err)
	ta, err := tokentypes.ParseTA(res.Ta)
	require.NoError(t, err)
	return ta
}

func (f *fixture) curve(t testing.TB, ta []byte) types.Curve {
	t.Helper()
	c, err := f.LaunchpadKeeper.GetCurve(f.Ctx(), ta)
	require.NoError(t, err)
	return c
}

func (f *fixture) native(addr sdk.AccAddress) sdkmath.Int { return f.Balance(addr, params.BaseDenom) }

func (f *fixture) checkInvariants(t testing.TB) {
	t.Helper()
	require.NoError(t, f.App.CheckInvariants(f.Ctx()))
}

func display(n int64) sdkmath.Int { return tokentypes.DisplayToBase(n) }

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
