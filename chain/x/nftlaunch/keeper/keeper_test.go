package keeper_test

import (
	"testing"
	"time"

	sdkmath "cosmossdk.io/math"
	"cosmossdk.io/x/nft"
	sdk "github.com/cosmos/cosmos-sdk/types"
	authtypes "github.com/cosmos/cosmos-sdk/x/auth/types"
	"github.com/cosmos/cosmos-sdk/x/authz"
	govtypes "github.com/cosmos/cosmos-sdk/x/gov/types"
	"github.com/cosmos/gogoproto/proto"
	"github.com/stretchr/testify/require"

	"github.com/slipperyjar/degen-chain/chain/accounts"
	"github.com/slipperyjar/degen-chain/chain/app/params"
	"github.com/slipperyjar/degen-chain/chain/testutil/apptesting"
	"github.com/slipperyjar/degen-chain/chain/testutil/nfttest"
	"github.com/slipperyjar/degen-chain/chain/x/nftlaunch/keeper"
	"github.com/slipperyjar/degen-chain/chain/x/nftlaunch/types"
	tokentypes "github.com/slipperyjar/degen-chain/chain/x/token/types"
)

// txGas covers one NFT message with ante handlers.
const txGas = 400_000

type fixture struct {
	*apptesting.TestApp
	msg   types.MsgServer
	query types.QueryServer
}

func setup(t *testing.T, nAccounts int) fixture {
	t.Helper()
	a := apptesting.Setup(t, nAccounts)
	return fixture{TestApp: a, msg: keeper.NewMsgServerImpl(a.NFTLaunchKeeper), query: keeper.NewQueryServerImpl(a.NFTLaunchKeeper)}
}

func hasEvent(ctx sdk.Context, ev proto.Message) bool {
	name := proto.MessageName(ev)
	for _, e := range ctx.EventManager().Events() {
		if e.Type == name {
			return true
		}
	}
	return false
}

func degen(n int64) sdkmath.Int { return tokentypes.DisplayToBase(n) }

// TestCollectionLifecycle: a collection with an allowlist phase and a public phase → mints,
// limits, supply → reveal → freeze → withdraw (P03 §5).
func TestCollectionLifecycle(t *testing.T) {
	f := setup(t, 4)
	creator, alice, bob, carol := f.Accounts[0], f.Accounts[1], f.Accounts[2], f.Accounts[3]

	// Allowlist: alice and carol. Bob is not on it.
	tree, err := types.NewAllowlistTree([]string{alice.Address.String(), carol.Address.String()})
	require.NoError(t, err)
	root := tree.Root()
	proof := func(a sdk.AccAddress) [][]byte {
		p, ok := tree.Proof(types.AllowlistLeaf(a.String()))
		require.True(t, ok)
		out := make([][]byte, len(p))
		for i := range p {
			out[i] = p[i][:]
		}
		return out
	}

	t0 := f.Now().Add(time.Hour)
	t1 := t0.Add(time.Hour)
	msg := nfttest.CollectionMsg(creator.Address, 1, t0, degen(1))
	msg.MaxSupply = 6
	msg.Phases = []types.Phase{
		{Name: "Allowlist", StartTime: t0, EndTime: &t1, Price: degen(1), PerWalletLimit: 2, MerkleRoot: root[:]},
		{Name: "Public", StartTime: t1, Price: degen(2), PerWalletLimit: 3},
	}
	ctx := f.Ctx()
	res, err := f.msg.CreateCollection(ctx, msg)
	require.NoError(t, err)
	require.True(t, hasEvent(ctx, &types.EventCollectionCreated{}))
	salt, _ := types.SaltFromBytes(msg.Salt)
	require.Equal(t, types.CollectionAddressString(types.DeriveCollectionAddress(creator.Address, salt)), res.Address)
	coll := res.Address
	require.True(t, f.NFTKeeper.HasClass(f.Ctx(), coll), "x/nft class_id = Collection Address")

	// Same creator + salt again → exists.
	_, err = f.msg.CreateCollection(f.Ctx(), msg)
	require.ErrorIs(t, err, types.ErrCollectionExists)

	q, err := f.query.Collection(f.Ctx(), &types.QueryCollectionRequest{Address: coll})
	require.NoError(t, err)
	require.Equal(t, int32(-1), q.ActivePhase)
	require.False(t, q.Revealed)
	require.Equal(t, creator.Address.String(), q.Collection.RoyaltyRecipient, "defaults to the creator")

	// Before the first phase: no mint; phases may still change.
	_, err = f.msg.Mint(f.Ctx(), &types.MsgMint{Minter: alice.Address.String(), Collection: coll, PhaseIndex: 0, Quantity: 1, MerkleProof: proof(alice.Address)})
	require.ErrorIs(t, err, types.ErrPhaseNotActive)
	_, err = f.msg.UpdatePhases(f.Ctx(), &types.MsgUpdatePhases{Creator: alice.Address.String(), Collection: coll, Phases: msg.Phases})
	require.ErrorIs(t, err, types.ErrUnauthorized)
	_, err = f.msg.UpdatePhases(f.Ctx(), &types.MsgUpdatePhases{Creator: creator.Address.String(), Collection: coll, Phases: msg.Phases})
	require.NoError(t, err)

	// Allowlist phase.
	f.AdvanceTime(time.Hour)
	_, err = f.msg.UpdatePhases(f.Ctx(), &types.MsgUpdatePhases{Creator: creator.Address.String(), Collection: coll, Phases: msg.Phases})
	require.ErrorIs(t, err, types.ErrPhasesLocked)

	treasury := authtypes.NewModuleAddress(accounts.Treasury)
	treasuryBefore := f.Balance(treasury, params.BaseDenom)
	aliceBefore := f.Balance(alice.Address, params.BaseDenom)
	ctx = f.Ctx()
	mint, err := f.msg.Mint(ctx, &types.MsgMint{Minter: alice.Address.String(), Collection: coll, PhaseIndex: 0, Quantity: 2, MerkleProof: proof(alice.Address)})
	require.NoError(t, err)
	require.True(t, hasEvent(ctx, &types.EventMinted{}))
	require.Equal(t, []string{"1", "2"}, mint.Ids)
	require.Equal(t, degen(2), mint.Paid)
	fee := types.MulBpsCeil(degen(2), types.DefaultMintFeeBps)
	require.Equal(t, aliceBefore.Sub(degen(2)), f.Balance(alice.Address, params.BaseDenom))
	require.Equal(t, treasuryBefore.Add(fee), f.Balance(treasury, params.BaseDenom))
	require.Equal(t, degen(2).Sub(fee), f.ModuleBalance(types.ModuleName, params.BaseDenom))
	owner := f.NFTKeeper.GetOwner(f.Ctx(), coll, "1")
	require.Equal(t, alice.Address, owner)

	_, err = f.msg.Mint(f.Ctx(), &types.MsgMint{Minter: alice.Address.String(), Collection: coll, PhaseIndex: 0, Quantity: 1, MerkleProof: proof(alice.Address)})
	require.ErrorIs(t, err, types.ErrWalletLimit)
	// Bob with alice's proof, or with none: not on the list.
	_, err = f.msg.Mint(f.Ctx(), &types.MsgMint{Minter: bob.Address.String(), Collection: coll, PhaseIndex: 0, Quantity: 1, MerkleProof: proof(alice.Address)})
	require.ErrorIs(t, err, types.ErrNotAllowlisted)
	_, err = f.msg.Mint(f.Ctx(), &types.MsgMint{Minter: bob.Address.String(), Collection: coll, PhaseIndex: 0, Quantity: 1})
	require.ErrorIs(t, err, types.ErrNotAllowlisted)
	// The public phase is not active yet; quantity bounds.
	_, err = f.msg.Mint(f.Ctx(), &types.MsgMint{Minter: bob.Address.String(), Collection: coll, PhaseIndex: 1, Quantity: 1})
	require.ErrorIs(t, err, types.ErrPhaseNotActive)
	_, err = f.msg.Mint(f.Ctx(), &types.MsgMint{Minter: carol.Address.String(), Collection: coll, PhaseIndex: 0, Quantity: types.MaxMintPerTx + 1, MerkleProof: proof(carol.Address)})
	require.ErrorIs(t, err, types.ErrInvalidQuantity)
	// A module account (gov) can never mint, even with a proof slot.
	_, err = f.msg.Mint(f.Ctx(), &types.MsgMint{Minter: authtypes.NewModuleAddress(govtypes.ModuleName).String(), Collection: coll, PhaseIndex: 0, Quantity: 1})
	require.ErrorIs(t, err, types.ErrInvalidAddress)

	minted, err := f.query.MintedBy(f.Ctx(), &types.QueryMintedByRequest{Collection: coll, PhaseIndex: 0, Address: alice.Address.String()})
	require.NoError(t, err)
	require.Equal(t, uint32(2), minted.Count)
	q, err = f.query.Collection(f.Ctx(), &types.QueryCollectionRequest{Address: coll})
	require.NoError(t, err)
	require.Equal(t, int32(0), q.ActivePhase)

	// Public phase: per-wallet limit 3 is counted per phase; supply is 6.
	f.AdvanceTime(time.Hour)
	mint, err = f.msg.Mint(f.Ctx(), &types.MsgMint{Minter: bob.Address.String(), Collection: coll, PhaseIndex: 1, Quantity: 3})
	require.NoError(t, err)
	require.Equal(t, []string{"3", "4", "5"}, mint.Ids)
	require.Equal(t, degen(6), mint.Paid)
	_, err = f.msg.Mint(f.Ctx(), &types.MsgMint{Minter: alice.Address.String(), Collection: coll, PhaseIndex: 1, Quantity: 2})
	require.ErrorIs(t, err, types.ErrSoldOut)
	_, err = f.msg.Mint(f.Ctx(), &types.MsgMint{Minter: alice.Address.String(), Collection: coll, PhaseIndex: 1, Quantity: 1})
	require.NoError(t, err)
	_, err = f.msg.Mint(f.Ctx(), &types.MsgMint{Minter: carol.Address.String(), Collection: coll, PhaseIndex: 1, Quantity: 1})
	require.ErrorIs(t, err, types.ErrSoldOut)
	require.Equal(t, uint64(6), f.NFTKeeper.GetTotalSupply(f.Ctx(), coll))

	c, err := f.NFTLaunchKeeper.GetCollection(f.Ctx(), coll)
	require.NoError(t, err)
	require.Equal(t, uint32(6), c.Minted)
	require.Equal(t, []uint32{2, 4}, c.PhaseMinted)
	totalPaid := degen(2).Add(degen(6)).Add(degen(2))
	totalFee := fee.Add(types.MulBpsCeil(degen(6), types.DefaultMintFeeBps)).Add(types.MulBpsCeil(degen(2), types.DefaultMintFeeBps))
	require.Equal(t, totalPaid.Sub(totalFee), c.Proceeds)
	f.CheckInvariants()

	// Metadata: placeholder → reveal → reveal again → freeze → no more reveals.
	uri, err := f.query.TokenURI(f.Ctx(), &types.QueryTokenURIRequest{Collection: coll, Id: "3"})
	require.NoError(t, err)
	require.Equal(t, msg.PlaceholderUri, uri.Uri)
	_, err = f.query.TokenURI(f.Ctx(), &types.QueryTokenURIRequest{Collection: coll, Id: "7"})
	require.Error(t, err, "id 7 was never minted")
	_, err = f.msg.Reveal(f.Ctx(), &types.MsgReveal{Creator: alice.Address.String(), Collection: coll, BaseUri: "ipfs://bafyreveal/"})
	require.ErrorIs(t, err, types.ErrUnauthorized)
	_, err = f.msg.Reveal(f.Ctx(), &types.MsgReveal{Creator: creator.Address.String(), Collection: coll, BaseUri: "ipfs://bafyreveal"})
	require.ErrorIs(t, err, types.ErrInvalidCollection)
	ctx = f.Ctx()
	_, err = f.msg.Reveal(ctx, &types.MsgReveal{Creator: creator.Address.String(), Collection: coll, BaseUri: "ipfs://bafywrong/"})
	require.NoError(t, err)
	require.True(t, hasEvent(ctx, &types.EventRevealed{}))
	_, err = f.msg.Reveal(f.Ctx(), &types.MsgReveal{Creator: creator.Address.String(), Collection: coll, BaseUri: "ipfs://bafyreveal/"})
	require.NoError(t, err)
	uri, err = f.query.TokenURI(f.Ctx(), &types.QueryTokenURIRequest{Collection: coll, Id: "3"})
	require.NoError(t, err)
	require.Equal(t, "ipfs://bafyreveal/3.json", uri.Uri)
	_, err = f.msg.FreezeMetadata(f.Ctx(), &types.MsgFreezeMetadata{Creator: creator.Address.String(), Collection: coll})
	require.NoError(t, err)
	_, err = f.msg.Reveal(f.Ctx(), &types.MsgReveal{Creator: creator.Address.String(), Collection: coll, BaseUri: "ipfs://bafyrug/"})
	require.ErrorIs(t, err, types.ErrMetadataFrozen)
	_, err = f.msg.FreezeMetadata(f.Ctx(), &types.MsgFreezeMetadata{Creator: creator.Address.String(), Collection: coll})
	require.ErrorIs(t, err, types.ErrMetadataFrozen)

	// Withdraw: creator only, everything, once.
	_, err = f.msg.WithdrawProceeds(f.Ctx(), &types.MsgWithdrawProceeds{Creator: bob.Address.String(), Collection: coll})
	require.ErrorIs(t, err, types.ErrUnauthorized)
	creatorBefore := f.Balance(creator.Address, params.BaseDenom)
	w, err := f.msg.WithdrawProceeds(f.Ctx(), &types.MsgWithdrawProceeds{Creator: creator.Address.String(), Collection: coll})
	require.NoError(t, err)
	require.Equal(t, c.Proceeds, w.Amount)
	require.Equal(t, creatorBefore.Add(c.Proceeds), f.Balance(creator.Address, params.BaseDenom))
	require.True(t, f.ModuleBalance(types.ModuleName, params.BaseDenom).IsZero())
	_, err = f.msg.WithdrawProceeds(f.Ctx(), &types.MsgWithdrawProceeds{Creator: creator.Address.String(), Collection: coll})
	require.ErrorIs(t, err, types.ErrNoProceeds)
	f.CheckInvariants()

	byCreator, err := f.query.CollectionsByCreator(f.Ctx(), &types.QueryCollectionsByCreatorRequest{Creator: creator.Address.String()})
	require.NoError(t, err)
	require.Len(t, byCreator.Collections, 1)
	require.Equal(t, coll, byCreator.Collections[0].Address)
}

func TestFreeMintAndRoyaltyRecipient(t *testing.T) {
	f := setup(t, 2)
	creator, alice := f.Accounts[0], f.Accounts[1]

	// Royalty recipient must be a wallet: module accounts are refused.
	msg := nfttest.CollectionMsg(creator.Address, 2, f.Now(), sdkmath.ZeroInt())
	msg.RoyaltyRecipient = authtypes.NewModuleAddress(accounts.Treasury).String()
	_, err := f.msg.CreateCollection(f.Ctx(), msg)
	require.ErrorIs(t, err, types.ErrInvalidAddress)

	msg.RoyaltyRecipient = alice.Address.String()
	coll := nfttest.Create(t, f.TestApp, msg)
	before := f.Balance(alice.Address, params.BaseDenom)
	res, err := f.msg.Mint(f.Ctx(), &types.MsgMint{Minter: alice.Address.String(), Collection: coll, PhaseIndex: 0, Quantity: 10})
	require.NoError(t, err)
	require.Len(t, res.Ids, 10)
	require.True(t, res.Paid.IsZero())
	require.Equal(t, before, f.Balance(alice.Address, params.BaseDenom))

	bps, recipient, err := f.NFTLaunchKeeper.Royalty(f.Ctx(), coll)
	require.NoError(t, err)
	require.Equal(t, uint32(500), bps)
	require.Equal(t, alice.Address, recipient)
	bps, recipient, err = f.NFTLaunchKeeper.Royalty(f.Ctx(), "unknown-class")
	require.NoError(t, err)
	require.Zero(t, bps)
	require.Nil(t, recipient)

	// Admin mint is off for this collection.
	_, err = f.msg.AdminMint(f.Ctx(), &types.MsgAdminMint{Creator: creator.Address.String(), Collection: coll, Recipients: []string{alice.Address.String()}})
	require.ErrorIs(t, err, types.ErrAdminMintDisabled)
	f.CheckInvariants()
}

func TestCreateCollectionValidation(t *testing.T) {
	f := setup(t, 1)
	creator := f.Accounts[0]
	bad := map[string]func(*types.MsgCreateCollection){
		"short salt":      func(m *types.MsgCreateCollection) { m.Salt = m.Salt[1:] },
		"bad symbol":      func(m *types.MsgCreateCollection) { m.Symbol = "rats" },
		"bidi name":       func(m *types.MsgCreateCollection) { m.Name = "Rats\u202e" },
		"http image":      func(m *types.MsgCreateCollection) { m.ImageUri = "http://img.example/a.png" },
		"no uri":          func(m *types.MsgCreateCollection) { m.PlaceholderUri = "" },
		"royalty":         func(m *types.MsgCreateCollection) { m.RoyaltyBps = 1001 },
		"supply":          func(m *types.MsgCreateCollection) { m.MaxSupply = 0 },
		"overlap phases":  func(m *types.MsgCreateCollection) { m.Phases = append(m.Phases, m.Phases[0]) },
		"bad creator":     func(m *types.MsgCreateCollection) { m.Creator = "cosmos1xyz" },
		"price above cap": func(m *types.MsgCreateCollection) { m.Phases[0].Price = tokentypes.MaxSupply.AddRaw(1) },
	}
	for name, mut := range bad {
		m := nfttest.CollectionMsg(creator.Address, 3, f.Now(), degen(1))
		mut(m)
		_, err := f.msg.CreateCollection(f.Ctx(), m)
		require.Errorf(t, err, name)
	}
}

// TestSoulboundThroughAnte: a non-transferable collection with admin mint (badges). x/nft
// MsgSend is refused by the ante decorator in DeliverTx, also when wrapped in authz MsgExec.
// Transferable collections move normally, but never into a module account.
func TestSoulboundThroughAnte(t *testing.T) {
	f := setup(t, 3)
	creator, alice, bob := f.Accounts[0], f.Accounts[1], f.Accounts[2]

	badge := nfttest.CollectionMsg(creator.Address, 4, f.Now(), sdkmath.ZeroInt())
	badge.Transferable = false
	badge.AdminMint = true
	badge.Phases = nil
	coll := nfttest.Create(t, f.TestApp, badge)

	_, err := f.msg.AdminMint(f.Ctx(), &types.MsgAdminMint{Creator: alice.Address.String(), Collection: coll, Recipients: []string{alice.Address.String()}})
	require.ErrorIs(t, err, types.ErrUnauthorized)
	_, err = f.msg.AdminMint(f.Ctx(), &types.MsgAdminMint{Creator: creator.Address.String(), Collection: coll,
		Recipients: []string{authtypes.NewModuleAddress(accounts.Treasury).String()}})
	require.ErrorIs(t, err, types.ErrInvalidAddress)
	ctx := f.Ctx()
	res, err := f.msg.AdminMint(ctx, &types.MsgAdminMint{Creator: creator.Address.String(), Collection: coll,
		Recipients: []string{alice.Address.String(), bob.Address.String()}})
	require.NoError(t, err)
	require.Equal(t, []string{"1", "2"}, res.Ids)
	require.True(t, hasEvent(ctx, &types.EventAdminMinted{}))
	f.NextBlock()

	send := &nft.MsgSend{ClassId: coll, Id: "1", Sender: alice.Address.String(), Receiver: bob.Address.String()}
	tx := f.DeliverTx(alice, txGas, send)
	require.NotEqual(t, uint32(0), tx.Code)
	require.Contains(t, tx.Log, "not transferable")
	require.Equal(t, alice.Address, f.NFTKeeper.GetOwner(f.Ctx(), coll, "1"))

	// authz: alice lets bob send her NFTs; the nested MsgSend is still refused.
	grant, err := authz.NewMsgGrant(alice.Address, bob.Address, authz.NewGenericAuthorization(sdk.MsgTypeURL(&nft.MsgSend{})), nil)
	require.NoError(t, err)
	tx = f.DeliverTx(alice, txGas, grant)
	require.Equal(t, uint32(0), tx.Code, tx.Log)
	exec := authz.NewMsgExec(bob.Address, []sdk.Msg{send})
	tx = f.DeliverTx(bob, txGas, &exec)
	require.NotEqual(t, uint32(0), tx.Code)
	require.Contains(t, tx.Log, "not transferable")
	require.Equal(t, alice.Address, f.NFTKeeper.GetOwner(f.Ctx(), coll, "1"))

	// A transferable collection moves, but not into a module account.
	open := nfttest.CollectionMsg(creator.Address, 5, f.Now(), sdkmath.ZeroInt())
	openColl := nfttest.Create(t, f.TestApp, open)
	nfttest.Mint(t, f.TestApp, openColl, alice.Address, 1)
	f.NextBlock()
	tx = f.DeliverTx(alice, txGas, &nft.MsgSend{ClassId: openColl, Id: "1", Sender: alice.Address.String(),
		Receiver: authtypes.NewModuleAddress(accounts.NFTMarket).String()})
	require.NotEqual(t, uint32(0), tx.Code)
	tx = f.DeliverTx(alice, txGas, &nft.MsgSend{ClassId: openColl, Id: "1", Sender: alice.Address.String(), Receiver: bob.Address.String()})
	require.Equal(t, uint32(0), tx.Code, tx.Log)
	require.Equal(t, bob.Address, f.NFTKeeper.GetOwner(f.Ctx(), openColl, "1"))
	f.CheckInvariants()
}

func TestGenesisRoundTrip(t *testing.T) {
	f := setup(t, 2)
	creator, alice := f.Accounts[0], f.Accounts[1]
	coll := nfttest.PublicCollection(t, f.TestApp, creator.Address, 6, degen(1))
	nfttest.Mint(t, f.TestApp, coll, alice.Address, 3)

	gs, err := f.NFTLaunchKeeper.ExportGenesis(f.Ctx())
	require.NoError(t, err)
	require.NoError(t, gs.Validate())
	require.Len(t, gs.Collections, 1)
	require.Len(t, gs.MintedBy, 1)
	require.Equal(t, uint32(3), gs.MintedBy[0].Count)

	g := setup(t, 0)
	require.NoError(t, g.NFTLaunchKeeper.InitGenesis(g.Ctx(), *gs))
	again, err := g.NFTLaunchKeeper.ExportGenesis(g.Ctx())
	require.NoError(t, err)
	require.Equal(t, gs, again)
	require.True(t, g.NFTKeeper.HasClass(g.Ctx(), coll), "init genesis recreates a missing x/nft class")
}
