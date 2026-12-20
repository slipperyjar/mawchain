package keeper

import (
	"context"
	"errors"
	"strconv"

	"cosmossdk.io/collections"
	sdkmath "cosmossdk.io/math"
	"cosmossdk.io/x/nft"
	sdk "github.com/cosmos/cosmos-sdk/types"

	"github.com/slipperyjar/degen-chain/chain/accounts"
	"github.com/slipperyjar/degen-chain/chain/app/params"
	"github.com/slipperyjar/degen-chain/chain/x/nftlaunch/types"
)

// nativeCoins wraps an amount of the native base denom (phase prices are always in it).
func nativeCoins(amount sdkmath.Int) sdk.Coins {
	return sdk.NewCoins(sdk.NewCoin(params.BaseDenom, amount))
}

// MintRequest is the input of Keeper.Mint (MsgMint without the encoding).
type MintRequest struct {
	Minter     sdk.AccAddress
	Collection string
	PhaseIndex uint32
	Quantity   uint32
	Proof      [][]byte
}

// MintResult lists the minted ids and the payment split.
type MintResult struct {
	IDs  []string
	Paid sdkmath.Int
	Fee  sdkmath.Int
}

// Mint mints NFTs in the active phase (01 §10): the phase must be active at the block time,
// the minter must prove allowlist membership when the phase has a merkle root, stay within
// per_wallet_limit and max_supply, and pay price × quantity: mint_fee_bps (rounded up) to the
// treasury, the rest to the collection proceeds. Ids are assigned sequentially.
func (k Keeper) Mint(ctx context.Context, req MintRequest) (MintResult, error) {
	if req.Quantity < 1 || req.Quantity > types.MaxMintPerTx {
		return MintResult{}, types.ErrInvalidQuantity.Wrapf("quantity %d, want 1..%d", req.Quantity, types.MaxMintPerTx)
	}
	if err := k.CheckUserAccount(ctx, req.Minter); err != nil {
		return MintResult{}, err
	}
	c, err := k.GetCollection(ctx, req.Collection)
	if err != nil {
		return MintResult{}, err
	}
	if int(req.PhaseIndex) >= len(c.Phases) {
		return MintResult{}, types.ErrPhaseNotActive.Wrapf("%s has no phase %d", c.Address, req.PhaseIndex)
	}
	phase := c.Phases[req.PhaseIndex]
	sdkCtx := sdk.UnwrapSDKContext(ctx)
	if !phase.IsActive(sdkCtx.BlockTime()) {
		return MintResult{}, types.ErrPhaseNotActive.Wrapf("phase %d (%s) of %s is not active", req.PhaseIndex, phase.Name, c.Address)
	}

	minter, err := k.addressCodec.BytesToString(req.Minter)
	if err != nil {
		return MintResult{}, types.ErrInvalidAddress.Wrapf("minter: %v", err)
	}
	if phase.IsAllowlist() {
		proof, err := types.ProofFromBytes(req.Proof)
		if err != nil {
			return MintResult{}, err
		}
		var root types.Hash
		copy(root[:], phase.MerkleRoot)
		if !types.VerifyProof(root, types.AllowlistLeaf(minter), proof) {
			return MintResult{}, types.ErrNotAllowlisted.Wrapf("%s in phase %d of %s", minter, req.PhaseIndex, c.Address)
		}
	}

	counterKey := collections.Join3(c.Address, req.PhaseIndex, []byte(req.Minter))
	already, err := k.MintedBy.Get(ctx, counterKey)
	if err != nil && !errors.Is(err, collections.ErrNotFound) {
		return MintResult{}, err
	}
	if phase.PerWalletLimit > 0 && uint64(already)+uint64(req.Quantity) > uint64(phase.PerWalletLimit) {
		return MintResult{}, types.ErrWalletLimit.Wrapf("minted %d of %d in phase %d", already, phase.PerWalletLimit, req.PhaseIndex)
	}
	if uint64(c.Minted)+uint64(req.Quantity) > uint64(c.MaxSupply) {
		return MintResult{}, types.ErrSoldOut.Wrapf("%d of %d minted, %d requested", c.Minted, c.MaxSupply, req.Quantity)
	}

	p, err := k.Params.Get(ctx)
	if err != nil {
		return MintResult{}, err
	}
	paid := phase.Price.MulRaw(int64(req.Quantity))
	fee := types.MulBpsCeil(paid, p.MintFeeBps)
	proceeds := paid.Sub(fee)
	if fee.IsPositive() {
		if err := k.bankKeeper.SendCoinsFromAccountToModule(ctx, req.Minter, accounts.Treasury, nativeCoins(fee)); err != nil {
			return MintResult{}, err
		}
	}
	if proceeds.IsPositive() {
		if err := k.bankKeeper.SendCoinsFromAccountToModule(ctx, req.Minter, types.ModuleName, nativeCoins(proceeds)); err != nil {
			return MintResult{}, err
		}
		c.Proceeds = c.Proceeds.Add(proceeds)
	}

	ids, err := k.mintSequential(ctx, &c, func(int) sdk.AccAddress { return req.Minter }, int(req.Quantity))
	if err != nil {
		return MintResult{}, err
	}
	c.PhaseMinted[req.PhaseIndex] += req.Quantity
	if err := k.Collections.Set(ctx, c.Address, c); err != nil {
		return MintResult{}, err
	}
	if err := k.MintedBy.Set(ctx, counterKey, already+req.Quantity); err != nil {
		return MintResult{}, err
	}
	res := MintResult{IDs: ids, Paid: paid, Fee: fee}
	return res, sdkCtx.EventManager().EmitTypedEvent(&types.EventMinted{
		Collection: c.Address,
		Minter:     minter,
		Ids:        ids,
		PhaseIndex: req.PhaseIndex,
		Paid:       paid.String(),
		Fee:        fee.String(),
	})
}

// AdminMint mints one NFT to each recipient for free (badges, P17). Only the creator of a
// collection with admin_mint = true; recipients must be wallet addresses.
func (k Keeper) AdminMint(ctx context.Context, signer, address string, recipients []string) ([]string, error) {
	c, err := k.creatorCollection(ctx, signer, address)
	if err != nil {
		return nil, err
	}
	if !c.AdminMint {
		return nil, types.ErrAdminMintDisabled.Wrap(address)
	}
	if len(recipients) < 1 || len(recipients) > types.MaxAdminMintPerTx {
		return nil, types.ErrInvalidQuantity.Wrapf("%d recipients, want 1..%d", len(recipients), types.MaxAdminMintPerTx)
	}
	addrs := make([]sdk.AccAddress, len(recipients))
	for i, r := range recipients {
		bz, err := k.addressCodec.StringToBytes(r)
		if err != nil {
			return nil, types.ErrInvalidAddress.Wrapf("recipients[%d]: %v", i, err)
		}
		if err := k.CheckUserAccount(ctx, bz); err != nil {
			return nil, types.ErrInvalidAddress.Wrapf("recipients[%d]: %v", i, err)
		}
		addrs[i] = bz
	}
	if uint64(c.Minted)+uint64(len(addrs)) > uint64(c.MaxSupply) {
		return nil, types.ErrSoldOut.Wrapf("%d of %d minted, %d requested", c.Minted, c.MaxSupply, len(addrs))
	}
	ids, err := k.mintSequential(ctx, &c, func(i int) sdk.AccAddress { return addrs[i] }, len(addrs))
	if err != nil {
		return nil, err
	}
	if err := k.Collections.Set(ctx, c.Address, c); err != nil {
		return nil, err
	}
	return ids, sdk.UnwrapSDKContext(ctx).EventManager().EmitTypedEvent(&types.EventAdminMinted{
		Collection: c.Address,
		Creator:    c.Creator,
		Recipients: recipients,
		Ids:        ids,
	})
}

// mintSequential mints n NFTs with ids minted+1…minted+n in x/nft (owner(i) receives the i-th)
// and advances c.Minted. The x/nft NFT carries no URI: TokenURI derives it from the collection,
// so a reveal does not have to rewrite every NFT.
func (k Keeper) mintSequential(ctx context.Context, c *types.Collection, owner func(int) sdk.AccAddress, n int) ([]string, error) {
	ids := make([]string, n)
	for i := range n {
		c.Minted++ // callers checked minted + n <= max_supply <= MaxSupplyLimit
		id := strconv.FormatUint(uint64(c.Minted), 10)
		if err := k.nftKeeper.Mint(ctx, nft.NFT{ClassId: c.Address, Id: id}, owner(i)); err != nil {
			return nil, err
		}
		ids[i] = id
	}
	return ids, nil
}
