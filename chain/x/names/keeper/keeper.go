// Package keeper implements x/names: ".degen" names with yearly fees, grace periods, records
// and primary (reverse) names. Expiry is lazy: nothing runs per block (01 §9).
package keeper

import (
	"context"
	"errors"
	"fmt"
	"time"

	"cosmossdk.io/collections"
	"cosmossdk.io/core/address"
	corestore "cosmossdk.io/core/store"
	"github.com/cosmos/cosmos-sdk/codec"
	sdk "github.com/cosmos/cosmos-sdk/types"

	"github.com/slipperyjar/degen-chain/chain/accounts"
	"github.com/slipperyjar/degen-chain/chain/x/names/types"
)

// Keeper of x/names.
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
	// Names maps name → record.
	Names collections.Map[string, types.NameRecord]
	// NamesByOwner is the set of (owner, name).
	NamesByOwner collections.KeySet[collections.Pair[[]byte, string]]
	// Primary maps address → primary name. An entry can be stale after expiry (lazy): readers
	// check the record, writers clean it up.
	Primary collections.Map[[]byte, string]
}

// NewKeeper creates the x/names keeper. authority may send MsgUpdateParams (gov by default).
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
		panic(fmt.Sprintf("invalid x/names authority: %v", err))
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

		Params: collections.NewItem(sb, types.ParamsKey, "params", codec.CollValue[types.Params](cdc)),
		Names:  collections.NewMap(sb, types.NamesKey, "names", collections.StringKey, codec.CollValue[types.NameRecord](cdc)),
		NamesByOwner: collections.NewKeySet(sb, types.NamesByOwnerKey, "names_by_owner",
			collections.PairKeyCodec(collections.BytesKey, collections.StringKey)),
		Primary: collections.NewMap(sb, types.PrimaryKey, "primary", collections.BytesKey, collections.StringValue),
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

func blockTime(ctx context.Context) time.Time {
	return sdk.UnwrapSDKContext(ctx).BlockTime()
}

// getRecord returns the record of name, or found = false.
func (k Keeper) getRecord(ctx context.Context, name string) (types.NameRecord, bool, error) {
	r, err := k.Names.Get(ctx, name)
	if errors.Is(err, collections.ErrNotFound) {
		return r, false, nil
	}
	return r, err == nil, err
}

// Status returns the status of a name at the block time.
func (k Keeper) Status(ctx context.Context, r types.NameRecord) (types.NameStatus, error) {
	p, err := k.Params.Get(ctx)
	if err != nil {
		return types.NAME_STATUS_UNSPECIFIED, err
	}
	return r.Status(blockTime(ctx), p.GracePeriod), nil
}

// PrimaryName returns the primary name of addr if it is set, still owned by addr and active.
func (k Keeper) PrimaryName(ctx context.Context, addr sdk.AccAddress) (types.NameRecord, bool, error) {
	name, err := k.Primary.Get(ctx, addr)
	if errors.Is(err, collections.ErrNotFound) {
		return types.NameRecord{}, false, nil
	} else if err != nil {
		return types.NameRecord{}, false, err
	}
	r, found, err := k.getRecord(ctx, name)
	if err != nil || !found {
		return r, false, err
	}
	owner, err := k.addressCodec.BytesToString(addr)
	if err != nil {
		return r, false, err
	}
	st, err := k.Status(ctx, r)
	if err != nil {
		return r, false, err
	}
	return r, r.Owner == owner && st == types.NAME_STATUS_ACTIVE, nil
}

// AvatarVerified reports whether records.avatar points to an NFT the record owner owns now.
func (k Keeper) AvatarVerified(ctx context.Context, r types.NameRecord) bool {
	if r.Records.Avatar == "" {
		return false
	}
	classID, nftID, err := types.ParseAvatar(r.Records.Avatar)
	if err != nil {
		return false
	}
	owner := k.nftKeeper.GetOwner(ctx, classID, nftID)
	if owner == nil {
		return false
	}
	s, err := k.addressCodec.BytesToString(owner)
	return err == nil && s == r.Owner
}

// cleanupPrimary deletes the primary entry of addr when it is stale: the name is gone, owned by
// someone else or past its grace period (the lazy "clean on read" hook of 01 §9). During grace
// the entry stays, so a renewal by the same owner keeps the primary name.
func (k Keeper) cleanupPrimary(ctx context.Context, addr sdk.AccAddress) error {
	name, err := k.Primary.Get(ctx, addr)
	if errors.Is(err, collections.ErrNotFound) {
		return nil
	} else if err != nil {
		return err
	}
	r, found, err := k.getRecord(ctx, name)
	if err != nil {
		return err
	}
	owner, err := k.addressCodec.BytesToString(addr)
	if err != nil {
		return err
	}
	if found {
		st, err := k.Status(ctx, r)
		if err != nil {
			return err
		}
		if r.Owner == owner && st != types.NAME_STATUS_AVAILABLE {
			return nil
		}
		// The record outlived its grace period but is not purged yet: drop its flag too, so
		// Primary[a] = n ⇔ names[n].primary_for = a keeps holding (invariant, genesis export).
		if r.PrimaryFor == owner {
			r.PrimaryFor = ""
			if err := k.Names.Set(ctx, name, r); err != nil {
				return err
			}
		}
	}
	return k.Primary.Remove(ctx, addr)
}

// purge deletes a record that passed its grace period, with its owner index and primary entry.
func (k Keeper) purge(ctx context.Context, r types.NameRecord) error {
	owner, err := k.addressCodec.StringToBytes(r.Owner)
	if err != nil {
		return err
	}
	if err := k.clearPrimaryIfPointsTo(ctx, owner, r.Name); err != nil {
		return err
	}
	if err := k.NamesByOwner.Remove(ctx, collections.Join(owner, r.Name)); err != nil {
		return err
	}
	return k.Names.Remove(ctx, r.Name)
}

// clearPrimaryIfPointsTo removes the primary entry of addr when it names name.
func (k Keeper) clearPrimaryIfPointsTo(ctx context.Context, addr []byte, name string) error {
	cur, err := k.Primary.Get(ctx, addr)
	if errors.Is(err, collections.ErrNotFound) {
		return nil
	} else if err != nil {
		return err
	}
	if cur != name {
		return nil
	}
	return k.Primary.Remove(ctx, addr)
}

func (k Keeper) checkWallet(ctx context.Context, addr sdk.AccAddress) error {
	if err := accounts.CheckWallet(ctx, k.authKeeper, k.bankKeeper, addr); err != nil {
		return types.ErrInvalidAddress.Wrap(err.Error())
	}
	return nil
}
