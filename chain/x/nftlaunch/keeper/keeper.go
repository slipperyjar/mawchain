// Package keeper implements x/nftlaunch: NFT collections with timed mint phases, merkle
// allowlists, reveal and admin mints (badges) on top of the standard x/nft store (01 §10).
package keeper

import (
	"context"
	"errors"
	"fmt"

	"cosmossdk.io/collections"
	"cosmossdk.io/core/address"
	corestore "cosmossdk.io/core/store"
	"github.com/cosmos/cosmos-sdk/codec"
	sdk "github.com/cosmos/cosmos-sdk/types"

	"github.com/slipperyjar/degen-chain/chain/accounts"
	"github.com/slipperyjar/degen-chain/chain/x/nftlaunch/types"
)

// Keeper of x/nftlaunch.
type Keeper struct {
	cdc          codec.BinaryCodec
	storeService corestore.KVStoreService
	addressCodec address.Codec
	authority    []byte

	authKeeper types.AccountKeeper
	bankKeeper types.BankKeeper
	nftKeeper  types.NFTKeeper

	Schema collections.Schema
	Params collections.Item[types.Params]
	// Collections maps collection address (x/nft class_id) → Collection.
	Collections collections.Map[string, types.Collection]
	// CollectionsByCreator is the set of (creator, collection address) pairs.
	CollectionsByCreator collections.KeySet[collections.Pair[[]byte, string]]
	// MintedBy maps (collection, phase index, minter) → NFTs minted in that phase.
	MintedBy collections.Map[collections.Triple[string, uint32, []byte], uint32]
}

// NewKeeper creates the x/nftlaunch keeper. authority may send MsgUpdateParams (gov by default).
func NewKeeper(
	cdc codec.BinaryCodec,
	storeService corestore.KVStoreService,
	addressCodec address.Codec,
	authority []byte,
	authKeeper types.AccountKeeper,
	bankKeeper types.BankKeeper,
	nftKeeper types.NFTKeeper,
) Keeper {
	if _, err := addressCodec.BytesToString(authority); err != nil {
		panic(fmt.Sprintf("invalid x/nftlaunch authority: %v", err))
	}
	if authKeeper.GetModuleAddress(types.ModuleName) == nil {
		panic("the x/nftlaunch module account is not registered")
	}

	sb := collections.NewSchemaBuilder(storeService)
	k := Keeper{
		cdc:          cdc,
		storeService: storeService,
		addressCodec: addressCodec,
		authority:    authority,
		authKeeper:   authKeeper,
		bankKeeper:   bankKeeper,
		nftKeeper:    nftKeeper,

		Params:      collections.NewItem(sb, types.ParamsKey, "params", codec.CollValue[types.Params](cdc)),
		Collections: collections.NewMap(sb, types.CollectionsKey, "collections", collections.StringKey, codec.CollValue[types.Collection](cdc)),
		CollectionsByCreator: collections.NewKeySet(sb, types.CollectionsByCreatorKey, "collections_by_creator",
			collections.PairKeyCodec(collections.BytesKey, collections.StringKey)),
		MintedBy: collections.NewMap(sb, types.MintedByKey, "minted_by",
			collections.TripleKeyCodec(collections.StringKey, collections.Uint32Key, collections.BytesKey), collections.Uint32Value),
	}
	schema, err := sb.Build()
	if err != nil {
		panic(err)
	}
	k.Schema = schema
	return k
}

// GetAuthority returns the bech32 authority address.
func (k Keeper) GetAuthority() string {
	s, _ := k.addressCodec.BytesToString(k.authority)
	return s
}

// GetCollection returns a collection or ErrCollectionNotFound.
func (k Keeper) GetCollection(ctx context.Context, address string) (types.Collection, error) {
	c, err := k.Collections.Get(ctx, address)
	if err != nil {
		if errors.Is(err, collections.ErrNotFound) {
			return c, types.ErrCollectionNotFound.Wrap(address)
		}
		return c, err
	}
	return c, nil
}

// Royalty returns the royalty of a class for x/nftmarket: royalty_bps and recipient of an
// x/nftlaunch collection, or (0, nil) for classes created elsewhere (01 §11).
func (k Keeper) Royalty(ctx context.Context, classID string) (uint32, sdk.AccAddress, error) {
	c, err := k.Collections.Get(ctx, classID)
	if err != nil {
		if errors.Is(err, collections.ErrNotFound) {
			return 0, nil, nil
		}
		return 0, nil, err
	}
	if c.RoyaltyBps == 0 {
		return 0, nil, nil
	}
	recipient, err := k.addressCodec.StringToBytes(c.RoyaltyRecipient)
	if err != nil {
		return 0, nil, err
	}
	return c.RoyaltyBps, recipient, nil
}

// IsTransferable reports whether NFTs of a class may move between accounts. Only x/nftlaunch
// collections with transferable = false (soulbound badges) are locked.
func (k Keeper) IsTransferable(ctx context.Context, classID string) (bool, error) {
	c, err := k.Collections.Get(ctx, classID)
	if err != nil {
		if errors.Is(err, collections.ErrNotFound) {
			return true, nil
		}
		return false, err
	}
	return c.Transferable, nil
}

// CheckUserAccount refuses addresses that cannot own NFTs or receive funds safely
// (accounts.CheckWallet): Token/Collection Addresses, blocked and other module accounts.
func (k Keeper) CheckUserAccount(ctx context.Context, addr sdk.AccAddress) error {
	if err := accounts.CheckWallet(ctx, k.authKeeper, k.bankKeeper, addr); err != nil {
		return types.ErrInvalidAddress.Wrap(err.Error())
	}
	return nil
}
