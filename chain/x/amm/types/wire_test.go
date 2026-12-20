package types_test

import (
	"encoding/hex"
	"testing"

	sdkmath "cosmossdk.io/math"
	sdk "github.com/cosmos/cosmos-sdk/types"
	"github.com/stretchr/testify/require"

	"github.com/slipperyjar/degen-chain/chain/x/amm/types"
)

// wireGoldenMsgSwapExactIn is the protobuf encoding of goldenMsgSwapExactIn. The TS test in
// packages/proto-ts/test/proto.test.ts asserts the same bytes, so Go and the generated TS
// codecs cannot drift apart (repeated routes, nested coin, sdk.Int strings).
const wireGoldenMsgSwapExactIn = "0a0673656e646572120708011203742f61120808ac021203742f621a0b0a03742f63120431303030220137"

func goldenMsgSwapExactIn() types.MsgSwapExactIn {
	return types.MsgSwapExactIn{
		Sender:       "sender",
		Routes:       []types.SwapRoute{{PoolId: 1, DenomOut: "t/a"}, {PoolId: 300, DenomOut: "t/b"}},
		TokenIn:      sdk.NewCoin("t/c", sdkmath.NewInt(1000)),
		MinAmountOut: sdkmath.NewInt(7),
	}
}

func TestMsgSwapExactInWireGolden(t *testing.T) {
	msg := goldenMsgSwapExactIn()
	bz, err := msg.Marshal()
	require.NoError(t, err)
	require.Equal(t, wireGoldenMsgSwapExactIn, hex.EncodeToString(bz))

	var back types.MsgSwapExactIn
	require.NoError(t, back.Unmarshal(bz))
	require.Equal(t, msg, back)
}
