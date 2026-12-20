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
	legacy.RegisterAminoMsg(cdc, &MsgCreate{}, "degen/launchpad/MsgCreate")
	legacy.RegisterAminoMsg(cdc, &MsgBuy{}, "degen/launchpad/MsgBuy")
	legacy.RegisterAminoMsg(cdc, &MsgSell{}, "degen/launchpad/MsgSell")
	legacy.RegisterAminoMsg(cdc, &MsgClaimCreatorFees{}, "degen/launchpad/MsgClaimCreatorFees")
	legacy.RegisterAminoMsg(cdc, &MsgUpdateParams{}, "degen/x/launchpad/MsgUpdateParams")
	cdc.RegisterConcrete(&Params{}, "degen/x/launchpad/Params", nil)
}

// RegisterInterfaces registers the Msg implementations and the Msg service descriptor.
func RegisterInterfaces(registry codectypes.InterfaceRegistry) {
	registry.RegisterImplementations((*sdk.Msg)(nil),
		&MsgCreate{},
		&MsgBuy{},
		&MsgSell{},
		&MsgClaimCreatorFees{},
		&MsgUpdateParams{},
	)
	msgservice.RegisterMsgServiceDesc(registry, &_Msg_serviceDesc)
}
