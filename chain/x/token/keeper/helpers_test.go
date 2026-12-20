package keeper_test

import (
	"testing"

	sdkmath "cosmossdk.io/math"
	abci "github.com/cometbft/cometbft/abci/types"
	sdk "github.com/cosmos/cosmos-sdk/types"
	authtypes "github.com/cosmos/cosmos-sdk/x/auth/types"
	govtypes "github.com/cosmos/cosmos-sdk/x/gov/types"
	"github.com/cosmos/gogoproto/proto"
	"github.com/stretchr/testify/require"

	"github.com/slipperyjar/degen-chain/chain/testutil/apptesting"
	"github.com/slipperyjar/degen-chain/chain/x/token/keeper"
	"github.com/slipperyjar/degen-chain/chain/x/token/types"
)

// createGas is enough for MsgCreateToken including bank metadata and the fee transfer.
const createGas = 400_000

type fixture struct {
	*apptesting.TestApp
	msg   types.MsgServer
	query types.QueryServer
	gov   string
}

func setup(t *testing.T, nAccounts int) fixture {
	t.Helper()
	a := apptesting.Setup(t, nAccounts)
	return fixture{
		TestApp: a,
		msg:     keeper.NewMsgServerImpl(a.TokenKeeper),
		query:   keeper.NewQueryServerImpl(a.TokenKeeper),
		gov:     authtypes.NewModuleAddress(govtypes.ModuleName).String(),
	}
}

func salt(b byte) []byte {
	s := make([]byte, types.SaltLength)
	s[types.SaltLength-1] = b
	return s
}

func createMsg(creator sdk.AccAddress, saltByte byte) *types.MsgCreateToken {
	return &types.MsgCreateToken{
		Creator:       creator.String(),
		Salt:          salt(saltByte),
		Symbol:        "PEPE",
		Name:          "Pepe the Frog",
		Decimals:      6,
		InitialSupply: sdkmath.NewInt(1_000_000_000_000),
		Metadata: types.Metadata{
			Description: "Testnet frog",
			ImageUri:    "https://img.example/pepe.png",
			X:           "https://x.com/pepe",
		},
	}
}

// mustCreate creates a token through the msg server and returns its TA bytes.
func (f fixture) mustCreate(t *testing.T, msg *types.MsgCreateToken) []byte {
	t.Helper()
	res, err := f.msg.CreateToken(f.Ctx(), msg)
	require.NoError(t, err)
	ta, err := types.ParseTA(res.Ta)
	require.NoError(t, err)
	return ta
}

// typedEvents returns all events of the given proto type from ABCI events.
func typedEvents[T proto.Message](t *testing.T, events []abci.Event) []T {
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
