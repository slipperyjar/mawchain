package keeper

import (
	"context"
	"errors"
	"time"

	"cosmossdk.io/collections"
	sdkmath "cosmossdk.io/math"
	sdk "github.com/cosmos/cosmos-sdk/types"
	"github.com/cosmos/gogoproto/proto"

	"github.com/slipperyjar/degen-chain/chain/accounts"
	"github.com/slipperyjar/degen-chain/chain/app/params"
	"github.com/slipperyjar/degen-chain/chain/x/names/types"
)

// price returns price_per_year(name) × years.
func price(p types.Params, name string, years uint32) sdkmath.Int {
	return p.PricePerYear(name).MulRaw(int64(years))
}

// pay sends the price to the treasury.
func (k Keeper) pay(ctx context.Context, payer sdk.AccAddress, amount sdkmath.Int) error {
	if !amount.IsPositive() {
		return nil
	}
	return k.bankKeeper.SendCoinsFromAccountToModule(ctx, payer, accounts.Treasury,
		sdk.NewCoins(sdk.NewCoin(params.BaseDenom, amount)))
}

func emit(ctx context.Context, ev proto.Message) error {
	return sdk.UnwrapSDKContext(ctx).EventManager().EmitTypedEvent(ev)
}

// Register registers an available name for years (01 §9). A name past its grace period is
// purged first (records and the previous owner's primary entry go with it).
func (k Keeper) Register(ctx context.Context, owner sdk.AccAddress, name string, years uint32) (time.Time, sdkmath.Int, error) {
	p, err := k.Params.Get(ctx)
	if err != nil {
		return time.Time{}, sdkmath.Int{}, err
	}
	if err := types.ValidateName(name); err != nil {
		return time.Time{}, sdkmath.Int{}, err
	}
	if err := types.ValidateYears(years, p); err != nil {
		return time.Time{}, sdkmath.Int{}, err
	}
	if err := k.checkWallet(ctx, owner); err != nil {
		return time.Time{}, sdkmath.Int{}, err
	}
	if err := k.cleanupPrimary(ctx, owner); err != nil {
		return time.Time{}, sdkmath.Int{}, err
	}
	now := blockTime(ctx)
	prev, found, err := k.getRecord(ctx, name)
	if err != nil {
		return time.Time{}, sdkmath.Int{}, err
	}
	previousOwner := ""
	if found {
		if st := prev.Status(now, p.GracePeriod); st != types.NAME_STATUS_AVAILABLE {
			return time.Time{}, sdkmath.Int{}, types.ErrNameTaken.Wrapf("%s is %s until %s", name, st, prev.ExpiresAt.Add(p.GracePeriod).UTC())
		}
		previousOwner = prev.Owner
		if err := k.purge(ctx, prev); err != nil {
			return time.Time{}, sdkmath.Int{}, err
		}
	}
	paid := price(p, name, years)
	if err := k.pay(ctx, owner, paid); err != nil {
		return time.Time{}, sdkmath.Int{}, err
	}
	ownerStr, err := k.addressCodec.BytesToString(owner)
	if err != nil {
		return time.Time{}, sdkmath.Int{}, err
	}
	r := types.NameRecord{
		Name:      name,
		Owner:     ownerStr,
		ExpiresAt: now.Add(time.Duration(years) * types.Year),
	}
	if err := k.Names.Set(ctx, name, r); err != nil {
		return time.Time{}, sdkmath.Int{}, err
	}
	if err := k.NamesByOwner.Set(ctx, collections.Join([]byte(owner), name)); err != nil {
		return time.Time{}, sdkmath.Int{}, err
	}
	return r.ExpiresAt, paid, emit(ctx, &types.EventNameRegistered{
		Name: name, Owner: ownerStr, ExpiresAt: r.ExpiresAt, Years: years, Paid: paid.String(), PreviousOwner: previousOwner,
	})
}

// Renew adds years to expires_at. Anyone may pay while the name is active; during grace only
// the owner may renew; after grace the name must be registered again.
func (k Keeper) Renew(ctx context.Context, payer sdk.AccAddress, name string, years uint32) (time.Time, sdkmath.Int, error) {
	p, err := k.Params.Get(ctx)
	if err != nil {
		return time.Time{}, sdkmath.Int{}, err
	}
	if err := types.ValidateYears(years, p); err != nil {
		return time.Time{}, sdkmath.Int{}, err
	}
	r, found, err := k.getRecord(ctx, name)
	if err != nil {
		return time.Time{}, sdkmath.Int{}, err
	}
	if !found {
		return time.Time{}, sdkmath.Int{}, types.ErrNameNotFound.Wrap(name)
	}
	payerStr, err := k.addressCodec.BytesToString(payer)
	if err != nil {
		return time.Time{}, sdkmath.Int{}, err
	}
	switch r.Status(blockTime(ctx), p.GracePeriod) {
	case types.NAME_STATUS_AVAILABLE:
		return time.Time{}, sdkmath.Int{}, types.ErrNameExpired.Wrapf("%s passed its grace period: register it again", name)
	case types.NAME_STATUS_GRACE:
		if payerStr != r.Owner {
			return time.Time{}, sdkmath.Int{}, types.ErrUnauthorized.Wrapf("%s is in its grace period: only the owner may renew", name)
		}
	}
	paid := price(p, name, years)
	if err := k.pay(ctx, payer, paid); err != nil {
		return time.Time{}, sdkmath.Int{}, err
	}
	r.ExpiresAt = r.ExpiresAt.Add(time.Duration(years) * types.Year)
	if err := k.Names.Set(ctx, name, r); err != nil {
		return time.Time{}, sdkmath.Int{}, err
	}
	return r.ExpiresAt, paid, emit(ctx, &types.EventNameRenewed{
		Name: name, Owner: r.Owner, Payer: payerStr, ExpiresAt: r.ExpiresAt, Years: years, Paid: paid.String(),
	})
}

// activeOwned loads a name and checks that signer owns it and that it is active.
func (k Keeper) activeOwned(ctx context.Context, signer, name string) (types.NameRecord, error) {
	r, found, err := k.getRecord(ctx, name)
	if err != nil {
		return r, err
	}
	if !found {
		return r, types.ErrNameNotFound.Wrap(name)
	}
	if r.Owner != signer {
		return r, types.ErrUnauthorized.Wrapf("%s does not own %s", signer, name)
	}
	st, err := k.Status(ctx, r)
	if err != nil {
		return r, err
	}
	if st != types.NAME_STATUS_ACTIVE {
		return r, types.ErrNameExpired.Wrapf("%s expired at %s", name, r.ExpiresAt.UTC())
	}
	return r, nil
}

// Transfer gives an active name to another wallet. The old owner's primary entry is removed if
// it names this name, and the records are cleared: socials of the previous owner must not
// appear on the new owner's name.
func (k Keeper) Transfer(ctx context.Context, owner sdk.AccAddress, name string, to sdk.AccAddress) error {
	ownerStr, err := k.addressCodec.BytesToString(owner)
	if err != nil {
		return err
	}
	r, err := k.activeOwned(ctx, ownerStr, name)
	if err != nil {
		return err
	}
	if err := k.checkWallet(ctx, to); err != nil {
		return err
	}
	toStr, err := k.addressCodec.BytesToString(to)
	if err != nil {
		return err
	}
	if toStr == ownerStr {
		return types.ErrInvalidAddress.Wrap("cannot transfer a name to its owner")
	}
	if err := k.clearPrimaryIfPointsTo(ctx, owner, name); err != nil {
		return err
	}
	if err := k.NamesByOwner.Remove(ctx, collections.Join([]byte(owner), name)); err != nil {
		return err
	}
	r.Owner = toStr
	r.PrimaryFor = ""
	r.Records = types.Records{}
	if err := k.Names.Set(ctx, name, r); err != nil {
		return err
	}
	if err := k.NamesByOwner.Set(ctx, collections.Join([]byte(to), name)); err != nil {
		return err
	}
	return emit(ctx, &types.EventNameTransferred{Name: name, Owner: ownerStr, To: toStr, ExpiresAt: r.ExpiresAt})
}

// SetPrimary sets the primary (reverse) name of owner to an active name it owns, or clears it
// when name is empty. One address has at most one primary name and vice versa.
func (k Keeper) SetPrimary(ctx context.Context, owner sdk.AccAddress, name string) error {
	ownerStr, err := k.addressCodec.BytesToString(owner)
	if err != nil {
		return err
	}
	if err := k.cleanupPrimary(ctx, owner); err != nil {
		return err
	}
	var r types.NameRecord
	if name != "" {
		if r, err = k.activeOwned(ctx, ownerStr, name); err != nil {
			return err
		}
	}
	// Unset the flag on the previous primary record, if any.
	cur, err := k.Primary.Get(ctx, owner)
	switch {
	case errors.Is(err, collections.ErrNotFound):
	case err != nil:
		return err
	case cur != name:
		old, found, err := k.getRecord(ctx, cur)
		if err != nil {
			return err
		}
		if found && old.PrimaryFor == ownerStr {
			old.PrimaryFor = ""
			if err := k.Names.Set(ctx, cur, old); err != nil {
				return err
			}
		}
	}
	if name == "" {
		if err := k.Primary.Remove(ctx, owner); err != nil {
			return err
		}
	} else {
		r.PrimaryFor = ownerStr
		if err := k.Names.Set(ctx, name, r); err != nil {
			return err
		}
		if err := k.Primary.Set(ctx, owner, name); err != nil {
			return err
		}
	}
	return emit(ctx, &types.EventPrimarySet{Owner: ownerStr, Name: name})
}

// SetRecords replaces the records of an active name the signer owns.
func (k Keeper) SetRecords(ctx context.Context, owner, name string, records types.Records) error {
	r, err := k.activeOwned(ctx, owner, name)
	if err != nil {
		return err
	}
	if err := records.Validate(); err != nil {
		return err
	}
	r.Records = records
	if err := k.Names.Set(ctx, name, r); err != nil {
		return err
	}
	return emit(ctx, &types.EventRecordsSet{Name: name, Owner: owner, Records: records})
}
