package keeper_test

import (
	"testing"

	sdkmath "cosmossdk.io/math"
	abci "github.com/cometbft/cometbft/abci/types"
	sdk "github.com/cosmos/cosmos-sdk/types"
	sdkerrors "github.com/cosmos/cosmos-sdk/types/errors"
	authtypes "github.com/cosmos/cosmos-sdk/x/auth/types"
	govtypes "github.com/cosmos/cosmos-sdk/x/gov/types"
	"github.com/cosmos/gogoproto/proto"
	"github.com/stretchr/testify/require"

	"github.com/slipperyjar/degen-chain/chain/app/params"
	"github.com/slipperyjar/degen-chain/chain/testutil/apptesting"
	"github.com/slipperyjar/degen-chain/chain/x/amm/keeper"
	"github.com/slipperyjar/degen-chain/chain/x/amm/types"
	tokenkeeper "github.com/slipperyjar/degen-chain/chain/x/token/keeper"
	tokentypes "github.com/slipperyjar/degen-chain/chain/x/token/types"
)

var native = params.BaseDenom

type fixture struct {
	*apptesting.TestApp
	msg   types.MsgServer
	query types.QueryServer
	gov   string
	salt  byte
}

func setup(t testing.TB, nAccounts int) *fixture {
	t.Helper()
	a := apptesting.Setup(t, nAccounts)
	return &fixture{
		TestApp: a,
		msg:     keeper.NewMsgServerImpl(a.AMMKeeper),
		query:   keeper.NewQueryServerImpl(a.AMMKeeper),
		gov:     authtypes.NewModuleAddress(govtypes.ModuleName).String(),
	}
}

// newToken creates a standard token with supply minted to owner and returns its denom.
func (f *fixture) newToken(t testing.TB, owner sdk.AccAddress, supply sdkmath.Int) string {
	t.Helper()
	f.salt++
	salt := make([]byte, tokentypes.SaltLength)
	salt[0] = f.salt
	res, err := tokenkeeper.NewMsgServerImpl(f.TokenKeeper).CreateToken(f.Ctx(), &tokentypes.MsgCreateToken{
		Creator: owner.String(), Salt: salt, Symbol: "TK", Name: "Test token", Decimals: 6, InitialSupply: supply,
	})
	require.NoError(t, err)
	return res.Denom
}

func (f *fixture) createPool(t testing.TB, creator sdk.AccAddress, a sdk.Coin, b sdk.Coin, fee uint32) types.Pool {
	t.Helper()
	res, err := f.msg.CreatePool(f.Ctx(), &types.MsgCreatePool{
		Creator: creator.String(), DenomA: a.Denom, AmountA: a.Amount, DenomB: b.Denom, AmountB: b.Amount, FeeBps: fee,
	})
	require.NoError(t, err)
	return f.pool(t, res.PoolId)
}

func (f *fixture) pool(t testing.TB, id uint64) types.Pool {
	t.Helper()
	p, err := f.AMMKeeper.GetPool(f.Ctx(), id)
	require.NoError(t, err)
	return p
}

func (f *fixture) checkInvariants(t testing.TB) {
	t.Helper()
	require.NoError(t, f.App.CheckInvariants(f.Ctx()))
}

func coin(denom string, amount int64) sdk.Coin { return sdk.NewCoin(denom, sdkmath.NewInt(amount)) }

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

var sdkerrorsInsufficientFunds = sdkerrors.ErrInsufficientFunds
