package types_test

import (
	"bytes"
	"encoding/hex"
	"testing"

	sdkmath "cosmossdk.io/math"
	"github.com/stretchr/testify/require"

	"github.com/slipperyjar/degen-chain/chain/x/launchpad/types"
	tokentypes "github.com/slipperyjar/degen-chain/chain/x/token/types"
)

// wireGoldenMsgCreate is the protobuf encoding of goldenMsgCreate. The TS test in
// packages/proto-ts/test/proto.test.ts asserts the same bytes (cross-package degen.token.v1.Metadata,
// bytes salt, sdk.Int strings).
const wireGoldenMsgCreate = "0a0763726561746f72122002020202020202020202020202020202020202020202020202020202020202021a0450554d50220450756d702a1d0a056375727665321468747470733a2f2f70756d702e6578616d706c6532093130303030303030303a0131"

func goldenMsgCreate() types.MsgCreate {
	return types.MsgCreate{
		Creator:      "creator",
		Salt:         bytes.Repeat([]byte{0x02}, tokentypes.SaltLength),
		Symbol:       "PUMP",
		Name:         "Pump",
		Metadata:     tokentypes.Metadata{Description: "curve", Website: "https://pump.example"},
		DevBuyQuote:  sdkmath.NewInt(100_000_000),
		MinTokensOut: sdkmath.NewInt(1),
	}
}

func TestMsgCreateWireGolden(t *testing.T) {
	msg := goldenMsgCreate()
	bz, err := msg.Marshal()
	require.NoError(t, err)
	require.Equal(t, wireGoldenMsgCreate, hex.EncodeToString(bz))

	var back types.MsgCreate
	require.NoError(t, back.Unmarshal(bz))
	require.Equal(t, msg, back)
}
