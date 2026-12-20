// Package keeper implements x/launchpad: bonding curves and their graduation into x/amm (01 §8).
package keeper

import (
	"context"
	"errors"
	"fmt"

	"cosmossdk.io/collections"
	"cosmossdk.io/core/address"
	corestore "cosmossdk.io/core/store"
	"github.com/cosmos/cosmos-sdk/codec"

	"github.com/slipperyjar/degen-chain/chain/x/launchpad/types"
	tokentypes "github.com/slipperyjar/degen-chain/chain/x/token/types"
)

// Keeper of x/launchpad.
type Keeper struct {
	cdc          codec.BinaryCodec
	storeService corestore.KVStoreService
	addressCodec address.Codec
	authority    []byte

	authKeeper  types.AccountKeeper
	bankKeeper  types.BankKeeper
	tokenKeeper types.TokenKeeper
	ammKeeper   types.AMMKeeper

	Schema collections.Schema
	Params collections.Item[types.Params]
	// Curves maps TA bytes → Curve.
	Curves collections.Map[[]byte, types.Curve]
	// CurvesByCreator is the set of (creator, TA).
	CurvesByCreator collections.KeySet[collections.Pair[[]byte, []byte]]
	// CurvesByStatus is the set of (complete, TA).
	CurvesByStatus collections.KeySet[collections.Pair[bool, []byte]]
}

// NewKeeper creates the x/launchpad keeper. authority may send MsgUpdateParams (gov by default).
func NewKeeper(
	cdc codec.BinaryCodec,
	storeService corestore.KVStoreService,
	addressCodec address.Codec,
	authority []byte,
	authKeeper types.AccountKeeper,
	bankKeeper types.BankKeeper,
	tokenKeeper types.TokenKeeper,
	ammKeeper types.AMMKeeper,
) Keeper {
	if _, err := addressCodec.BytesToString(authority); err != nil {
		panic(fmt.Sprintf("invalid x/launchpad authority: %v", err))
	}
	if authKeeper.GetModuleAddress(types.ModuleName) == nil {
		panic("the x/launchpad module account is not registered")
	}

	sb := collections.NewSchemaBuilder(storeService)
	k := Keeper{
		cdc:          cdc,
		storeService: storeService,
		addressCodec: addressCodec,
		authority:    authority,
		authKeeper:   authKeeper,
		bankKeeper:   bankKeeper,
		tokenKeeper:  tokenKeeper,
		ammKeeper:    ammKeeper,

		Params: collections.NewItem(sb, types.ParamsKey, "params", codec.CollValue[types.Params](cdc)),
		Curves: collections.NewMap(sb, types.CurvesKey, "curves", collections.BytesKey, codec.CollValue[types.Curve](cdc)),
		CurvesByCreator: collections.NewKeySet(sb, types.CurvesByCreatorKey, "curves_by_creator",
			collections.PairKeyCodec(collections.BytesKey, collections.BytesKey)),
		CurvesByStatus: collections.NewKeySet(sb, types.CurvesByStatusKey, "curves_by_status",
			collections.PairKeyCodec(collections.BoolKey, collections.BytesKey)),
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

// GetParams returns the module parameters.
func (k Keeper) GetParams(ctx context.Context) (types.Params, error) {
	return k.Params.Get(ctx)
}

// GetCurve returns the curve of a token or ErrCurveNotFound.
func (k Keeper) GetCurve(ctx context.Context, ta []byte) (types.Curve, error) {
	c, err := k.Curves.Get(ctx, ta)
	if errors.Is(err, collections.ErrNotFound) {
		return types.Curve{}, types.ErrCurveNotFound.Wrapf("ta %s", safeTA(ta))
	}
	return c, err
}

// addCurve stores a new curve with its indexes.
func (k Keeper) addCurve(ctx context.Context, ta, creator []byte, c types.Curve) error {
	if err := k.Curves.Set(ctx, ta, c); err != nil {
		return err
	}
	if err := k.CurvesByCreator.Set(ctx, collections.Join(creator, ta)); err != nil {
		return err
	}
	return k.CurvesByStatus.Set(ctx, collections.Join(c.Complete, ta))
}

// setCurve updates a curve; wasComplete is its status before the update.
func (k Keeper) setCurve(ctx context.Context, ta []byte, wasComplete bool, c types.Curve) error {
	if err := k.Curves.Set(ctx, ta, c); err != nil {
		return err
	}
	if wasComplete != c.Complete {
		if err := k.CurvesByStatus.Remove(ctx, collections.Join(wasComplete, ta)); err != nil {
			return err
		}
		return k.CurvesByStatus.Set(ctx, collections.Join(c.Complete, ta))
	}
	return nil
}

func safeTA(ta []byte) string {
	if len(ta) == 0 || len(ta) > 255 {
		return "<invalid>"
	}
	return tokentypes.TAString(ta)
}

func joinStatus(complete bool, ta []byte) collections.Pair[bool, []byte] {
	return collections.Join(complete, ta)
}
