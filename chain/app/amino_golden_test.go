package app_test

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"flag"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"testing"

	cosmos_proto "github.com/cosmos/cosmos-proto"
	"github.com/cosmos/cosmos-sdk/crypto/keys/secp256k1"
	sdk "github.com/cosmos/cosmos-sdk/types"
	"github.com/cosmos/cosmos-sdk/types/tx/signing"
	authsigning "github.com/cosmos/cosmos-sdk/x/auth/signing"
	gogoproto "github.com/cosmos/gogoproto/proto"
	"github.com/stretchr/testify/require"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/reflect/protoreflect"
	"google.golang.org/protobuf/types/dynamicpb"

	"github.com/slipperyjar/degen-chain/chain/app/params"
	"github.com/slipperyjar/degen-chain/chain/testutil/apptesting"
)

// The SDK (P05) signs in SIGN_MODE_LEGACY_AMINO_JSON for Keplr and Leap. Its amino converters are
// generated from the proto schema, so this test pins what the chain expects: for every Msg it
// fills a message three ways (all fields, every other field, nothing), and records the protobuf
// bytes and the exact LEGACY_AMINO_JSON sign bytes the chain verifies against.
//
//	go test ./app -run TestAminoGolden -update-amino   # rewrite the fixture
//
// packages/sdk/test/amino.test.ts decodes each case, runs the TS converter and compares the bytes.

var updateAmino = flag.Bool("update-amino", false, "rewrite packages/sdk/test/fixtures/amino-golden.json")

const aminoGoldenPath = "../../packages/sdk/test/fixtures/amino-golden.json"

// Messages outside degen.* that apps send through the SDK and that have no CosmJS converter.
var aminoExtraMsgs = []string{"/cosmos.nft.v1beta1.MsgSend", "/cosmos.bank.v1beta1.MsgSend"}

type aminoCase struct {
	Name        string `json:"name"`
	TypeURL     string `json:"typeUrl"`
	ValueBase64 string `json:"valueBase64"`
	SignBytes   string `json:"signBytes"`
}

type aminoGolden struct {
	ChainID       string      `json:"chainId"`
	AccountNumber uint64      `json:"accountNumber"`
	Sequence      uint64      `json:"sequence"`
	Memo          string      `json:"memo"`
	Fee           aminoFee    `json:"fee"`
	Cases         []aminoCase `json:"cases"`
}

type aminoFee struct {
	Denom  string `json:"denom"`
	Amount int64  `json:"amount"`
	Gas    uint64 `json:"gas"`
}

const (
	fillAll = iota
	fillOdd
	fillNone
)

var fillNames = map[int]string{fillAll: "all fields", fillOdd: "every other field", fillNone: "empty"}

func TestAminoGolden(t *testing.T) {
	a := apptesting.Setup(t, 1)
	priv := secp256k1.GenPrivKeyFromSecret([]byte("amino-golden"))
	signer := sdk.AccAddress(priv.PubKey().Address()).String()

	g := aminoGolden{
		ChainID:       params.ChainIDs["local"],
		AccountNumber: 7,
		Sequence:      3,
		Memo:          params.MemoAppTagPrefix + "pump;v=1",
		Fee:           aminoFee{Denom: params.BaseDenom, Amount: 5000, Gas: 200_000},
	}

	var urls []string
	for _, url := range a.InterfaceRegistry().ListImplementations(sdk.MsgInterfaceProtoName) {
		if strings.HasPrefix(url, "/degen.") {
			urls = append(urls, url)
		}
	}
	urls = append(urls, aminoExtraMsgs...)
	sort.Strings(urls)
	require.GreaterOrEqual(t, len(urls), 41+len(aminoExtraMsgs))

	for _, url := range urls {
		desc, err := gogoproto.HybridResolver.FindDescriptorByName(protoreflect.FullName(strings.TrimPrefix(url, "/")))
		require.NoError(t, err, url)
		md := desc.(protoreflect.MessageDescriptor)

		for _, mode := range []int{fillAll, fillOdd, fillNone} {
			dyn := dynamicpb.NewMessage(md)
			if mode != fillNone {
				fillMessage(dyn, mode, signer)
			}
			bz, err := proto.MarshalOptions{Deterministic: true}.Marshal(dyn)
			require.NoError(t, err, url)

			msg, err := a.InterfaceRegistry().Resolve(url)
			require.NoError(t, err, url)
			require.NoError(t, gogoproto.Unmarshal(bz, msg), url)

			txb := a.TxConfig().NewTxBuilder()
			require.NoError(t, txb.SetMsgs(msg))
			txb.SetMemo(g.Memo)
			txb.SetFeeAmount(sdk.NewCoins(sdk.NewInt64Coin(g.Fee.Denom, g.Fee.Amount)))
			txb.SetGasLimit(g.Fee.Gas)
			require.NoError(t, txb.SetSignatures(signing.SignatureV2{
				PubKey:   priv.PubKey(),
				Data:     &signing.SingleSignatureData{SignMode: signing.SignMode_SIGN_MODE_LEGACY_AMINO_JSON},
				Sequence: g.Sequence,
			}))

			signBytes, err := authsigning.GetSignBytesAdapter(
				a.Ctx(), a.TxConfig().SignModeHandler(), signing.SignMode_SIGN_MODE_LEGACY_AMINO_JSON,
				authsigning.SignerData{
					Address: signer, ChainID: g.ChainID, AccountNumber: g.AccountNumber,
					Sequence: g.Sequence, PubKey: priv.PubKey(),
				},
				txb.GetTx(),
			)
			require.NoError(t, err, url)

			g.Cases = append(g.Cases, aminoCase{
				Name:        fmt.Sprintf("%s (%s)", strings.TrimPrefix(url, "/"), fillNames[mode]),
				TypeURL:     url,
				ValueBase64: base64.StdEncoding.EncodeToString(bz),
				SignBytes:   string(signBytes),
			})
		}
	}

	out, err := json.MarshalIndent(g, "", "  ")
	require.NoError(t, err)
	out = append(out, '\n')

	path := filepath.FromSlash(aminoGoldenPath)
	if *updateAmino {
		require.NoError(t, os.WriteFile(path, out, 0o600))
		return
	}
	have, err := os.ReadFile(path)
	require.NoError(t, err, "run `go test ./app -run TestAminoGolden -update-amino` to create the fixture")
	require.True(t, bytes.Equal(have, out),
		"amino sign bytes changed: run `go test ./app -run TestAminoGolden -update-amino` and `pnpm --filter @degen/sdk test`")
}

// fillMessage sets fields deterministically: every field (fillAll) or the even-indexed ones (fillOdd).
func fillMessage(m protoreflect.Message, mode int, signer string) {
	fields := m.Descriptor().Fields()
	for i := 0; i < fields.Len(); i++ {
		fd := fields.Get(i)
		if mode == fillOdd && i%2 == 1 {
			continue
		}
		switch {
		case fd.IsMap():
			continue
		case fd.IsList():
			n := uint8(2)
			if mode == fillOdd {
				n = 1
			}
			l := m.Mutable(fd).List()
			for j := uint8(0); j < n; j++ {
				if fd.Kind() == protoreflect.MessageKind {
					el := l.NewElement()
					fillNested(el.Message(), fd, mode, signer, j)
					l.Append(el)
				} else {
					l.Append(scalarValue(fd, signer, j))
				}
			}
		case fd.Kind() == protoreflect.MessageKind:
			el := m.NewField(fd)
			fillNested(el.Message(), fd, mode, signer, 0)
			m.Set(fd, el)
		default:
			m.Set(fd, scalarValue(fd, signer, 0))
		}
	}
}

func fillNested(m protoreflect.Message, fd protoreflect.FieldDescriptor, mode int, signer string, j uint8) {
	switch fd.Message().FullName() {
	case "google.protobuf.Timestamp":
		m.Set(m.Descriptor().Fields().ByName("seconds"), protoreflect.ValueOfInt64(1_765_190_000+int64(j)))
		if mode == fillOdd {
			m.Set(m.Descriptor().Fields().ByName("nanos"), protoreflect.ValueOfInt32(123_456_789))
		}
	case "google.protobuf.Duration":
		m.Set(m.Descriptor().Fields().ByName("seconds"), protoreflect.ValueOfInt64(86_400+int64(j)))
		if mode == fillOdd {
			m.Set(m.Descriptor().Fields().ByName("nanos"), protoreflect.ValueOfInt32(500))
		}
	default:
		fillMessage(m, mode, signer)
	}
}

// scalarValue fills one scalar; j is the list index (0 or 1), typed uint8 so every conversion widens.
func scalarValue(fd protoreflect.FieldDescriptor, signer string, j uint8) protoreflect.Value {
	switch fd.Kind() {
	case protoreflect.StringKind:
		switch proto.GetExtension(fd.Options(), cosmos_proto.E_Scalar).(string) {
		case "cosmos.Int":
			return protoreflect.ValueOfString(fmt.Sprintf("%d", 1_234_567_890_123_456_789+int64(j)))
		case "cosmos.AddressString":
			return protoreflect.ValueOfString(signer)
		}
		return protoreflect.ValueOfString(fmt.Sprintf("%s-%d", fd.Name(), j))
	case protoreflect.BoolKind:
		return protoreflect.ValueOfBool(true)
	case protoreflect.EnumKind:
		return protoreflect.ValueOfEnum(1)
	case protoreflect.Int32Kind, protoreflect.Sint32Kind, protoreflect.Sfixed32Kind:
		return protoreflect.ValueOfInt32(7 + int32(j))
	case protoreflect.Uint32Kind, protoreflect.Fixed32Kind:
		return protoreflect.ValueOfUint32(42 + uint32(j))
	case protoreflect.Int64Kind, protoreflect.Sint64Kind, protoreflect.Sfixed64Kind:
		return protoreflect.ValueOfInt64(1_234_567_890_123 + int64(j))
	case protoreflect.Uint64Kind, protoreflect.Fixed64Kind:
		return protoreflect.ValueOfUint64(9_876_543_210 + uint64(j))
	case protoreflect.BytesKind:
		b := make([]byte, 32)
		for k := byte(0); k < 32; k++ {
			b[k] = k + 1 + j
		}
		return protoreflect.ValueOfBytes(b)
	}
	panic(fmt.Sprintf("unsupported field kind %s of %s", fd.Kind(), fd.FullName()))
}
