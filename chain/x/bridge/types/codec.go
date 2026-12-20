package types

import (
	"github.com/cosmos/cosmos-sdk/codec"
	"github.com/cosmos/cosmos-sdk/codec/legacy"
	codectypes "github.com/cosmos/cosmos-sdk/codec/types"
	sdk "github.com/cosmos/cosmos-sdk/types"
	"github.com/cosmos/cosmos-sdk/types/msgservice"
)

// RegisterLegacyAminoCodec registers amino names for Ledger / legacy amino-JSON signing.
func RegisterLegacyAminoCodec(cdc *codec.LegacyAmino) {
	legacy.RegisterAminoMsg(cdc, &MsgSubmitInbound{}, "degen/bridge/MsgSubmitInbound")
	legacy.RegisterAminoMsg(cdc, &MsgBridgeOut{}, "degen/bridge/MsgBridgeOut")
	legacy.RegisterAminoMsg(cdc, &MsgSubmitOutboundSig{}, "degen/bridge/MsgSubmitOutboundSig")
	legacy.RegisterAminoMsg(cdc, &MsgPause{}, "degen/bridge/MsgPause")
	legacy.RegisterAminoMsg(cdc, &MsgUnpause{}, "degen/bridge/MsgUnpause")
	legacy.RegisterAminoMsg(cdc, &MsgUpdateBridgeParams{}, "degen/x/bridge/MsgUpdateBridgeParams")
	cdc.RegisterConcrete(&Params{}, "degen/x/bridge/Params", nil)
}

// RegisterInterfaces registers the Msg implementations and the Msg service descriptor.
func RegisterInterfaces(registry codectypes.InterfaceRegistry) {
	registry.RegisterImplementations((*sdk.Msg)(nil),
		&MsgSubmitInbound{},
		&MsgBridgeOut{},
		&MsgSubmitOutboundSig{},
		&MsgPause{},
		&MsgUnpause{},
		&MsgUpdateBridgeParams{},
	)
	msgservice.RegisterMsgServiceDesc(registry, &_Msg_serviceDesc)
}
