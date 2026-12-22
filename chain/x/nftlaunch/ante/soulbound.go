// Package ante holds the x/nftlaunch ante decorator.
package ante

import (
	"context"

	"cosmossdk.io/x/nft"
	sdk "github.com/cosmos/cosmos-sdk/types"
	"github.com/cosmos/cosmos-sdk/x/authz"

	"github.com/slipperyjar/degen-chain/chain/accounts"
	"github.com/slipperyjar/degen-chain/chain/x/nftlaunch/types"
)

// maxNesting bounds the recursion into authz.MsgExec.
const maxNesting = 8

// TransferPolicy tells whether NFTs of a class may move (x/nftlaunch keeper).
type TransferPolicy interface {
	IsTransferable(ctx context.Context, classID string) (bool, error)
}

// AccountKeeper is what the decorator needs from x/auth.
type AccountKeeper interface {
	GetAccount(ctx context.Context, addr sdk.AccAddress) sdk.AccountI
}

// BankKeeper is what the decorator needs from x/bank.
type BankKeeper interface {
	BlockedAddr(addr sdk.AccAddress) bool
}

// SoulboundDecorator guards the standard /cosmos.nft.v1beta1.MsgSend (01 §10, P03 §1):
//   - NFTs of x/nftlaunch collections with transferable = false (badges) never move;
//   - NFTs never go to an address that is not a wallet: module accounts (escrow of x/nftmarket
//     must only change through its messages) and 32-byte Token or Collection Addresses.
//
// Messages wrapped in authz.MsgExec are checked too. It runs after the default ante chain so
// that its store reads are metered.
type SoulboundDecorator struct {
	policy TransferPolicy
	ak     AccountKeeper
	bk     BankKeeper
}

// NewSoulboundDecorator returns the decorator.
func NewSoulboundDecorator(policy TransferPolicy, ak AccountKeeper, bk BankKeeper) SoulboundDecorator {
	return SoulboundDecorator{policy: policy, ak: ak, bk: bk}
}

// AnteHandle implements sdk.AnteDecorator.
func (d SoulboundDecorator) AnteHandle(ctx sdk.Context, tx sdk.Tx, simulate bool, next sdk.AnteHandler) (sdk.Context, error) {
	if err := d.checkMsgs(ctx, tx.GetMsgs(), 0); err != nil {
		return ctx, err
	}
	return next(ctx, tx, simulate)
}

func (d SoulboundDecorator) checkMsgs(ctx sdk.Context, msgs []sdk.Msg, depth int) error {
	for _, m := range msgs {
		switch msg := m.(type) {
		case *nft.MsgSend:
			if err := d.checkSend(ctx, msg); err != nil {
				return err
			}
		case *authz.MsgExec:
			if depth >= maxNesting {
				return types.ErrNotTransferable.Wrapf("authz.MsgExec nested deeper than %d", maxNesting)
			}
			inner, err := msg.GetMessages()
			if err != nil {
				return err
			}
			if err := d.checkMsgs(ctx, inner, depth+1); err != nil {
				return err
			}
		}
	}
	return nil
}

func (d SoulboundDecorator) checkSend(ctx sdk.Context, msg *nft.MsgSend) error {
	ok, err := d.policy.IsTransferable(ctx, msg.ClassId)
	if err != nil {
		return err
	}
	if !ok {
		return types.ErrNotTransferable.Wrapf("%s/%s is soulbound", msg.ClassId, msg.Id)
	}
	receiver, err := sdk.AccAddressFromBech32(msg.Receiver)
	if err != nil {
		return types.ErrInvalidAddress.Wrapf("receiver: %v", err)
	}
	if err := accounts.CheckWallet(ctx, d.ak, d.bk, receiver); err != nil {
		return types.ErrInvalidAddress.Wrapf("receiver: %v", err)
	}
	return nil
}

// WrapAnteHandler runs base and then the decorators in order.
func WrapAnteHandler(base sdk.AnteHandler, decorators ...sdk.AnteDecorator) sdk.AnteHandler {
	chained := sdk.ChainAnteDecorators(decorators...)
	return func(ctx sdk.Context, tx sdk.Tx, simulate bool) (sdk.Context, error) {
		if base != nil {
			var err error
			if ctx, err = base(ctx, tx, simulate); err != nil {
				return ctx, err
			}
		}
		if chained == nil {
			return ctx, nil
		}
		return chained(ctx, tx, simulate)
	}
}
