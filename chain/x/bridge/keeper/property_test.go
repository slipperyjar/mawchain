package keeper_test

import (
	"fmt"
	"testing"
	"time"

	sdkmath "cosmossdk.io/math"
	"github.com/stretchr/testify/require"
	"pgregory.net/rapid"

	"github.com/slipperyjar/degen-chain/chain/x/bridge/types"
	tokentypes "github.com/slipperyjar/degen-chain/chain/x/token/types"
)

// TestSupplyInvariantProperty drives random sequences of votes (honest, conflicting, late,
// replayed), withdrawals, pauses and clock jumps, and checks after every step that each wrapped
// supply equals minted − burned, that a deposit key mints at most once and that no balance ever
// exceeds what the deposits of that user minted.
func TestSupplyInvariantProperty(t *testing.T) {
	rapid.Check(t, func(rt *rapid.T) {
		f := setup(t, 3)
		p := f.currentParams(t)
		type dep struct {
			chain, tx, origin string
			amount            sdkmath.Int
			user              int
			nonce             uint64
		}
		var deps []dep
		mintedFor := map[string]sdkmath.Int{} // user|ta → expected minted
		paused := false
		steps := rapid.IntRange(10, 60).Draw(rt, "steps")
		for step := 0; step < steps; step++ {
			switch rapid.IntRange(0, 9).Draw(rt, "op") {
			case 0, 1, 2: // a new deposit seen by attester 0
				a := p.Assets[rapid.IntRange(0, len(p.Assets)-1).Draw(rt, "asset")]
				d := dep{
					chain: a.OriginChain, origin: a.OriginAddress, user: rapid.IntRange(0, 2).Draw(rt, "user"),
					amount: a.MinAmount.MulRaw(rapid.Int64Range(1, 4000).Draw(rt, "mult")), nonce: uint64(len(deps) + 1),
				}
				if a.OriginChain == evmChain {
					d.tx = evmTx(len(deps))
				} else {
					d.tx = solTx(len(deps))
				}
				deps = append(deps, d)
				_, err := f.msg.SubmitInbound(f.Ctx(), f.inbound(0, d.chain, d.tx, 0, d.origin, d.amount, f.users[d.user].Address, d.nonce))
				if paused {
					require.ErrorIs(t, err, types.ErrBridgePaused)
				} else {
					require.NoError(t, err)
				}
			case 3, 4: // another attester votes on a known deposit, honestly or not
				if len(deps) == 0 {
					continue
				}
				d := deps[rapid.IntRange(0, len(deps)-1).Draw(rt, "dep")]
				att := rapid.IntRange(0, 2).Draw(rt, "attester")
				amount := d.amount
				if rapid.IntRange(0, 4).Draw(rt, "liar") == 0 {
					amount = amount.AddRaw(1)
				}
				before, _ := f.query.Inbound(f.Ctx(), &types.QueryInboundRequest{Chain: d.chain, OriginTxId: d.tx})
				res, err := f.msg.SubmitInbound(f.Ctx(), f.inbound(att, d.chain, d.tx, 0, d.origin, amount, f.users[d.user].Address, d.nonce))
				if err != nil {
					continue // paused, duplicate vote or already processed: all legal refusals
				}
				wasPending := before == nil || before.Inbound.Status == types.INBOUND_STATUS_PENDING
				if wasPending && res.Status != types.INBOUND_STATUS_PENDING {
					in, err := f.BridgeKeeper.GetInbound(f.Ctx(), d.chain, d.tx, 0)
					require.NoError(t, err)
					require.True(t, in.Payload.Amount.Equal(d.amount) || in.Payload.Amount.Equal(d.amount.AddRaw(1)))
				}
			case 5: // withdraw part of a balance
				u := rapid.IntRange(0, 2).Draw(rt, "user")
				a := p.Assets[rapid.IntRange(0, len(p.Assets)-1).Draw(rt, "asset")]
				bal := f.Balance(f.users[u].Address, "t/"+a.Ta)
				if bal.IsZero() {
					continue
				}
				amt := bal.QuoRaw(rapid.Int64Range(1, 4).Draw(rt, "div"))
				dest := types.EVMChecksum(seqBytes(0xc0, 20))
				if a.OriginChain == solChain {
					dest = f.keys[0].solAddr()
				}
				_, _ = f.msg.BridgeOut(f.Ctx(), &types.MsgBridgeOut{Sender: f.users[u].Address.String(), Ta: a.Ta, Amount: amt, DestChain: a.OriginChain, DestAddress: dest})
			case 6: // pause / unpause
				if paused {
					_, err := f.msg.Unpause(f.Ctx(), &types.MsgUnpause{Guardian: f.guardian.Address.String()})
					require.NoError(t, err)
				} else {
					_, err := f.msg.Pause(f.Ctx(), &types.MsgPause{Guardian: f.guardian.Address.String()})
					require.NoError(t, err)
				}
				paused = !paused
			default: // time passes: queued mints may go through in the end blocker
				f.AdvanceTime(time.Duration(rapid.IntRange(1, 30).Draw(rt, "hours")) * time.Hour)
				f.NextBlock()
			}
			require.NoError(t, f.BridgeKeeper.CheckSupplyInvariant(f.Ctx()))
			require.NoError(t, f.BridgeKeeper.CheckWindowInvariant(f.Ctx()))
			require.NoError(t, f.BridgeKeeper.CheckOutboundIndexInvariant(f.Ctx()))
		}
		// Every MINTED deposit minted exactly its agreed amount once: sum per (user, ta).
		gs, err := f.BridgeKeeper.ExportGenesis(f.Ctx())
		require.NoError(t, err)
		for _, in := range gs.Inbounds {
			if in.Status == types.INBOUND_STATUS_MINTED {
				k := in.Payload.Recipient + "|" + in.Ta
				if _, ok := mintedFor[k]; !ok {
					mintedFor[k] = sdkmath.ZeroInt()
				}
				mintedFor[k] = mintedFor[k].Add(in.Payload.Amount)
			}
		}
		burnedBy := map[string]sdkmath.Int{}
		for _, o := range gs.Outbounds {
			k := o.Sender + "|" + o.Ta
			if _, ok := burnedBy[k]; !ok {
				burnedBy[k] = sdkmath.ZeroInt()
			}
			burnedBy[k] = burnedBy[k].Add(o.Amount)
		}
		for _, u := range f.users {
			for _, a := range p.Assets {
				k := u.Address.String() + "|" + a.Ta
				want := sdkmath.ZeroInt()
				if m, ok := mintedFor[k]; ok {
					want = m
				}
				if b, ok := burnedBy[k]; ok {
					want = want.Sub(b)
				}
				require.Equal(t, want.String(), f.Balance(u.Address, tokentypes.DenomFromTA(mustTA(a.Ta))).String(), fmt.Sprintf("balance of %s", k))
			}
		}
	})
}

func mustTA(s string) []byte {
	ta, err := tokentypes.ParseTA(s)
	if err != nil {
		panic(err)
	}
	return ta
}
