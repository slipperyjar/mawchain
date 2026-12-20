package keeper

import (
	"context"
	"errors"

	"cosmossdk.io/collections"
	sdkmath "cosmossdk.io/math"
	sdk "github.com/cosmos/cosmos-sdk/types"

	"github.com/slipperyjar/degen-chain/chain/x/token/types"
)

// CreateTokenFor implements types.TokenKeeper.
func (k Keeper) CreateTokenFor(ctx context.Context, req types.CreateTokenRequest) (types.Token, error) {
	switch req.Origin {
	case types.ORIGIN_LAUNCHPAD, types.ORIGIN_STANDARD, types.ORIGIN_BRIDGE:
	default:
		return types.Token{}, types.ErrInvalidOrigin.Wrapf("%s cannot be created through x/token", req.Origin)
	}
	if len(req.Creator) == 0 {
		return types.Token{}, types.ErrInvalidAddress.Wrap("empty creator")
	}
	p, err := k.Params.Get(ctx)
	if err != nil {
		return types.Token{}, err
	}
	if err := validateTokenFields(req.Symbol, req.Name, req.Decimals, req.Metadata, p); err != nil {
		return types.Token{}, err
	}
	if req.InitialSupply.IsNil() {
		req.InitialSupply = sdkmath.ZeroInt()
	}
	if err := types.ValidateSupply(req.InitialSupply); err != nil {
		return types.Token{}, err
	}

	ta := types.DeriveTA(req.Creator, req.Salt)
	denom := types.DenomFromTA(ta)
	if err := k.ensureFree(ctx, ta, denom); err != nil {
		return types.Token{}, err
	}
	if k.bankKeeper.HasSupply(ctx, denom) {
		return types.Token{}, types.ErrDenomExists.Wrapf("%s already has supply in x/bank", denom)
	}

	creator, err := k.addressCodec.BytesToString(req.Creator)
	if err != nil {
		return types.Token{}, types.ErrInvalidAddress.Wrapf("creator: %v", err)
	}
	metadataAdmin, err := k.optionalAddress(req.MetadataAdmin)
	if err != nil {
		return types.Token{}, err
	}
	mintAdmin, err := k.optionalAddress(req.MintAdmin)
	if err != nil {
		return types.Token{}, err
	}
	recipient := req.Recipient
	switch {
	case req.RecipientModule != "" && len(recipient) > 0:
		return types.Token{}, types.ErrInvalidAddress.Wrap("set either recipient or recipient module, not both")
	case req.RecipientModule != "":
		if k.authKeeper.GetModuleAddress(req.RecipientModule) == nil {
			return types.Token{}, types.ErrInvalidAddress.Wrapf("unknown module account %q", req.RecipientModule)
		}
	case len(recipient) == 0:
		recipient = req.Creator
	}

	sdkCtx := sdk.UnwrapSDKContext(ctx)
	token := types.Token{
		Ta:            types.TAString(ta),
		Denom:         denom,
		Creator:       creator,
		Symbol:        req.Symbol,
		Name:          req.Name,
		Decimals:      req.Decimals,
		Origin:        req.Origin,
		OriginChain:   req.OriginChain,
		OriginAddress: req.OriginAddress,
		Metadata:      req.Metadata,
		MetadataAdmin: metadataAdmin,
		MintAdmin:     mintAdmin,
		TotalSupply:   req.InitialSupply,
		CreatedHeight: sdkCtx.BlockHeight(),
		CreatedTime:   sdkCtx.BlockTime().UTC(),
	}
	if err := k.addToken(ctx, ta, req.Creator, token); err != nil {
		return types.Token{}, err
	}
	if req.InitialSupply.IsPositive() {
		if err := k.mintCoins(ctx, denom, req.InitialSupply, recipient, req.RecipientModule); err != nil {
			return types.Token{}, err
		}
	}
	if err := sdkCtx.EventManager().EmitTypedEvent(createdEvent(token)); err != nil {
		return types.Token{}, err
	}
	return token, nil
}

// RegisterExternal registers an external (IBC) denom under TA = DeriveTA(authority, ExternalSalt(denom)).
// Nothing is minted: the supply belongs to the IBC transfer module. The authority becomes the
// metadata admin, so governance can later edit the metadata with MsgUpdateMetadata.
func (k Keeper) RegisterExternal(ctx context.Context, authority sdk.AccAddress, msg *types.MsgRegisterExternal) (types.Token, error) {
	if msg.Origin != types.ORIGIN_IBC {
		return types.Token{}, types.ErrInvalidOrigin.Wrapf("%s, want %s", msg.Origin, types.ORIGIN_IBC)
	}
	if err := types.ValidateExternalDenom(msg.Denom); err != nil {
		return types.Token{}, err
	}
	p, err := k.Params.Get(ctx)
	if err != nil {
		return types.Token{}, err
	}
	if err := validateTokenFields(msg.Symbol, msg.Name, msg.Decimals, msg.Metadata, p); err != nil {
		return types.Token{}, err
	}
	ta := types.DeriveTA(authority, types.ExternalSalt(msg.Denom))
	if err := k.ensureFree(ctx, ta, msg.Denom); err != nil {
		return types.Token{}, err
	}
	sdkCtx := sdk.UnwrapSDKContext(ctx)
	token := types.Token{
		Ta:            types.TAString(ta),
		Denom:         msg.Denom,
		Creator:       msg.Authority,
		Symbol:        msg.Symbol,
		Name:          msg.Name,
		Decimals:      msg.Decimals,
		Origin:        types.ORIGIN_IBC,
		OriginChain:   msg.OriginChain,
		OriginAddress: msg.OriginAddress,
		Metadata:      msg.Metadata,
		MetadataAdmin: msg.Authority,
		TotalSupply:   sdkmath.ZeroInt(),
		CreatedHeight: sdkCtx.BlockHeight(),
		CreatedTime:   sdkCtx.BlockTime().UTC(),
	}
	if err := k.addToken(ctx, ta, authority, token); err != nil {
		return types.Token{}, err
	}
	created := createdEvent(token)
	created.TotalSupply = k.bankKeeper.GetSupply(ctx, token.Denom).Amount.String()
	if err := sdkCtx.EventManager().EmitTypedEvent(created); err != nil {
		return types.Token{}, err
	}
	return token, nil
}

// UpdateMetadata replaces the metadata; admin must be the current metadata admin.
func (k Keeper) UpdateMetadata(ctx context.Context, ta []byte, admin string, md types.Metadata) error {
	token, err := k.GetToken(ctx, ta)
	if err != nil {
		return err
	}
	if token.MetadataAdmin == "" {
		return types.ErrUnauthorized.Wrapf("metadata of %s is immutable (no metadata admin)", token.Ta)
	}
	if token.MetadataAdmin != admin {
		return types.ErrUnauthorized.Wrapf("%s is not the metadata admin of %s", admin, token.Ta)
	}
	p, err := k.Params.Get(ctx)
	if err != nil {
		return err
	}
	if err := types.ValidateMetadata(md, p); err != nil {
		return err
	}
	token.Metadata = md
	if err := k.Tokens.Set(ctx, ta, token); err != nil {
		return err
	}
	if err := k.SetDenomMetadata(ctx, token); err != nil {
		return err
	}
	return sdk.UnwrapSDKContext(ctx).EventManager().EmitTypedEvent(&types.EventMetadataUpdated{
		Ta: token.Ta, Denom: token.Denom, Metadata: md, By: admin,
	})
}

// RenounceAdmin clears the metadata or mint admin; admin must hold that right. Irreversible.
func (k Keeper) RenounceAdmin(ctx context.Context, ta []byte, admin string, kind types.AdminKind) error {
	token, err := k.GetToken(ctx, ta)
	if err != nil {
		return err
	}
	var current *string
	switch kind {
	case types.ADMIN_KIND_METADATA:
		current = &token.MetadataAdmin
	case types.ADMIN_KIND_MINT:
		current = &token.MintAdmin
	default:
		return types.ErrInvalidAdmin.Wrapf("%s", kind)
	}
	if *current == "" {
		return types.ErrUnauthorized.Wrapf("%s has no %s admin", token.Ta, kind)
	}
	if *current != admin {
		return types.ErrUnauthorized.Wrapf("%s is not the %s admin of %s", admin, kind, token.Ta)
	}
	*current = ""
	if err := k.Tokens.Set(ctx, ta, token); err != nil {
		return err
	}
	return sdk.UnwrapSDKContext(ctx).EventManager().EmitTypedEvent(&types.EventAdminRenounced{
		Ta: token.Ta, Denom: token.Denom, Kind: kind, Admin: admin,
	})
}

// GetToken implements types.TokenKeeper.
func (k Keeper) GetToken(ctx context.Context, ta []byte) (types.Token, error) {
	token, err := k.Tokens.Get(ctx, ta)
	if errors.Is(err, collections.ErrNotFound) {
		return types.Token{}, types.ErrTokenNotFound.Wrapf("ta %s", safeTAString(ta))
	}
	return token, err
}

// GetTokenByDenom implements types.TokenKeeper.
func (k Keeper) GetTokenByDenom(ctx context.Context, denom string) (types.Token, error) {
	ta, err := k.TokensByDenom.Get(ctx, denom)
	if errors.Is(err, collections.ErrNotFound) {
		return types.Token{}, types.ErrTokenNotFound.Wrapf("denom %s", denom)
	}
	if err != nil {
		return types.Token{}, err
	}
	return k.GetToken(ctx, ta)
}

// HasTA reports whether TA bytes belong to a registered token.
func (k Keeper) HasTA(ctx context.Context, ta []byte) (bool, error) {
	return k.Tokens.Has(ctx, ta)
}

// MintTo implements types.TokenKeeper. The event reports the mint admin as "by".
func (k Keeper) MintTo(ctx context.Context, ta []byte, amount sdkmath.Int, recipient sdk.AccAddress) error {
	token, err := k.GetToken(ctx, ta)
	if err != nil {
		return err
	}
	return k.mint(ctx, ta, token, amount, recipient, token.MintAdmin)
}

func (k Keeper) mint(ctx context.Context, ta []byte, token types.Token, amount sdkmath.Int, recipient sdk.AccAddress, by string) error {
	if token.MintAdmin == "" {
		return types.ErrNotMintable.Wrapf("%s has a fixed supply", token.Ta)
	}
	if err := types.ValidatePositive(amount); err != nil {
		return err
	}
	if len(recipient) == 0 {
		return types.ErrInvalidAddress.Wrap("empty recipient")
	}
	newSupply := token.TotalSupply.Add(amount)
	if newSupply.GT(types.MaxSupply) {
		return types.ErrSupplyCap.Wrapf("%s + %s > %s", token.TotalSupply, amount, types.MaxSupply)
	}
	if err := k.mintCoins(ctx, token.Denom, amount, recipient, ""); err != nil {
		return err
	}
	token.TotalSupply = newSupply
	if err := k.Tokens.Set(ctx, ta, token); err != nil {
		return err
	}
	recipientStr, err := k.addressCodec.BytesToString(recipient)
	if err != nil {
		return err
	}
	return sdk.UnwrapSDKContext(ctx).EventManager().EmitTypedEvent(&types.EventTokenMinted{
		Ta: token.Ta, Denom: token.Denom, Amount: amount.String(), Recipient: recipientStr,
		By: by, TotalSupply: newSupply.String(),
	})
}

// BurnFrom implements types.TokenKeeper.
func (k Keeper) BurnFrom(ctx context.Context, ta []byte, amount sdkmath.Int, owner sdk.AccAddress) error {
	token, err := k.GetToken(ctx, ta)
	if err != nil {
		return err
	}
	if token.Origin == types.ORIGIN_IBC {
		return types.ErrInvalidOrigin.Wrapf("%s is an external denom; its supply is owned by IBC transfer", token.Denom)
	}
	if err := types.ValidatePositive(amount); err != nil {
		return err
	}
	if amount.GT(token.TotalSupply) {
		return types.ErrInvalidAmount.Wrapf("burn %s > total supply %s", amount, token.TotalSupply)
	}
	coins := sdk.NewCoins(sdk.NewCoin(token.Denom, amount))
	if err := k.bankKeeper.SendCoinsFromAccountToModule(ctx, owner, types.ModuleName, coins); err != nil {
		return err
	}
	if err := k.bankKeeper.BurnCoins(ctx, types.ModuleName, coins); err != nil {
		return err
	}
	token.TotalSupply = token.TotalSupply.Sub(amount)
	if err := k.Tokens.Set(ctx, ta, token); err != nil {
		return err
	}
	ownerStr, err := k.addressCodec.BytesToString(owner)
	if err != nil {
		return err
	}
	return sdk.UnwrapSDKContext(ctx).EventManager().EmitTypedEvent(&types.EventTokenBurned{
		Ta: token.Ta, Denom: token.Denom, Amount: amount.String(), Owner: ownerStr,
		TotalSupply: token.TotalSupply.String(),
	})
}

// SetDenomMetadata implements types.TokenKeeper.
func (k Keeper) SetDenomMetadata(ctx context.Context, token types.Token) error {
	md := token.BankMetadata()
	if err := md.Validate(); err != nil {
		return types.ErrInvalidMetadata.Wrapf("bank metadata: %v", err)
	}
	k.bankKeeper.SetDenomMetaData(ctx, md)
	return nil
}

// IterateTokens calls cb for every token in TA order until cb returns true.
func (k Keeper) IterateTokens(ctx context.Context, cb func(types.Token) (stop bool)) error {
	return k.Tokens.Walk(ctx, nil, func(_ []byte, t types.Token) (bool, error) {
		return cb(t), nil
	})
}

// addToken stores a new token with its indexes and bank metadata.
func (k Keeper) addToken(ctx context.Context, ta, creator []byte, token types.Token) error {
	if err := k.Tokens.Set(ctx, ta, token); err != nil {
		return err
	}
	if err := k.TokensByDenom.Set(ctx, token.Denom, ta); err != nil {
		return err
	}
	if err := k.TokensByCreator.Set(ctx, collections.Join(creator, ta)); err != nil {
		return err
	}
	return k.SetDenomMetadata(ctx, token)
}

// ensureFree fails if the TA or the denom is already registered.
func (k Keeper) ensureFree(ctx context.Context, ta []byte, denom string) error {
	exists, err := k.Tokens.Has(ctx, ta)
	if err != nil {
		return err
	}
	if exists {
		return types.ErrTaExists.Wrapf("%s", types.TAString(ta))
	}
	exists, err = k.TokensByDenom.Has(ctx, denom)
	if err != nil {
		return err
	}
	if exists {
		return types.ErrDenomExists.Wrapf("%s", denom)
	}
	return nil
}

// mintCoins mints amount of denom to an account, or to a module account when module is set.
func (k Keeper) mintCoins(ctx context.Context, denom string, amount sdkmath.Int, recipient sdk.AccAddress, module string) error {
	coins := sdk.NewCoins(sdk.NewCoin(denom, amount))
	if err := k.bankKeeper.MintCoins(ctx, types.ModuleName, coins); err != nil {
		return err
	}
	if module != "" {
		return k.bankKeeper.SendCoinsFromModuleToModule(ctx, types.ModuleName, module, coins)
	}
	return k.bankKeeper.SendCoinsFromModuleToAccount(ctx, types.ModuleName, recipient, coins)
}

func (k Keeper) optionalAddress(addr sdk.AccAddress) (string, error) {
	if len(addr) == 0 {
		return "", nil
	}
	s, err := k.addressCodec.BytesToString(addr)
	if err != nil {
		return "", types.ErrInvalidAddress.Wrap(err.Error())
	}
	return s, nil
}

func validateTokenFields(symbol, name string, decimals uint32, md types.Metadata, p types.Params) error {
	if err := types.ValidateSymbol(symbol); err != nil {
		return err
	}
	if err := types.ValidateName(name); err != nil {
		return err
	}
	if err := types.ValidateDecimals(decimals); err != nil {
		return err
	}
	return types.ValidateMetadata(md, p)
}

func createdEvent(t types.Token) *types.EventTokenCreated {
	return &types.EventTokenCreated{
		Ta: t.Ta, Denom: t.Denom, Creator: t.Creator, Symbol: t.Symbol, Name: t.Name,
		Decimals: t.Decimals, TotalSupply: t.TotalSupply.String(), Origin: t.Origin,
		OriginChain: t.OriginChain, OriginAddress: t.OriginAddress, Metadata: t.Metadata,
		MetadataAdmin: t.MetadataAdmin, MintAdmin: t.MintAdmin,
	}
}

func safeTAString(ta []byte) string {
	if len(ta) == 0 || len(ta) > 255 {
		return "<invalid>"
	}
	return types.TAString(ta)
}
