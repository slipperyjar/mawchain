package keeper

import (
	"context"

	sdk "github.com/cosmos/cosmos-sdk/types"

	"github.com/slipperyjar/degen-chain/chain/x/token/types"
)

// SendRestriction is an x/bank send restriction that rejects transfers to a registered Token
// Address. A TA has no private key, so funds sent there are lost forever; wallets copy-paste
// TAs all the time, so the chain refuses such transfers (ErrSendToTA).
func (k Keeper) SendRestriction(ctx context.Context, _, toAddr sdk.AccAddress, _ sdk.Coins) (sdk.AccAddress, error) {
	if !types.IsTA(toAddr) {
		return toAddr, nil
	}
	isToken, err := k.Tokens.Has(ctx, toAddr)
	if err != nil {
		return nil, err
	}
	if isToken {
		return nil, types.ErrSendToTA.Wrapf("%s is the address of a token, not an account", types.TAString(toAddr))
	}
	return toAddr, nil
}
