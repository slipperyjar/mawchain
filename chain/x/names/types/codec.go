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
	legacy.RegisterAminoMsg(cdc, &MsgRegister{}, "degen/names/MsgRegister")
	legacy.RegisterAminoMsg(cdc, &MsgRenew{}, "degen/names/MsgRenew")
	legacy.RegisterAminoMsg(cdc, &MsgTransfer{}, "degen/names/MsgTransfer")
	legacy.RegisterAminoMsg(cdc, &MsgSetPrimary{}, "degen/names/MsgSetPrimary")
	legacy.RegisterAminoMsg(cdc, &MsgSetRecords{}, "degen/names/MsgSetRecords")
	legacy.RegisterAminoMsg(cdc, &MsgUpdateParams{}, "degen/x/names/MsgUpdateParams")
	cdc.RegisterConcrete(&Params{}, "degen/x/names/Params", nil)
}

// RegisterInterfaces registers the Msg implementations and the Msg service descriptor.
func RegisterInterfaces(registry codectypes.InterfaceRegistry) {
	registry.RegisterImplementations((*sdk.Msg)(nil),
		&MsgRegister{},
		&MsgRenew{},
		&MsgTransfer{},
		&MsgSetPrimary{},
		&MsgSetRecords{},
		&MsgUpdateParams{},
	)
	msgservice.RegisterMsgServiceDesc(registry, &_Msg_serviceDesc)
}
