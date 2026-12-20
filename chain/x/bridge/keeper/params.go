package keeper

import (
	"context"
	"errors"
	"fmt"

	"cosmossdk.io/collections"

	"github.com/slipperyjar/degen-chain/chain/x/bridge/types"
	tokentypes "github.com/slipperyjar/degen-chain/chain/x/token/types"
)

// SetParams validates p against the stored parameters, registers the wrapped token of every new
// asset and stores p with every ta filled in. Registered assets keep origin_chain,
// origin_address, ta, symbol, name and decimals and cannot be removed: wrapped tokens in
// circulation must stay redeemable (disable an asset with enabled = false instead).
func (k Keeper) SetParams(ctx context.Context, p types.Params) error {
	old, err := k.Params.Get(ctx)
	if errors.Is(err, collections.ErrNotFound) {
		old = types.DefaultParams()
	} else if err != nil {
		return err
	}
	p, err = k.registerAssets(ctx, old, p)
	if err != nil {
		return err
	}
	return k.Params.Set(ctx, p)
}

func (k Keeper) registerAssets(ctx context.Context, old, p types.Params) (types.Params, error) {
	if err := p.Validate(); err != nil {
		return p, err
	}
	for _, o := range old.Assets {
		n, ok := p.FindAsset(o.OriginChain, o.OriginAddress)
		if !ok {
			return p, types.ErrInvalidParams.Wrapf("asset %s/%s cannot be removed; disable it instead", o.OriginChain, o.OriginAddress)
		}
		if (n.Ta != "" && n.Ta != o.Ta) || n.Symbol != o.Symbol || n.Name != o.Name || n.Decimals != o.Decimals {
			return p, types.ErrInvalidParams.Wrapf("asset %s/%s: ta, symbol, name and decimals are fixed at registration", o.OriginChain, o.OriginAddress)
		}
	}
	for i := range p.Assets {
		a := &p.Assets[i]
		if _, registered := old.FindAsset(a.OriginChain, a.OriginAddress); registered {
			a.Ta = tokentypes.TAString(types.WrappedTA(a.OriginChain, a.OriginAddress))
			continue
		}
		token, err := k.ensureWrappedToken(ctx, *a)
		if err != nil {
			return p, err
		}
		a.Ta = token.Ta
		if err := emit(ctx, &types.EventAssetRegistered{
			OriginChain: a.OriginChain, OriginAddress: a.OriginAddress, Ta: token.Ta, Denom: token.Denom,
			Symbol: token.Symbol, Decimals: token.Decimals,
		}); err != nil {
			return p, err
		}
	}
	return p, nil
}

// ensureWrappedToken creates the wrapped token of an asset, or checks that the existing token at
// its TA is a bridge token minted by this module (genesis import, re-registration).
func (k Keeper) ensureWrappedToken(ctx context.Context, a types.Asset) (tokentypes.Token, error) {
	ta := types.WrappedTA(a.OriginChain, a.OriginAddress)
	bridgeAddr := types.BridgeModuleAddress()
	bridgeStr, err := k.addressCodec.BytesToString(bridgeAddr)
	if err != nil {
		return tokentypes.Token{}, err
	}
	existing, err := k.tokenKeeper.GetToken(ctx, ta)
	if err == nil {
		if existing.Origin != tokentypes.ORIGIN_BRIDGE || existing.MintAdmin != bridgeStr ||
			existing.OriginChain != a.OriginChain || existing.OriginAddress != a.OriginAddress ||
			existing.Decimals != a.Decimals {
			return existing, types.ErrInvalidParams.Wrapf("token %s exists but is not the wrapped %s/%s", existing.Ta, a.OriginChain, a.OriginAddress)
		}
		return existing, nil
	}
	if !errors.Is(err, tokentypes.ErrTokenNotFound) {
		return tokentypes.Token{}, err
	}
	return k.tokenKeeper.CreateTokenFor(ctx, tokentypes.CreateTokenRequest{
		Creator:  bridgeAddr,
		Salt:     tokentypes.BridgeSalt(a.OriginChain, a.OriginAddress),
		Symbol:   a.Symbol,
		Name:     a.Name,
		Decimals: a.Decimals,
		Metadata: tokentypes.Metadata{
			Description: fmt.Sprintf("Testnet %s bridged from %s by a federated set of attesters. No value.", a.Symbol, a.OriginChain),
		},
		Origin:        tokentypes.ORIGIN_BRIDGE,
		OriginChain:   a.OriginChain,
		OriginAddress: a.OriginAddress,
		// Governance may edit the description and image later; only the bridge mints.
		MetadataAdmin: k.authority,
		MintAdmin:     bridgeAddr,
	})
}

// requireActive returns the params, or ErrBridgePaused when the bridge is paused.
func (k Keeper) requireActive(ctx context.Context) (types.Params, error) {
	p, err := k.Params.Get(ctx)
	if err != nil {
		return p, err
	}
	if p.Paused {
		return p, types.ErrBridgePaused
	}
	return p, nil
}

// requireAttester returns the attester entry of operator.
func requireAttester(p types.Params, operator string) (types.Attester, error) {
	a, ok := p.FindAttester(operator)
	if !ok {
		return a, types.ErrNotAttester.Wrapf("%s", operator)
	}
	return a, nil
}

// requireChain returns an enabled chain.
func requireChain(p types.Params, id string) (types.ChainConfig, error) {
	c, ok := p.FindChain(id)
	if !ok {
		return c, types.ErrUnknownChain.Wrapf("%q", id)
	}
	if !c.Enabled {
		return c, types.ErrChainDisabled.Wrapf("%s", id)
	}
	return c, nil
}
