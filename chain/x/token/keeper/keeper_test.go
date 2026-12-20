package keeper_test

import (
	"testing"

	sdkmath "cosmossdk.io/math"
	sdk "github.com/cosmos/cosmos-sdk/types"
	sdkerrors "github.com/cosmos/cosmos-sdk/types/errors"
	"github.com/cosmos/cosmos-sdk/types/query"
	authtypes "github.com/cosmos/cosmos-sdk/x/auth/types"
	banktypes "github.com/cosmos/cosmos-sdk/x/bank/types"
	"github.com/cosmos/gogoproto/proto"
	"github.com/stretchr/testify/require"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"

	"github.com/slipperyjar/degen-chain/chain/accounts"
	"github.com/slipperyjar/degen-chain/chain/app/params"
	"github.com/slipperyjar/degen-chain/chain/testutil/apptesting"
	"github.com/slipperyjar/degen-chain/chain/x/token/types"
)

const ibcDenom = "ibc/27394FB092D2ECCD56123C74F36E4C1F926001CEADA9CA97EA622B25F41E5EB2"

// TestCreateTokenTx runs MsgCreateToken through the full tx pipeline (ante, signature, fees).
func TestCreateTokenTx(t *testing.T) {
	f := setup(t, 2)
	alice, bob := f.Accounts[0], f.Accounts[1]
	fee := types.DefaultParams().CreationFee
	treasuryBefore := f.ModuleBalance(accounts.Treasury, params.BaseDenom)
	aliceBefore := f.Balance(alice.Address, params.BaseDenom)

	msg := createMsg(alice.Address, 1)
	msg.Recipient = bob.Address.String()
	res := f.DeliverTx(alice, createGas, msg)
	require.Equal(t, uint32(0), res.Code, res.Log)

	var data sdk.TxMsgData
	require.NoError(t, proto.Unmarshal(res.Data, &data))
	require.Len(t, data.MsgResponses, 1)
	var resp types.MsgCreateTokenResponse
	require.NoError(t, proto.Unmarshal(data.MsgResponses[0].Value, &resp))

	var s [32]byte
	copy(s[:], msg.Salt)
	wantTA := types.DeriveTA(alice.Address, s)
	require.Len(t, wantTA, types.TALength)
	require.Equal(t, types.TAString(wantTA), resp.Ta)
	require.Equal(t, "t/"+resp.Ta, resp.Denom)

	// Initial supply went to the recipient, the creation fee to the treasury.
	require.Equal(t, msg.InitialSupply, f.Balance(bob.Address, resp.Denom))
	require.True(t, f.Balance(alice.Address, resp.Denom).IsZero())
	require.Equal(t, treasuryBefore.Add(fee.Amount), f.ModuleBalance(accounts.Treasury, params.BaseDenom))
	txFee := apptesting.TxFee(createGas)
	require.Equal(t, aliceBefore.Sub(fee.Amount).Sub(txFee), f.Balance(alice.Address, params.BaseDenom))

	// Registry entry.
	ctx := f.Ctx()
	token, err := f.TokenKeeper.GetToken(ctx, wantTA)
	require.NoError(t, err)
	require.Equal(t, alice.Address.String(), token.Creator)
	require.Equal(t, types.ORIGIN_STANDARD, token.Origin)
	require.Equal(t, alice.Address.String(), token.MetadataAdmin)
	require.Empty(t, token.MintAdmin, "not mintable")
	require.Equal(t, msg.InitialSupply, token.TotalSupply)
	require.Equal(t, f.LastBlockHeight(), token.CreatedHeight)
	byDenom, err := f.TokenKeeper.GetTokenByDenom(ctx, resp.Denom)
	require.NoError(t, err)
	require.Equal(t, token, byDenom)

	// x/bank metadata so that standard clients show the symbol.
	md, found := f.BankKeeper.GetDenomMetaData(ctx, resp.Denom)
	require.True(t, found)
	require.Equal(t, "PEPE", md.Symbol)
	require.Equal(t, resp.Denom+"/PEPE", md.Display)
	require.Equal(t, msg.Metadata.ImageUri, md.URI)

	// Typed event with the full token description, JSON-encoded attributes.
	created := typedEvents[*types.EventTokenCreated](t, res.Events)
	require.Len(t, created, 1)
	require.Equal(t, resp.Ta, created[0].Ta)
	require.Equal(t, resp.Denom, created[0].Denom)
	require.Equal(t, msg.InitialSupply.String(), created[0].TotalSupply)
	require.Equal(t, types.ORIGIN_STANDARD, created[0].Origin)
	require.Equal(t, msg.Metadata, created[0].Metadata)
	require.Empty(t, typedEvents[*types.EventTokenMinted](t, res.Events), "initial supply is reported by EventTokenCreated only")

	// The same creator and salt cannot create a second token.
	res = f.DeliverTx(alice, createGas, createMsg(alice.Address, 1))
	require.Equal(t, types.ErrTaExists.ABCICode(), res.Code, res.Log)
	require.Equal(t, types.ModuleName, res.Codespace)

	// Send to a TA is rejected by the bank send restriction (01 §6).
	send := banktypes.NewMsgSend(bob.Address, sdk.AccAddress(wantTA), sdk.NewCoins(sdk.NewCoin(resp.Denom, sdkmath.NewInt(1))))
	res = f.DeliverTx(bob, 200_000, send)
	require.Equal(t, types.ErrSendToTA.ABCICode(), res.Code, res.Log)
	require.Equal(t, types.ModuleName, res.Codespace)
}

func TestCreateTokenErrors(t *testing.T) {
	f := setup(t, 1)
	alice := f.Accounts[0]
	f.mustCreate(t, createMsg(alice.Address, 1))
	tokenTA := types.DeriveTA(alice.Address, [32]byte{31: 1})

	cases := map[string]struct {
		mutate func(m *types.MsgCreateToken)
		err    error
	}{
		"duplicate salt":    {func(m *types.MsgCreateToken) { m.Salt = salt(1) }, types.ErrTaExists},
		"short salt":        {func(m *types.MsgCreateToken) { m.Salt = make([]byte, 31) }, types.ErrInvalidSalt},
		"long salt":         {func(m *types.MsgCreateToken) { m.Salt = make([]byte, 33) }, types.ErrInvalidSalt},
		"bad creator":       {func(m *types.MsgCreateToken) { m.Creator = "cosmos1abc" }, types.ErrInvalidAddress},
		"bad recipient":     {func(m *types.MsgCreateToken) { m.Recipient = "nope" }, types.ErrInvalidAddress},
		"recipient is TA":   {func(m *types.MsgCreateToken) { m.Recipient = types.TAString(tokenTA) }, types.ErrSendToTA},
		"recipient module":  {func(m *types.MsgCreateToken) { m.Recipient = authtypes.NewModuleAddress(accounts.Launchpad).String() }, types.ErrInvalidAddress},
		"lowercase symbol":  {func(m *types.MsgCreateToken) { m.Symbol = "pepe" }, types.ErrInvalidSymbol},
		"bidi name":         {func(m *types.MsgCreateToken) { m.Name = "Pepe\u202e" }, types.ErrInvalidName},
		"decimals 19":       {func(m *types.MsgCreateToken) { m.Decimals = 19 }, types.ErrInvalidDecimals},
		"bad image":         {func(m *types.MsgCreateToken) { m.Metadata.ImageUri = "javascript:alert(1)" }, types.ErrInvalidMetadata},
		"zero fixed supply": {func(m *types.MsgCreateToken) { m.InitialSupply = sdkmath.ZeroInt() }, types.ErrInvalidAmount},
		"nil supply":        {func(m *types.MsgCreateToken) { m.InitialSupply = sdkmath.Int{} }, types.ErrInvalidAmount},
		"negative supply":   {func(m *types.MsgCreateToken) { m.InitialSupply = sdkmath.NewInt(-5) }, types.ErrInvalidAmount},
		"supply over cap":   {func(m *types.MsgCreateToken) { m.InitialSupply = types.MaxSupply.AddRaw(1) }, types.ErrSupplyCap},
	}
	for name, tc := range cases {
		t.Run(name, func(t *testing.T) {
			ctx, _ := f.Ctx().CacheContext()
			msg := createMsg(alice.Address, 2)
			tc.mutate(msg)
			_, err := f.msg.CreateToken(ctx, msg)
			require.ErrorIs(t, err, tc.err)
		})
	}

	t.Run("creator cannot pay the fee", func(t *testing.T) {
		ctx, _ := f.Ctx().CacheContext()
		poor := sdk.AccAddress([]byte("poor-account-no-coin"))
		_, err := f.msg.CreateToken(ctx, createMsg(poor, 1))
		require.ErrorIs(t, err, sdkerrors.ErrInsufficientFunds)
	})

	t.Run("max supply is accepted", func(t *testing.T) {
		ctx, _ := f.Ctx().CacheContext()
		msg := createMsg(alice.Address, 3)
		msg.InitialSupply = types.MaxSupply
		_, err := f.msg.CreateToken(ctx, msg)
		require.NoError(t, err)
	})

	t.Run("mintable token may start with zero supply", func(t *testing.T) {
		ctx, _ := f.Ctx().CacheContext()
		msg := createMsg(alice.Address, 4)
		msg.InitialSupply = sdkmath.ZeroInt()
		msg.Mintable = true
		res, err := f.msg.CreateToken(ctx, msg)
		require.NoError(t, err)
		require.False(t, f.BankKeeper.HasSupply(ctx, res.Denom))
		_, found := f.BankKeeper.GetDenomMetaData(ctx, res.Denom)
		require.True(t, found, "metadata exists even without supply")
		token, err := f.TokenKeeper.GetTokenByDenom(ctx, res.Denom)
		require.NoError(t, err)
		require.Equal(t, alice.Address.String(), token.MintAdmin)
	})
}

func TestUpdateMetadata(t *testing.T) {
	f := setup(t, 2)
	alice, bob := f.Accounts[0], f.Accounts[1]
	ta := f.mustCreate(t, createMsg(alice.Address, 1))
	taStr := types.TAString(ta)

	md := types.Metadata{Description: "New text", ImageUri: "ipfs://bafkreigh2akiscaildc", Website: "https://degen.example"}
	ctx := f.Ctx()
	_, err := f.msg.UpdateMetadata(ctx, &types.MsgUpdateMetadata{Authority: alice.Address.String(), Ta: taStr, Metadata: md})
	require.NoError(t, err)
	updated := typedEvents[*types.EventMetadataUpdated](t, ctxEvents(ctx))
	require.Len(t, updated, 1)
	require.Equal(t, alice.Address.String(), updated[0].By)
	require.Equal(t, md, updated[0].Metadata)

	token, err := f.TokenKeeper.GetToken(f.Ctx(), ta)
	require.NoError(t, err)
	require.Equal(t, md, token.Metadata)
	bankMD, _ := f.BankKeeper.GetDenomMetaData(f.Ctx(), token.Denom)
	require.Equal(t, md.ImageUri, bankMD.URI)
	require.Equal(t, md.Description, bankMD.Description)

	_, err = f.msg.UpdateMetadata(f.Ctx(), &types.MsgUpdateMetadata{Authority: bob.Address.String(), Ta: taStr, Metadata: md})
	require.ErrorIs(t, err, types.ErrUnauthorized)

	bad := md
	bad.Telegram = "https://evil.example/x"
	_, err = f.msg.UpdateMetadata(f.Ctx(), &types.MsgUpdateMetadata{Authority: alice.Address.String(), Ta: taStr, Metadata: bad})
	require.ErrorIs(t, err, types.ErrInvalidMetadata)

	_, err = f.msg.UpdateMetadata(f.Ctx(), &types.MsgUpdateMetadata{Authority: alice.Address.String(), Ta: "maw1bad", Metadata: md})
	require.ErrorIs(t, err, types.ErrInvalidTA)

	unknown := types.TAString(types.DeriveTA(bob.Address, [32]byte{}))
	_, err = f.msg.UpdateMetadata(f.Ctx(), &types.MsgUpdateMetadata{Authority: alice.Address.String(), Ta: unknown, Metadata: md})
	require.ErrorIs(t, err, types.ErrTokenNotFound)

	// After renouncing, metadata is immutable forever.
	_, err = f.msg.RenounceAdmin(f.Ctx(), &types.MsgRenounceAdmin{Admin: alice.Address.String(), Ta: taStr, Kind: types.ADMIN_KIND_METADATA})
	require.NoError(t, err)
	_, err = f.msg.UpdateMetadata(f.Ctx(), &types.MsgUpdateMetadata{Authority: alice.Address.String(), Ta: taStr, Metadata: md})
	require.ErrorIs(t, err, types.ErrUnauthorized)
}

func TestRenounceAdmin(t *testing.T) {
	f := setup(t, 2)
	alice, bob := f.Accounts[0], f.Accounts[1]
	msg := createMsg(alice.Address, 1)
	msg.Mintable = true
	ta := f.mustCreate(t, msg)
	taStr := types.TAString(ta)

	renounce := func(admin sdk.AccAddress, kind types.AdminKind) error {
		_, err := f.msg.RenounceAdmin(f.Ctx(), &types.MsgRenounceAdmin{Admin: admin.String(), Ta: taStr, Kind: kind})
		return err
	}
	require.ErrorIs(t, renounce(bob.Address, types.ADMIN_KIND_MINT), types.ErrUnauthorized)
	require.ErrorIs(t, renounce(alice.Address, types.ADMIN_KIND_UNSPECIFIED), types.ErrInvalidAdmin)
	require.ErrorIs(t, renounce(alice.Address, types.AdminKind(42)), types.ErrInvalidAdmin)

	ctx := f.Ctx()
	_, err := f.msg.RenounceAdmin(ctx, &types.MsgRenounceAdmin{Admin: alice.Address.String(), Ta: taStr, Kind: types.ADMIN_KIND_MINT})
	require.NoError(t, err)
	ev := typedEvents[*types.EventAdminRenounced](t, ctxEvents(ctx))
	require.Len(t, ev, 1)
	require.Equal(t, types.ADMIN_KIND_MINT, ev[0].Kind)
	require.Equal(t, alice.Address.String(), ev[0].Admin)

	require.ErrorIs(t, renounce(alice.Address, types.ADMIN_KIND_MINT), types.ErrUnauthorized, "irreversible")
	_, err = f.msg.Mint(f.Ctx(), &types.MsgMint{MintAdmin: alice.Address.String(), Ta: taStr, Amount: sdkmath.OneInt()})
	require.ErrorIs(t, err, types.ErrNotMintable)

	require.NoError(t, renounce(alice.Address, types.ADMIN_KIND_METADATA))
	token, err := f.TokenKeeper.GetToken(f.Ctx(), ta)
	require.NoError(t, err)
	require.Empty(t, token.MetadataAdmin)
	require.Empty(t, token.MintAdmin)
}

func TestMint(t *testing.T) {
	f := setup(t, 2)
	alice, bob := f.Accounts[0], f.Accounts[1]
	msg := createMsg(alice.Address, 1)
	msg.Mintable = true
	ta := f.mustCreate(t, msg)
	taStr := types.TAString(ta)
	fixed := f.mustCreate(t, createMsg(alice.Address, 2))

	ctx := f.Ctx()
	_, err := f.msg.Mint(ctx, &types.MsgMint{MintAdmin: alice.Address.String(), Ta: taStr, Amount: sdkmath.NewInt(500), Recipient: bob.Address.String()})
	require.NoError(t, err)
	minted := typedEvents[*types.EventTokenMinted](t, ctxEvents(ctx))
	require.Len(t, minted, 1)
	require.Equal(t, "500", minted[0].Amount)
	require.Equal(t, bob.Address.String(), minted[0].Recipient)
	require.Equal(t, alice.Address.String(), minted[0].By)
	require.Equal(t, msg.InitialSupply.AddRaw(500).String(), minted[0].TotalSupply)

	token, err := f.TokenKeeper.GetToken(f.Ctx(), ta)
	require.NoError(t, err)
	require.Equal(t, sdkmath.NewInt(500), f.Balance(bob.Address, token.Denom))
	require.Equal(t, msg.InitialSupply.AddRaw(500), token.TotalSupply)

	// Default recipient is the mint admin.
	_, err = f.msg.Mint(f.Ctx(), &types.MsgMint{MintAdmin: alice.Address.String(), Ta: taStr, Amount: sdkmath.NewInt(7)})
	require.NoError(t, err)
	require.Equal(t, msg.InitialSupply.AddRaw(7), f.Balance(alice.Address, token.Denom))

	cases := map[string]struct {
		msg *types.MsgMint
		err error
	}{
		"not the admin": {&types.MsgMint{MintAdmin: bob.Address.String(), Ta: taStr, Amount: sdkmath.OneInt()}, types.ErrUnauthorized},
		"fixed supply":  {&types.MsgMint{MintAdmin: alice.Address.String(), Ta: types.TAString(fixed), Amount: sdkmath.OneInt()}, types.ErrNotMintable},
		"zero":          {&types.MsgMint{MintAdmin: alice.Address.String(), Ta: taStr, Amount: sdkmath.ZeroInt()}, types.ErrInvalidAmount},
		"negative":      {&types.MsgMint{MintAdmin: alice.Address.String(), Ta: taStr, Amount: sdkmath.NewInt(-1)}, types.ErrInvalidAmount},
		"over cap":      {&types.MsgMint{MintAdmin: alice.Address.String(), Ta: taStr, Amount: types.MaxSupply}, types.ErrSupplyCap},
		"to a TA":       {&types.MsgMint{MintAdmin: alice.Address.String(), Ta: taStr, Amount: sdkmath.OneInt(), Recipient: taStr}, types.ErrSendToTA},
		"unknown token": {&types.MsgMint{MintAdmin: alice.Address.String(), Ta: types.TAString(types.DeriveTA(bob.Address, [32]byte{})), Amount: sdkmath.OneInt()}, types.ErrTokenNotFound},
		"bad recipient": {&types.MsgMint{MintAdmin: alice.Address.String(), Ta: taStr, Amount: sdkmath.OneInt(), Recipient: "x"}, types.ErrInvalidAddress},
		"to a module":   {&types.MsgMint{MintAdmin: alice.Address.String(), Ta: taStr, Amount: sdkmath.OneInt(), Recipient: authtypes.NewModuleAddress("distribution").String()}, types.ErrInvalidAddress},
	}
	for name, tc := range cases {
		t.Run(name, func(t *testing.T) {
			ctx, _ := f.Ctx().CacheContext()
			_, err := f.msg.Mint(ctx, tc.msg)
			require.ErrorIs(t, err, tc.err)
		})
	}
	require.NoError(t, f.TokenKeeper.CheckSupplyInvariant(f.Ctx()))
}

func TestBurn(t *testing.T) {
	f := setup(t, 2)
	alice, bob := f.Accounts[0], f.Accounts[1]
	msg := createMsg(alice.Address, 1)
	ta := f.mustCreate(t, msg)
	taStr := types.TAString(ta)

	ctx := f.Ctx()
	_, err := f.msg.Burn(ctx, &types.MsgBurn{Owner: alice.Address.String(), Ta: taStr, Amount: sdkmath.NewInt(1_000)})
	require.NoError(t, err)
	burned := typedEvents[*types.EventTokenBurned](t, ctxEvents(ctx))
	require.Len(t, burned, 1)
	require.Equal(t, "1000", burned[0].Amount)
	require.Equal(t, msg.InitialSupply.SubRaw(1_000).String(), burned[0].TotalSupply)

	token, err := f.TokenKeeper.GetToken(f.Ctx(), ta)
	require.NoError(t, err)
	require.Equal(t, msg.InitialSupply.SubRaw(1_000), token.TotalSupply)
	require.Equal(t, token.TotalSupply, f.BankKeeper.GetSupply(f.Ctx(), token.Denom).Amount)
	require.True(t, f.ModuleBalance(types.ModuleName, token.Denom).IsZero(), "nothing stays in the module account")

	cases := map[string]struct {
		msg *types.MsgBurn
		err error
	}{
		"no balance":    {&types.MsgBurn{Owner: bob.Address.String(), Ta: taStr, Amount: sdkmath.OneInt()}, sdkerrors.ErrInsufficientFunds},
		"over supply":   {&types.MsgBurn{Owner: alice.Address.String(), Ta: taStr, Amount: msg.InitialSupply}, types.ErrInvalidAmount},
		"zero":          {&types.MsgBurn{Owner: alice.Address.String(), Ta: taStr, Amount: sdkmath.ZeroInt()}, types.ErrInvalidAmount},
		"unknown token": {&types.MsgBurn{Owner: alice.Address.String(), Ta: types.TAString(types.DeriveTA(bob.Address, [32]byte{})), Amount: sdkmath.OneInt()}, types.ErrTokenNotFound},
		"bad owner":     {&types.MsgBurn{Owner: "x", Ta: taStr, Amount: sdkmath.OneInt()}, types.ErrInvalidAddress},
	}
	for name, tc := range cases {
		t.Run(name, func(t *testing.T) {
			ctx, _ := f.Ctx().CacheContext()
			_, err := f.msg.Burn(ctx, tc.msg)
			require.ErrorIs(t, err, tc.err)
		})
	}

	// Burning everything that exists is allowed.
	_, err = f.msg.Burn(f.Ctx(), &types.MsgBurn{Owner: alice.Address.String(), Ta: taStr, Amount: token.TotalSupply})
	require.NoError(t, err)
	require.False(t, f.BankKeeper.HasSupply(f.Ctx(), token.Denom))
	require.NoError(t, f.TokenKeeper.CheckSupplyInvariant(f.Ctx()))
}

func TestRegisterExternal(t *testing.T) {
	f := setup(t, 1)
	alice := f.Accounts[0]
	msg := &types.MsgRegisterExternal{
		Authority:     f.gov,
		Denom:         ibcDenom,
		Symbol:        "ATOM",
		Name:          "Cosmos Hub Atom",
		Decimals:      6,
		Origin:        types.ORIGIN_IBC,
		OriginChain:   "cosmoshub-4",
		OriginAddress: "uatom",
	}

	notGov := *msg
	notGov.Authority = alice.Address.String()
	_, err := f.msg.RegisterExternal(f.Ctx(), &notGov)
	require.ErrorIs(t, err, types.ErrUnauthorized)

	for name, mutate := range map[string]func(m *types.MsgRegisterExternal){
		"origin standard": func(m *types.MsgRegisterExternal) { m.Origin = types.ORIGIN_STANDARD },
		"origin native":   func(m *types.MsgRegisterExternal) { m.Origin = types.ORIGIN_NATIVE },
		"plain denom":     func(m *types.MsgRegisterExternal) { m.Denom = "uatom" },
		"token denom":     func(m *types.MsgRegisterExternal) { m.Denom = "t/" + types.TAString(make([]byte, 32)) },
		"bad symbol":      func(m *types.MsgRegisterExternal) { m.Symbol = "atom" },
	} {
		bad := *msg
		mutate(&bad)
		ctx, _ := f.Ctx().CacheContext()
		_, err := f.msg.RegisterExternal(ctx, &bad)
		require.Error(t, err, name)
	}

	ctx := f.Ctx()
	res, err := f.msg.RegisterExternal(ctx, msg)
	require.NoError(t, err)
	govAddr := authtypes.NewModuleAddress("gov")
	require.Equal(t, types.TAString(types.DeriveTA(govAddr, types.ExternalSalt(ibcDenom))), res.Ta)
	created := typedEvents[*types.EventTokenCreated](t, ctxEvents(ctx))
	require.Len(t, created, 1)
	require.Equal(t, types.ORIGIN_IBC, created[0].Origin)
	require.Equal(t, "0", created[0].TotalSupply)

	token, err := f.TokenKeeper.GetTokenByDenom(f.Ctx(), ibcDenom)
	require.NoError(t, err)
	require.Equal(t, f.gov, token.MetadataAdmin)
	require.Empty(t, token.MintAdmin)
	md, found := f.BankKeeper.GetDenomMetaData(f.Ctx(), ibcDenom)
	require.True(t, found)
	require.Equal(t, "ATOM", md.Symbol)

	_, err = f.msg.RegisterExternal(f.Ctx(), msg)
	require.ErrorIs(t, err, types.ErrTaExists)

	// Governance edits the metadata of external tokens; nobody can burn them through x/token.
	_, err = f.msg.UpdateMetadata(f.Ctx(), &types.MsgUpdateMetadata{Authority: f.gov, Ta: res.Ta, Metadata: types.Metadata{Description: "IBC asset"}})
	require.NoError(t, err)
	ta, _ := types.ParseTA(res.Ta)
	err = f.TokenKeeper.BurnFrom(f.Ctx(), ta, sdkmath.OneInt(), alice.Address)
	require.ErrorIs(t, err, types.ErrInvalidOrigin)
	_, err = f.msg.Mint(f.Ctx(), &types.MsgMint{MintAdmin: f.gov, Ta: res.Ta, Amount: sdkmath.OneInt()})
	require.ErrorIs(t, err, types.ErrNotMintable)
}

func TestUpdateParams(t *testing.T) {
	f := setup(t, 1)
	alice := f.Accounts[0]
	p := types.DefaultParams()
	p.CreationFee = sdk.NewCoin(params.BaseDenom, sdkmath.ZeroInt())
	p.AllowedImageSchemes = []string{"https", "ipfs", "ar"}

	_, err := f.msg.UpdateParams(f.Ctx(), &types.MsgUpdateParams{Authority: alice.Address.String(), Params: p})
	require.ErrorIs(t, err, types.ErrUnauthorized)
	bad := p
	bad.AllowedImageSchemes = []string{"http"}
	_, err = f.msg.UpdateParams(f.Ctx(), &types.MsgUpdateParams{Authority: f.gov, Params: bad})
	require.ErrorIs(t, err, types.ErrInvalidParams)

	_, err = f.msg.UpdateParams(f.Ctx(), &types.MsgUpdateParams{Authority: f.gov, Params: p})
	require.NoError(t, err)
	got, err := f.query.Params(f.Ctx(), &types.QueryParamsRequest{})
	require.NoError(t, err)
	require.Equal(t, p, got.Params)

	// A zero fee means no transfer to the treasury; ar:// images are accepted now.
	before := f.ModuleBalance(accounts.Treasury, params.BaseDenom)
	msg := createMsg(alice.Address, 9)
	msg.Metadata.ImageUri = "ar://bNbA3TEQVL60xlgCcqdz4ZPHFZ711cZ3hmkpGttDt_U"
	f.mustCreate(t, msg)
	require.Equal(t, before, f.ModuleBalance(accounts.Treasury, params.BaseDenom))
}

func TestQueries(t *testing.T) {
	f := setup(t, 2)
	alice, bob := f.Accounts[0], f.Accounts[1]
	var aliceTAs [][]byte
	for i := byte(1); i <= 3; i++ {
		aliceTAs = append(aliceTAs, f.mustCreate(t, createMsg(alice.Address, i)))
	}
	bobTA := f.mustCreate(t, createMsg(bob.Address, 1))

	ctx := f.Ctx()
	res, err := f.query.Token(ctx, &types.QueryTokenRequest{Id: types.TAString(bobTA)})
	require.NoError(t, err)
	require.Equal(t, bob.Address.String(), res.Token.Creator)
	byDenom, err := f.query.Token(ctx, &types.QueryTokenRequest{Id: types.DenomFromTA(bobTA)})
	require.NoError(t, err)
	require.Equal(t, res.Token, byDenom.Token)

	_, err = f.query.Token(ctx, &types.QueryTokenRequest{Id: types.TAString(types.DeriveTA(bob.Address, [32]byte{}))})
	require.Equal(t, codes.NotFound, status.Code(err))
	_, err = f.query.Token(ctx, &types.QueryTokenRequest{Id: "t/unknown"})
	require.Equal(t, codes.NotFound, status.Code(err))
	_, err = f.query.Token(ctx, &types.QueryTokenRequest{Id: "not-an-address"})
	require.Equal(t, codes.InvalidArgument, status.Code(err))
	_, err = f.query.Token(ctx, &types.QueryTokenRequest{})
	require.Equal(t, codes.InvalidArgument, status.Code(err))
	_, err = f.query.Token(ctx, &types.QueryTokenRequest{Id: alice.Address.String()})
	require.Equal(t, codes.InvalidArgument, status.Code(err), "a 20-byte account is not a TA")

	// Pagination over all tokens.
	page1, err := f.query.Tokens(ctx, &types.QueryTokensRequest{Pagination: &query.PageRequest{Limit: 3, CountTotal: true}})
	require.NoError(t, err)
	require.Len(t, page1.Tokens, 3)
	require.Equal(t, uint64(4), page1.Pagination.Total)
	require.NotEmpty(t, page1.Pagination.NextKey)
	page2, err := f.query.Tokens(ctx, &types.QueryTokensRequest{Pagination: &query.PageRequest{Key: page1.Pagination.NextKey, Limit: 3}})
	require.NoError(t, err)
	require.Len(t, page2.Tokens, 1)
	require.Empty(t, page2.Pagination.NextKey)

	// Tokens of one creator only.
	byCreator, err := f.query.TokensByCreator(ctx, &types.QueryTokensByCreatorRequest{Creator: alice.Address.String(), Pagination: &query.PageRequest{CountTotal: true}})
	require.NoError(t, err)
	require.Len(t, byCreator.Tokens, 3)
	require.Equal(t, uint64(3), byCreator.Pagination.Total)
	for _, tok := range byCreator.Tokens {
		require.Equal(t, alice.Address.String(), tok.Creator)
	}
	none, err := f.query.TokensByCreator(ctx, &types.QueryTokensByCreatorRequest{Creator: f.gov})
	require.NoError(t, err)
	require.Empty(t, none.Tokens)
	_, err = f.query.TokensByCreator(ctx, &types.QueryTokensByCreatorRequest{Creator: "x"})
	require.Equal(t, codes.InvalidArgument, status.Code(err))

	// The reported supply comes from x/bank (authoritative for external denoms too).
	_, err = f.msg.Burn(f.Ctx(), &types.MsgBurn{Owner: alice.Address.String(), Ta: types.TAString(aliceTAs[0]), Amount: sdkmath.NewInt(10)})
	require.NoError(t, err)
	after, err := f.query.Token(f.Ctx(), &types.QueryTokenRequest{Id: types.TAString(aliceTAs[0])})
	require.NoError(t, err)
	require.Equal(t, createMsg(alice.Address, 1).InitialSupply.SubRaw(10), after.Token.TotalSupply)
}

func TestGenesisRoundTrip(t *testing.T) {
	f := setup(t, 1)
	alice := f.Accounts[0]
	f.mustCreate(t, createMsg(alice.Address, 1))
	mintable := createMsg(alice.Address, 2)
	mintable.Mintable = true
	f.mustCreate(t, mintable)
	_, err := f.msg.RegisterExternal(f.Ctx(), &types.MsgRegisterExternal{
		Authority: f.gov, Denom: ibcDenom, Symbol: "ATOM", Name: "Atom", Decimals: 6, Origin: types.ORIGIN_IBC,
	})
	require.NoError(t, err)

	exported, err := f.TokenKeeper.ExportGenesis(f.Ctx())
	require.NoError(t, err)
	require.Len(t, exported.Tokens, 3)
	require.NoError(t, exported.Validate())

	// Import into a fresh chain: registry, indexes and bank metadata are rebuilt.
	g := setup(t, 1)
	require.NoError(t, g.TokenKeeper.InitGenesis(g.Ctx(), *exported))
	reexported, err := g.TokenKeeper.ExportGenesis(g.Ctx())
	require.NoError(t, err)
	require.Equal(t, exported, reexported)
	for _, tok := range exported.Tokens {
		byDenom, err := g.TokenKeeper.GetTokenByDenom(g.Ctx(), tok.Denom)
		require.NoError(t, err)
		require.Equal(t, tok, byDenom)
		_, found := g.BankKeeper.GetDenomMetaData(g.Ctx(), tok.Denom)
		require.True(t, found)
	}
	byCreator, err := g.query.TokensByCreator(g.Ctx(), &types.QueryTokensByCreatorRequest{Creator: alice.Address.String()})
	require.NoError(t, err)
	require.Len(t, byCreator.Tokens, 2)

	// Importing the same tokens twice fails.
	require.ErrorIs(t, g.TokenKeeper.InitGenesis(g.Ctx(), *exported), types.ErrTaExists)
}

func TestSendRestriction(t *testing.T) {
	f := setup(t, 1)
	alice := f.Accounts[0]
	ta := f.mustCreate(t, createMsg(alice.Address, 1))
	coins := sdk.NewCoins(sdk.NewCoin(params.BaseDenom, sdkmath.NewInt(1)))

	err := f.BankKeeper.SendCoins(f.Ctx(), alice.Address, sdk.AccAddress(ta), coins)
	require.ErrorIs(t, err, types.ErrSendToTA)

	// A 32-byte address that is not a registered token (e.g. a derived account) is fine.
	other := types.DeriveTA(alice.Address, [32]byte{31: 77})
	require.NoError(t, f.BankKeeper.SendCoins(f.Ctx(), alice.Address, sdk.AccAddress(other), coins))
	// Ordinary 20-byte accounts are untouched.
	require.NoError(t, f.BankKeeper.SendCoins(f.Ctx(), alice.Address, sdk.AccAddress([]byte("some-20-byte-account")), coins))
}

func TestSupplyInvariant(t *testing.T) {
	f := setup(t, 1)
	alice := f.Accounts[0]
	ta := f.mustCreate(t, createMsg(alice.Address, 1))
	require.NoError(t, f.TokenKeeper.CheckSupplyInvariant(f.Ctx()))

	ctx, _ := f.Ctx().CacheContext()
	token, err := f.TokenKeeper.GetToken(ctx, ta)
	require.NoError(t, err)
	token.TotalSupply = token.TotalSupply.AddRaw(1)
	require.NoError(t, f.TokenKeeper.Tokens.Set(ctx, ta, token))
	require.ErrorContains(t, f.TokenKeeper.CheckSupplyInvariant(ctx), "supply invariant broken")
}

// TestKeeperAPI covers the cross-module API used by the launchpad (P11) and the bridge (P13).
func TestKeeperAPI(t *testing.T) {
	f := setup(t, 1)
	alice := f.Accounts[0]
	launchpad := authtypes.NewModuleAddress(accounts.Launchpad)
	bridge := authtypes.NewModuleAddress(accounts.Bridge)

	ctx := f.Ctx()
	token, err := f.TokenKeeper.CreateTokenFor(ctx, types.CreateTokenRequest{
		Creator:         alice.Address,
		Salt:            [32]byte{31: 5},
		Symbol:          "MOON",
		Name:            "Moon",
		Decimals:        6,
		Origin:          types.ORIGIN_LAUNCHPAD,
		InitialSupply:   sdkmath.NewInt(1_000),
		RecipientModule: accounts.Launchpad,
		MetadataAdmin:   alice.Address,
		MintAdmin:       launchpad,
	})
	require.NoError(t, err)
	require.Equal(t, types.ORIGIN_LAUNCHPAD, token.Origin)
	require.Equal(t, launchpad.String(), token.MintAdmin)
	require.Equal(t, sdkmath.NewInt(1_000), f.Balance(launchpad, token.Denom))
	require.Len(t, typedEvents[*types.EventTokenCreated](t, ctxEvents(ctx)), 1)

	ta, err := types.ParseTA(token.Ta)
	require.NoError(t, err)
	has, err := f.TokenKeeper.HasTA(f.Ctx(), ta)
	require.NoError(t, err)
	require.True(t, has)

	ctx = f.Ctx()
	require.NoError(t, f.TokenKeeper.MintTo(ctx, ta, sdkmath.NewInt(500), alice.Address))
	minted := typedEvents[*types.EventTokenMinted](t, ctxEvents(ctx))
	require.Len(t, minted, 1)
	require.Equal(t, launchpad.String(), minted[0].By)
	require.NoError(t, f.TokenKeeper.BurnFrom(f.Ctx(), ta, sdkmath.NewInt(200), alice.Address))
	got, err := f.TokenKeeper.GetToken(f.Ctx(), ta)
	require.NoError(t, err)
	require.Equal(t, sdkmath.NewInt(1_300), got.TotalSupply)

	// Bridge-wrapped token: deterministic TA from BridgeSalt, minted by the bridge module.
	wrapped, err := f.TokenKeeper.CreateTokenFor(f.Ctx(), types.CreateTokenRequest{
		Creator:       bridge,
		Salt:          types.BridgeSalt("solana", "So11111111111111111111111111111111111111112"),
		Symbol:        "WSOL",
		Name:          "Wrapped SOL (bridged)",
		Decimals:      9,
		Origin:        types.ORIGIN_BRIDGE,
		OriginChain:   "solana",
		OriginAddress: "So11111111111111111111111111111111111111112",
		MintAdmin:     bridge,
	})
	require.NoError(t, err)
	require.Equal(t, types.TAString(types.DeriveTA(bridge, types.BridgeSalt("solana", "So11111111111111111111111111111111111111112"))), wrapped.Ta)
	require.True(t, wrapped.TotalSupply.IsZero())
	require.Empty(t, wrapped.MetadataAdmin)

	for name, req := range map[string]types.CreateTokenRequest{
		"ibc origin":         {Creator: alice.Address, Symbol: "X", Name: "X", Origin: types.ORIGIN_IBC},
		"native origin":      {Creator: alice.Address, Symbol: "X", Name: "X", Origin: types.ORIGIN_NATIVE},
		"unspecified origin": {Creator: alice.Address, Symbol: "X", Name: "X"},
		"empty creator":      {Symbol: "X", Name: "X", Origin: types.ORIGIN_LAUNCHPAD},
		"unknown module":     {Creator: alice.Address, Symbol: "X", Name: "X", Origin: types.ORIGIN_LAUNCHPAD, RecipientModule: "nope"},
		"both recipients":    {Creator: alice.Address, Symbol: "X", Name: "X", Origin: types.ORIGIN_LAUNCHPAD, RecipientModule: accounts.Launchpad, Recipient: alice.Address},
		"blocked account":    {Creator: alice.Address, Symbol: "X", Name: "X", Origin: types.ORIGIN_LAUNCHPAD, InitialSupply: sdkmath.OneInt(), Recipient: launchpad},
	} {
		ctx, _ := f.Ctx().CacheContext()
		_, err := f.TokenKeeper.CreateTokenFor(ctx, req)
		require.Error(t, err, name)
	}
	require.NoError(t, f.TokenKeeper.CheckSupplyInvariant(f.Ctx()))
}
