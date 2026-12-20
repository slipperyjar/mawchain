// Package keeper implements x/token: the registry of every fungible token of the network,
// keyed by Token Address (01 §2.3, §6).
package keeper

import (
	"fmt"

	"cosmossdk.io/collections"
	"cosmossdk.io/core/address"
	corestore "cosmossdk.io/core/store"
	"github.com/cosmos/cosmos-sdk/codec"

	"github.com/slipperyjar/degen-chain/chain/x/token/types"
)

// Keeper of x/token. It implements types.TokenKeeper.
type Keeper struct {
	cdc          codec.BinaryCodec
	storeService corestore.KVStoreService
	addressCodec address.Codec
	authority    []byte

	authKeeper types.AccountKeeper
	bankKeeper types.BankKeeper

	Schema collections.Schema
	Params collections.Item[types.Params]
	// Tokens maps TA bytes → Token.
	Tokens collections.Map[[]byte, types.Token]
	// TokensByDenom maps denom → TA bytes.
	TokensByDenom collections.Map[string, []byte]
	// TokensByCreator is the set of (creator, TA) pairs.
	TokensByCreator collections.KeySet[collections.Pair[[]byte, []byte]]
}

var _ types.TokenKeeper = Keeper{}

// NewKeeper creates the x/token keeper. authority is the address allowed to send
// MsgUpdateParams and MsgRegisterExternal (the gov module account by default).
func NewKeeper(
	cdc codec.BinaryCodec,
	storeService corestore.KVStoreService,
	addressCodec address.Codec,
	authority []byte,
	authKeeper types.AccountKeeper,
	bankKeeper types.BankKeeper,
) Keeper {
	if _, err := addressCodec.BytesToString(authority); err != nil {
		panic(fmt.Sprintf("invalid x/token authority: %v", err))
	}
	if authKeeper.GetModuleAddress(types.ModuleName) == nil {
		panic("the x/token module account is not registered")
	}

	sb := collections.NewSchemaBuilder(storeService)
	k := Keeper{
		cdc:          cdc,
		storeService: storeService,
		addressCodec: addressCodec,
		authority:    authority,
		authKeeper:   authKeeper,
		bankKeeper:   bankKeeper,

		Params:        collections.NewItem(sb, types.ParamsKey, "params", codec.CollValue[types.Params](cdc)),
		Tokens:        collections.NewMap(sb, types.TokensKey, "tokens", collections.BytesKey, codec.CollValue[types.Token](cdc)),
		TokensByDenom: collections.NewMap(sb, types.TokensByDenomKey, "tokens_by_denom", collections.StringKey, collections.BytesValue),
		TokensByCreator: collections.NewKeySet(sb, types.TokensByCreatorKey, "tokens_by_creator",
			collections.PairKeyCodec(collections.BytesKey, collections.BytesKey)),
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

// AddressCodec returns the account address codec.
func (k Keeper) AddressCodec() address.Codec {
	return k.addressCodec
}
