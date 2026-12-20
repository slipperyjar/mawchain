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
	legacy.RegisterAminoMsg(cdc, &MsgCreateToken{}, "degen/token/MsgCreateToken")
	legacy.RegisterAminoMsg(cdc, &MsgUpdateMetadata{}, "degen/token/MsgUpdateMetadata")
	legacy.RegisterAminoMsg(cdc, &MsgRenounceAdmin{}, "degen/token/MsgRenounceAdmin")
	legacy.RegisterAminoMsg(cdc, &MsgMint{}, "degen/token/MsgMint")
	legacy.RegisterAminoMsg(cdc, &MsgBurn{}, "degen/token/MsgBurn")
	legacy.RegisterAminoMsg(cdc, &MsgRegisterExternal{}, "degen/token/MsgRegisterExternal")
	legacy.RegisterAminoMsg(cdc, &MsgUpdateParams{}, "degen/x/token/MsgUpdateParams")
	cdc.RegisterConcrete(&Params{}, "degen/x/token/Params", nil)
}

// RegisterInterfaces registers the Msg implementations and the Msg service descriptor.
func RegisterInterfaces(registry codectypes.InterfaceRegistry) {
	registry.RegisterImplementations((*sdk.Msg)(nil),
		&MsgCreateToken{},
		&MsgUpdateMetadata{},
		&MsgRenounceAdmin{},
		&MsgMint{},
		&MsgBurn{},
		&MsgRegisterExternal{},
		&MsgUpdateParams{},
	)
	msgservice.RegisterMsgServiceDesc(registry, &_Msg_serviceDesc)
}
