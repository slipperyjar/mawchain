package types_test

import (
	"bytes"
	"encoding/hex"
	"testing"

	sdkmath "cosmossdk.io/math"
	"github.com/stretchr/testify/require"

	"github.com/slipperyjar/degen-chain/chain/x/token/types"
)

// wireGoldenMsgCreateToken is the protobuf encoding of goldenMsgCreateToken. The TS test in
// packages/proto-ts/test/proto.test.ts asserts the same bytes, so Go and the generated TS
// codecs cannot drift apart (field numbers, types, nested messages).
const wireGoldenMsgCreateToken = "0a0763726561746f72122001010101010101010101010101010101010101010101010101010101010101011a045045504522045065706528063204313030303a09726563697069656e7442210a0466726f67121968747470733a2f2f696d672e6578616d706c652f702e706e674801"

func goldenMsgCreateToken() types.MsgCreateToken {
	return types.MsgCreateToken{
		Creator:       "creator",
		Salt:          bytes.Repeat([]byte{0x01}, types.SaltLength),
		Symbol:        "PEPE",
		Name:          "Pepe",
		Decimals:      6,
		InitialSupply: sdkmath.NewInt(1000),
		Recipient:     "recipient",
		Metadata:      types.Metadata{Description: "frog", ImageUri: "https://img.example/p.png"},
		Mintable:      true,
	}
}

func TestMsgCreateTokenWireGolden(t *testing.T) {
	msg := goldenMsgCreateToken()
	bz, err := msg.Marshal()
	require.NoError(t, err)
	require.Equal(t, wireGoldenMsgCreateToken, hex.EncodeToString(bz))

	var back types.MsgCreateToken
	require.NoError(t, back.Unmarshal(bz))
	require.Equal(t, msg, back)
}
