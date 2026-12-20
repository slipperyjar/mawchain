package app

import (
	"fmt"
	"slices"
	"strings"

	msgv1 "cosmossdk.io/api/cosmos/msg/v1"
	gogoproto "github.com/cosmos/gogoproto/proto"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/reflect/protoreflect"

	codectypes "github.com/cosmos/cosmos-sdk/codec/types"
	sdk "github.com/cosmos/cosmos-sdk/types"

	"github.com/slipperyjar/degen-chain/chain/app/params"
)

// govOnlyMsgs are the chain's messages that only the gov authority signs: params updates, external
// token registration and the bridge's attester set. A breaker account never gets them, so it can
// never block the governance fix of an incident.
var govOnlyMsgs = map[protoreflect.Name]bool{
	"MsgUpdateParams":       true,
	"MsgUpdateBridgeParams": true,
	"MsgRegisterExternal":   true,
}

// safetyMsgs are emergency controls themselves: the bridge guardian's pause. A breaker must never
// be able to stop it (unpausing stays breakable: tripping it keeps a pause in place).
var safetyMsgs = map[protoreflect.Name]bool{
	"MsgPause": true,
}

// userAuthorityMsgs name their user signer "authority" but are signed by users (the metadata
// admin of a token). TestCircuitBreakableMsgURLs fails when a new "authority" message is in
// neither list.
var userAuthorityMsgs = map[protoreflect.Name]bool{
	"MsgUpdateMetadata": true,
}

// CircuitBreakableMsgURLs lists the Msg type URLs of the chain's own modules that users and
// operators sign: the set a breaker account gets with LEVEL_SOME_MSGS (01 §4).
func CircuitBreakableMsgURLs(reg codectypes.InterfaceRegistry) ([]string, error) {
	prefix := "/" + params.CodeName + "."
	var out []string
	for _, url := range reg.ListImplementations(sdk.MsgInterfaceProtoName) {
		if !strings.HasPrefix(url, prefix) {
			continue
		}
		desc, err := gogoproto.HybridResolver.FindDescriptorByName(protoreflect.FullName(strings.TrimPrefix(url, "/")))
		if err != nil {
			return nil, fmt.Errorf("descriptor of %s: %w", url, err)
		}
		md, ok := desc.(protoreflect.MessageDescriptor)
		if !ok {
			return nil, fmt.Errorf("%s is not a message", url)
		}
		if govOnlyMsgs[md.Name()] || safetyMsgs[md.Name()] {
			continue
		}
		signers, _ := proto.GetExtension(md.Options(), msgv1.E_Signer).([]string)
		if slices.Equal(signers, []string{"authority"}) && !userAuthorityMsgs[md.Name()] {
			return nil, fmt.Errorf("%s is signed by \"authority\": add it to govOnlyMsgs or userAuthorityMsgs", url)
		}
		out = append(out, url)
	}
	slices.Sort(out)
	return out, nil
}
