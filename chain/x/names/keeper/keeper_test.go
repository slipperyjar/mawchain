package keeper_test

import (
	"testing"
	"time"

	sdkmath "cosmossdk.io/math"
	sdk "github.com/cosmos/cosmos-sdk/types"
	authtypes "github.com/cosmos/cosmos-sdk/x/auth/types"
	"github.com/cosmos/gogoproto/proto"
	"github.com/stretchr/testify/require"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"

	"github.com/slipperyjar/degen-chain/chain/accounts"
	"github.com/slipperyjar/degen-chain/chain/app/params"
	"github.com/slipperyjar/degen-chain/chain/testutil/apptesting"
	"github.com/slipperyjar/degen-chain/chain/testutil/nfttest"
	"github.com/slipperyjar/degen-chain/chain/x/names/keeper"
	"github.com/slipperyjar/degen-chain/chain/x/names/types"
	tokentypes "github.com/slipperyjar/degen-chain/chain/x/token/types"
)

type fixture struct {
	*apptesting.TestApp
	msg   types.MsgServer
	query types.QueryServer
}

func setup(t *testing.T, nAccounts int) fixture {
	t.Helper()
	a := apptesting.Setup(t, nAccounts)
	return fixture{TestApp: a, msg: keeper.NewMsgServerImpl(a.NamesKeeper), query: keeper.NewQueryServerImpl(a.NamesKeeper)}
}

func eventOf[T proto.Message](t *testing.T, ctx sdk.Context, ev T) T {
	t.Helper()
	for _, e := range ctx.EventManager().Events() {
		if e.Type != proto.MessageName(ev) {
			continue
		}
		msg, err := sdk.ParseTypedEvent(abciEvent(e))
		require.NoError(t, err)
		return msg.(T)
	}
	t.Fatalf("event %s not emitted", proto.MessageName(ev))
	return ev
}

func notFound(t *testing.T, err error) {
	t.Helper()
	require.Equal(t, codes.NotFound, status.Code(err), "%v", err)
}

// TestNameLifecycle: register → set primary → transfer → expiry → grace → re-registration by
// another address (P03 §5).
func TestNameLifecycle(t *testing.T) {
	f := setup(t, 3)
	alice, bob, carol := f.Accounts[0], f.Accounts[1], f.Accounts[2]
	p := types.DefaultParams()
	treasury := authtypes.NewModuleAddress(accounts.Treasury)

	// Price: 4 characters, 2 years.
	pr, err := f.query.Price(f.Ctx(), &types.QueryPriceRequest{Name: "anon.degen", Years: 2})
	require.NoError(t, err)
	require.Equal(t, sdk.NewCoin(params.BaseDenom, p.PriceLen4.MulRaw(2)), pr.Price)
	require.True(t, pr.Available)

	// Register.
	treasuryBefore := f.Balance(treasury, params.BaseDenom)
	ctx := f.Ctx()
	reg, err := f.msg.Register(ctx, &types.MsgRegister{Owner: alice.Address.String(), Name: "anon", Years: 2})
	require.NoError(t, err)
	require.Equal(t, p.PriceLen4.MulRaw(2), reg.Paid)
	require.Equal(t, f.Now().Add(2*types.Year), reg.ExpiresAt)
	require.Equal(t, treasuryBefore.Add(reg.Paid), f.Balance(treasury, params.BaseDenom))
	ev := eventOf(t, ctx, &types.EventNameRegistered{})
	require.Equal(t, "anon", ev.Name)
	require.Empty(t, ev.PreviousOwner)

	_, err = f.msg.Register(f.Ctx(), &types.MsgRegister{Owner: bob.Address.String(), Name: "anon", Years: 1})
	require.ErrorIs(t, err, types.ErrNameTaken)
	_, err = f.msg.Register(f.Ctx(), &types.MsgRegister{Owner: bob.Address.String(), Name: "xn--anon", Years: 1})
	require.ErrorIs(t, err, types.ErrInvalidName)
	_, err = f.msg.Register(f.Ctx(), &types.MsgRegister{Owner: bob.Address.String(), Name: "bobby", Years: 6})
	require.ErrorIs(t, err, types.ErrInvalidYears)
	_, err = f.msg.Register(f.Ctx(), &types.MsgRegister{Owner: treasury.String(), Name: "treasury", Years: 1})
	require.Error(t, err, "module accounts cannot own names")

	// Primary + records (avatar verified only while the owner holds the NFT).
	coll := nfttest.PublicCollection(t, f.TestApp, carol.Address, 1, sdkmath.ZeroInt())
	nfttest.Mint(t, f.TestApp, coll, alice.Address, 1)
	_, err = f.msg.SetPrimary(f.Ctx(), &types.MsgSetPrimary{Owner: bob.Address.String(), Name: "anon"})
	require.ErrorIs(t, err, types.ErrUnauthorized)
	_, err = f.msg.SetPrimary(f.Ctx(), &types.MsgSetPrimary{Owner: alice.Address.String(), Name: "anon"})
	require.NoError(t, err)
	records := types.Records{Avatar: "nft:" + coll + "/1", X: "https://x.com/anon", Text: "gm"}
	_, err = f.msg.SetRecords(f.Ctx(), &types.MsgSetRecords{Owner: alice.Address.String(), Name: "anon", Records: types.Records{Website: "javascript:alert(1)"}})
	require.ErrorIs(t, err, types.ErrInvalidRecords)
	_, err = f.msg.SetRecords(f.Ctx(), &types.MsgSetRecords{Owner: alice.Address.String(), Name: "anon", Records: records})
	require.NoError(t, err)

	res, err := f.query.Resolve(f.Ctx(), &types.QueryResolveRequest{Name: "ANON.degen"})
	require.NoError(t, err)
	require.Equal(t, alice.Address.String(), res.Address)
	require.Equal(t, types.NAME_STATUS_ACTIVE, res.Status)
	require.True(t, res.AvatarVerified)
	rev, err := f.query.Reverse(f.Ctx(), &types.QueryReverseRequest{Address: alice.Address.String()})
	require.NoError(t, err)
	require.Equal(t, "anon", rev.Name)
	f.CheckInvariants()

	// Anyone may renew an active name.
	ren, err := f.msg.Renew(f.Ctx(), &types.MsgRenew{Payer: bob.Address.String(), Name: "anon", Years: 1})
	require.NoError(t, err)
	require.Equal(t, reg.ExpiresAt.Add(types.Year), ren.ExpiresAt)

	// Transfer to bob: records and alice's primary go away.
	_, err = f.msg.Transfer(f.Ctx(), &types.MsgTransfer{Owner: bob.Address.String(), Name: "anon", To: carol.Address.String()})
	require.ErrorIs(t, err, types.ErrUnauthorized)
	_, err = f.msg.Transfer(f.Ctx(), &types.MsgTransfer{Owner: alice.Address.String(), Name: "anon", To: treasury.String()})
	require.Error(t, err)
	_, err = f.msg.Transfer(f.Ctx(), &types.MsgTransfer{Owner: alice.Address.String(), Name: "anon", To: bob.Address.String()})
	require.NoError(t, err)
	_, err = f.query.Reverse(f.Ctx(), &types.QueryReverseRequest{Address: alice.Address.String()})
	notFound(t, err)
	res, err = f.query.Resolve(f.Ctx(), &types.QueryResolveRequest{Name: "anon"})
	require.NoError(t, err)
	require.Equal(t, bob.Address.String(), res.Address)
	require.Equal(t, types.Records{}, res.Record.Records)
	require.False(t, res.AvatarVerified)
	_, err = f.msg.SetPrimary(f.Ctx(), &types.MsgSetPrimary{Owner: bob.Address.String(), Name: "anon"})
	require.NoError(t, err)
	f.CheckInvariants()

	// Expiry: past expires_at the name is in grace; it does not resolve to an address and is
	// no one's primary, but only the owner may renew.
	f.AdvanceTime(ren.ExpiresAt.Sub(f.Now()))
	res, err = f.query.Resolve(f.Ctx(), &types.QueryResolveRequest{Name: "anon"})
	require.NoError(t, err)
	require.Equal(t, types.NAME_STATUS_GRACE, res.Status)
	require.Empty(t, res.Address)
	_, err = f.query.Reverse(f.Ctx(), &types.QueryReverseRequest{Address: bob.Address.String()})
	notFound(t, err)
	_, err = f.msg.Register(f.Ctx(), &types.MsgRegister{Owner: carol.Address.String(), Name: "anon", Years: 1})
	require.ErrorIs(t, err, types.ErrNameTaken)
	_, err = f.msg.Renew(f.Ctx(), &types.MsgRenew{Payer: carol.Address.String(), Name: "anon", Years: 1})
	require.ErrorIs(t, err, types.ErrUnauthorized)
	_, err = f.msg.SetRecords(f.Ctx(), &types.MsgSetRecords{Owner: bob.Address.String(), Name: "anon", Records: records})
	require.ErrorIs(t, err, types.ErrNameExpired)
	owned, err := f.query.NamesByOwner(f.Ctx(), &types.QueryNamesByOwnerRequest{Owner: bob.Address.String()})
	require.NoError(t, err)
	require.Len(t, owned.Names, 1)
	require.Equal(t, types.NAME_STATUS_GRACE, owned.Names[0].Status)

	// After grace: available; carol registers it, bob's stale primary entry is purged.
	f.AdvanceTime(p.GracePeriod)
	_, err = f.query.Resolve(f.Ctx(), &types.QueryResolveRequest{Name: "anon"})
	notFound(t, err)
	_, err = f.msg.Renew(f.Ctx(), &types.MsgRenew{Payer: bob.Address.String(), Name: "anon", Years: 1})
	require.ErrorIs(t, err, types.ErrNameExpired)
	owned, err = f.query.NamesByOwner(f.Ctx(), &types.QueryNamesByOwnerRequest{Owner: bob.Address.String()})
	require.NoError(t, err)
	require.Empty(t, owned.Names)
	pr, err = f.query.Price(f.Ctx(), &types.QueryPriceRequest{Name: "anon", Years: 1})
	require.NoError(t, err)
	require.True(t, pr.Available)
	f.CheckInvariants()

	ctx = f.Ctx()
	_, err = f.msg.Register(ctx, &types.MsgRegister{Owner: carol.Address.String(), Name: "anon", Years: 1})
	require.NoError(t, err)
	ev = eventOf(t, ctx, &types.EventNameRegistered{})
	require.Equal(t, bob.Address.String(), ev.PreviousOwner)
	res, err = f.query.Resolve(f.Ctx(), &types.QueryResolveRequest{Name: "anon"})
	require.NoError(t, err)
	require.Equal(t, carol.Address.String(), res.Address)
	_, err = f.query.Reverse(f.Ctx(), &types.QueryReverseRequest{Address: bob.Address.String()})
	notFound(t, err)
	f.CheckInvariants()
}

// TestGraceRenewalKeepsPrimary: the owner renews during grace and keeps the primary name.
func TestGraceRenewalKeepsPrimary(t *testing.T) {
	f := setup(t, 1)
	alice := f.Accounts[0]
	reg, err := f.msg.Register(f.Ctx(), &types.MsgRegister{Owner: alice.Address.String(), Name: "abc", Years: 1})
	require.NoError(t, err)
	require.Equal(t, tokentypes.DisplayToBase(types.DefaultPrice3Display), reg.Paid)
	_, err = f.msg.SetPrimary(f.Ctx(), &types.MsgSetPrimary{Owner: alice.Address.String(), Name: "abc"})
	require.NoError(t, err)

	f.AdvanceTime(types.Year + time.Hour)
	ren, err := f.msg.Renew(f.Ctx(), &types.MsgRenew{Payer: alice.Address.String(), Name: "abc", Years: 1})
	require.NoError(t, err)
	require.Equal(t, reg.ExpiresAt.Add(types.Year), ren.ExpiresAt, "renewal extends from the old expiry")
	rev, err := f.query.Reverse(f.Ctx(), &types.QueryReverseRequest{Address: alice.Address.String()})
	require.NoError(t, err)
	require.Equal(t, "abc", rev.Name)
	f.CheckInvariants()
}

// TestStalePrimaryCleanup: a primary name that passed grace without being re-registered loses
// its flag when the owner touches the module again; genesis export stays valid.
func TestStalePrimaryCleanup(t *testing.T) {
	f := setup(t, 1)
	alice := f.Accounts[0]
	_, err := f.msg.Register(f.Ctx(), &types.MsgRegister{Owner: alice.Address.String(), Name: "old-name", Years: 1})
	require.NoError(t, err)
	_, err = f.msg.SetPrimary(f.Ctx(), &types.MsgSetPrimary{Owner: alice.Address.String(), Name: "old-name"})
	require.NoError(t, err)

	f.AdvanceTime(types.Year + types.DefaultGracePeriod)
	_, err = f.msg.Register(f.Ctx(), &types.MsgRegister{Owner: alice.Address.String(), Name: "new-name", Years: 1})
	require.NoError(t, err)
	_, err = f.msg.SetPrimary(f.Ctx(), &types.MsgSetPrimary{Owner: alice.Address.String(), Name: "new-name"})
	require.NoError(t, err)
	f.CheckInvariants()

	gs, err := f.NamesKeeper.ExportGenesis(f.Ctx())
	require.NoError(t, err)
	require.NoError(t, gs.Validate())
	g := setup(t, 0)
	require.NoError(t, g.NamesKeeper.InitGenesis(g.Ctx(), *gs))
	again, err := g.NamesKeeper.ExportGenesis(g.Ctx())
	require.NoError(t, err)
	require.Equal(t, gs, again)

	// Clearing the primary name.
	_, err = f.msg.SetPrimary(f.Ctx(), &types.MsgSetPrimary{Owner: alice.Address.String(), Name: ""})
	require.NoError(t, err)
	_, err = f.query.Reverse(f.Ctx(), &types.QueryReverseRequest{Address: alice.Address.String()})
	notFound(t, err)
	f.CheckInvariants()
}

func TestAvatarFollowsNFTOwnership(t *testing.T) {
	f := setup(t, 2)
	alice, bob := f.Accounts[0], f.Accounts[1]
	coll := nfttest.PublicCollection(t, f.TestApp, bob.Address, 2, sdkmath.ZeroInt())
	nfttest.Mint(t, f.TestApp, coll, alice.Address, 1)
	_, err := f.msg.Register(f.Ctx(), &types.MsgRegister{Owner: alice.Address.String(), Name: "pfp-girl", Years: 1})
	require.NoError(t, err)
	_, err = f.msg.SetRecords(f.Ctx(), &types.MsgSetRecords{Owner: alice.Address.String(), Name: "pfp-girl", Records: types.Records{Avatar: "nft:" + coll + "/1"}})
	require.NoError(t, err)
	res, err := f.query.Resolve(f.Ctx(), &types.QueryResolveRequest{Name: "pfp-girl"})
	require.NoError(t, err)
	require.True(t, res.AvatarVerified)

	require.NoError(t, f.NFTKeeper.Transfer(f.Ctx(), coll, "1", bob.Address))
	res, err = f.query.Resolve(f.Ctx(), &types.QueryResolveRequest{Name: "pfp-girl"})
	require.NoError(t, err)
	require.False(t, res.AvatarVerified, "avatar no longer owned")
}

func TestUpdateParams(t *testing.T) {
	f := setup(t, 1)
	p := types.DefaultParams()
	p.MaxYears = 10
	_, err := f.msg.UpdateParams(f.Ctx(), &types.MsgUpdateParams{Authority: f.Accounts[0].Address.String(), Params: p})
	require.ErrorIs(t, err, types.ErrUnauthorized)
	_, err = f.msg.UpdateParams(f.Ctx(), &types.MsgUpdateParams{Authority: f.NamesKeeper.GetAuthority(), Params: p})
	require.NoError(t, err)
	_, err = f.msg.Register(f.Ctx(), &types.MsgRegister{Owner: f.Accounts[0].Address.String(), Name: "decade", Years: 10})
	require.NoError(t, err)
	p.GracePeriod = -time.Second
	_, err = f.msg.UpdateParams(f.Ctx(), &types.MsgUpdateParams{Authority: f.NamesKeeper.GetAuthority(), Params: p})
	require.ErrorIs(t, err, types.ErrInvalidParams)
}
