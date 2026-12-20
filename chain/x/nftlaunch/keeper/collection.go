package keeper

import (
	"context"

	"cosmossdk.io/collections"
	sdkmath "cosmossdk.io/math"
	"cosmossdk.io/x/nft"
	sdk "github.com/cosmos/cosmos-sdk/types"

	"github.com/slipperyjar/degen-chain/chain/x/nftlaunch/types"
)

// CreateCollection registers a collection at DeriveCollectionAddress(creator, salt) and creates
// its x/nft class. msg fields are validated here; the signer check is done by the SDK.
func (k Keeper) CreateCollection(ctx context.Context, msg *types.MsgCreateCollection) (types.Collection, error) {
	creator, err := k.addressCodec.StringToBytes(msg.Creator)
	if err != nil {
		return types.Collection{}, types.ErrInvalidAddress.Wrapf("creator: %v", err)
	}
	salt, err := types.SaltFromBytes(msg.Salt)
	if err != nil {
		return types.Collection{}, err
	}
	address := types.CollectionAddressString(types.DeriveCollectionAddress(creator, salt))
	if has, err := k.Collections.Has(ctx, address); err != nil {
		return types.Collection{}, err
	} else if has || k.nftKeeper.HasClass(ctx, address) {
		return types.Collection{}, types.ErrCollectionExists.Wrap(address)
	}

	royaltyRecipient := msg.RoyaltyRecipient
	if royaltyRecipient == "" {
		royaltyRecipient = msg.Creator
	}
	recipient, err := k.addressCodec.StringToBytes(royaltyRecipient)
	if err != nil {
		return types.Collection{}, types.ErrInvalidAddress.Wrapf("royalty_recipient: %v", err)
	}
	// Royalties are paid on every sale: a recipient that cannot receive funds would block them.
	if err := k.CheckUserAccount(ctx, recipient); err != nil {
		return types.Collection{}, types.ErrInvalidAddress.Wrapf("royalty_recipient: %v", err)
	}

	sdkCtx := sdk.UnwrapSDKContext(ctx)
	c := types.Collection{
		Address:          address,
		Creator:          msg.Creator,
		Symbol:           msg.Symbol,
		Name:             msg.Name,
		Description:      msg.Description,
		ImageUri:         msg.ImageUri,
		BaseUri:          msg.BaseUri,
		PlaceholderUri:   msg.PlaceholderUri,
		MaxSupply:        msg.MaxSupply,
		RoyaltyBps:       msg.RoyaltyBps,
		RoyaltyRecipient: royaltyRecipient,
		Transferable:     msg.Transferable,
		AdminMint:        msg.AdminMint,
		Phases:           msg.Phases,
		Proceeds:         sdkmath.ZeroInt(),
		PhaseMinted:      make([]uint32, len(msg.Phases)),
		CreatedHeight:    sdkCtx.BlockHeight(),
		CreatedTime:      sdkCtx.BlockTime(),
	}
	if err := c.Validate(); err != nil {
		return types.Collection{}, err
	}
	if err := k.nftKeeper.SaveClass(ctx, nft.Class{
		Id:          c.Address,
		Name:        c.Name,
		Symbol:      c.Symbol,
		Description: c.Description,
		Uri:         c.ImageUri,
	}); err != nil {
		return types.Collection{}, err
	}
	if err := k.Collections.Set(ctx, c.Address, c); err != nil {
		return types.Collection{}, err
	}
	if err := k.CollectionsByCreator.Set(ctx, collections.Join(creator, c.Address)); err != nil {
		return types.Collection{}, err
	}
	return c, sdkCtx.EventManager().EmitTypedEvent(&types.EventCollectionCreated{
		Collection:       c.Address,
		Creator:          c.Creator,
		Symbol:           c.Symbol,
		Name:             c.Name,
		Description:      c.Description,
		ImageUri:         c.ImageUri,
		BaseUri:          c.BaseUri,
		PlaceholderUri:   c.PlaceholderUri,
		MaxSupply:        c.MaxSupply,
		RoyaltyBps:       c.RoyaltyBps,
		RoyaltyRecipient: c.RoyaltyRecipient,
		Transferable:     c.Transferable,
		AdminMint:        c.AdminMint,
		Phases:           c.Phases,
	})
}

// creatorCollection loads a collection and checks that signer is its creator.
func (k Keeper) creatorCollection(ctx context.Context, signer, address string) (types.Collection, error) {
	if _, err := k.addressCodec.StringToBytes(signer); err != nil {
		return types.Collection{}, types.ErrInvalidAddress.Wrapf("creator: %v", err)
	}
	c, err := k.GetCollection(ctx, address)
	if err != nil {
		return c, err
	}
	if c.Creator != signer {
		return c, types.ErrUnauthorized.Wrapf("%s is not the creator of %s", signer, address)
	}
	return c, nil
}

// UpdatePhases replaces the phases of a collection before its first phase starts. No phase mint
// can have happened by then, so the per-phase counters restart at zero.
func (k Keeper) UpdatePhases(ctx context.Context, signer, address string, phases []types.Phase) error {
	c, err := k.creatorCollection(ctx, signer, address)
	if err != nil {
		return err
	}
	now := sdk.UnwrapSDKContext(ctx).BlockTime()
	if len(c.Phases) > 0 && !now.Before(c.Phases[0].StartTime) {
		return types.ErrPhasesLocked.Wrapf("first phase of %s started at %s", address, c.Phases[0].StartTime)
	}
	if err := types.ValidatePhases(phases); err != nil {
		return err
	}
	c.Phases = phases
	c.PhaseMinted = make([]uint32, len(phases))
	if err := k.Collections.Set(ctx, c.Address, c); err != nil {
		return err
	}
	return sdk.UnwrapSDKContext(ctx).EventManager().EmitTypedEvent(&types.EventPhasesUpdated{
		Collection: c.Address,
		Phases:     c.Phases,
	})
}

// Reveal sets the base URI of a collection whose metadata is not frozen.
func (k Keeper) Reveal(ctx context.Context, signer, address, baseURI string) error {
	c, err := k.creatorCollection(ctx, signer, address)
	if err != nil {
		return err
	}
	if c.MetadataFrozen {
		return types.ErrMetadataFrozen.Wrap(address)
	}
	if err := types.ValidateBaseURI(baseURI); err != nil {
		return err
	}
	c.BaseUri = baseURI
	if err := k.Collections.Set(ctx, c.Address, c); err != nil {
		return err
	}
	return sdk.UnwrapSDKContext(ctx).EventManager().EmitTypedEvent(&types.EventRevealed{
		Collection: c.Address,
		BaseUri:    c.BaseUri,
	})
}

// FreezeMetadata makes the metadata of a collection immutable.
func (k Keeper) FreezeMetadata(ctx context.Context, signer, address string) error {
	c, err := k.creatorCollection(ctx, signer, address)
	if err != nil {
		return err
	}
	if c.MetadataFrozen {
		return types.ErrMetadataFrozen.Wrapf("%s is already frozen", address)
	}
	c.MetadataFrozen = true
	if err := k.Collections.Set(ctx, c.Address, c); err != nil {
		return err
	}
	return sdk.UnwrapSDKContext(ctx).EventManager().EmitTypedEvent(&types.EventMetadataFrozen{Collection: c.Address})
}

// WithdrawProceeds pays all proceeds of a collection to its creator.
func (k Keeper) WithdrawProceeds(ctx context.Context, signer, address string) (sdkmath.Int, error) {
	c, err := k.creatorCollection(ctx, signer, address)
	if err != nil {
		return sdkmath.Int{}, err
	}
	if !c.Proceeds.IsPositive() {
		return sdkmath.Int{}, types.ErrNoProceeds.Wrap(address)
	}
	creator, err := k.addressCodec.StringToBytes(c.Creator)
	if err != nil {
		return sdkmath.Int{}, err
	}
	amount := c.Proceeds
	c.Proceeds = sdkmath.ZeroInt()
	if err := k.Collections.Set(ctx, c.Address, c); err != nil {
		return sdkmath.Int{}, err
	}
	if err := k.bankKeeper.SendCoinsFromModuleToAccount(ctx, types.ModuleName, creator, nativeCoins(amount)); err != nil {
		return sdkmath.Int{}, err
	}
	return amount, sdk.UnwrapSDKContext(ctx).EventManager().EmitTypedEvent(&types.EventProceedsWithdrawn{
		Collection: c.Address,
		Creator:    c.Creator,
		Amount:     amount.String(),
	})
}
