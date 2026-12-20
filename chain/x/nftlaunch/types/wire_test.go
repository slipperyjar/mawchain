package types_test

import (
	"bytes"
	"encoding/hex"
	"testing"
	"time"

	sdkmath "cosmossdk.io/math"
	"github.com/stretchr/testify/require"

	"github.com/slipperyjar/degen-chain/chain/x/nftlaunch/types"
)

// wireGoldenMsgMint and wireGoldenPhase are asserted byte for byte by
// packages/proto-ts/test/proto.test.ts, so Go and the generated TS codecs cannot drift apart
// (repeated bytes, Timestamp, nullable end_time, sdk.Int as string).
const (
	wireGoldenMsgMint = "0a066d696e746572120a636f6c6c656374696f6e180120032a2002020202020202020202020202020202020202020202020202020202020202022a200303030303030303030303030303030303030303030303030303030303030303"
	wireGoldenPhase   = "0a09416c6c6f776c69737412060880fcdbca061a06088095dcca0622073130303030303028023220aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
)

func goldenMsgMint() types.MsgMint {
	return types.MsgMint{
		Minter:      "minter",
		Collection:  "collection",
		PhaseIndex:  1,
		Quantity:    3,
		MerkleProof: [][]byte{bytes.Repeat([]byte{2}, 32), bytes.Repeat([]byte{3}, 32)},
	}
}

func goldenPhase() types.Phase {
	end := time.Unix(1_767_312_000, 0).UTC()
	return types.Phase{
		Name:           "Allowlist",
		StartTime:      time.Unix(1_767_308_800, 0).UTC(),
		EndTime:        &end,
		Price:          sdkmath.NewInt(1_000_000),
		PerWalletLimit: 2,
		MerkleRoot:     bytes.Repeat([]byte{0xaa}, 32),
	}
}

func TestWireGolden(t *testing.T) {
	msg := goldenMsgMint()
	bz, err := msg.Marshal()
	require.NoError(t, err)
	require.Equal(t, wireGoldenMsgMint, hex.EncodeToString(bz))
	var back types.MsgMint
	require.NoError(t, back.Unmarshal(bz))
	require.Equal(t, msg, back)

	ph := goldenPhase()
	bz, err = ph.Marshal()
	require.NoError(t, err)
	require.Equal(t, wireGoldenPhase, hex.EncodeToString(bz))
	var backPhase types.Phase
	require.NoError(t, backPhase.Unmarshal(bz))
	require.Equal(t, ph, backPhase)
}
