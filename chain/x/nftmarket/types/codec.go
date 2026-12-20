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
	legacy.RegisterAminoMsg(cdc, &MsgList{}, "degen/nftmarket/MsgList")
	legacy.RegisterAminoMsg(cdc, &MsgCancelListing{}, "degen/nftmarket/MsgCancelListing")
	legacy.RegisterAminoMsg(cdc, &MsgBuy{}, "degen/nftmarket/MsgBuy")
	legacy.RegisterAminoMsg(cdc, &MsgMakeOffer{}, "degen/nftmarket/MsgMakeOffer")
	legacy.RegisterAminoMsg(cdc, &MsgCancelOffer{}, "degen/nftmarket/MsgCancelOffer")
	legacy.RegisterAminoMsg(cdc, &MsgAcceptOffer{}, "degen/nftmarket/MsgAcceptOffer")
	legacy.RegisterAminoMsg(cdc, &MsgMakeCollectionOffer{}, "degen/nftmarket/MsgMakeCollectionOffer")
	legacy.RegisterAminoMsg(cdc, &MsgAcceptCollectionOffer{}, "degen/nftmarket/MsgAcceptCollOffer")
	legacy.RegisterAminoMsg(cdc, &MsgUpdateParams{}, "degen/x/nftmarket/MsgUpdateParams")
	cdc.RegisterConcrete(&Params{}, "degen/x/nftmarket/Params", nil)
}

// RegisterInterfaces registers the Msg implementations and the Msg service descriptor.
func RegisterInterfaces(registry codectypes.InterfaceRegistry) {
	registry.RegisterImplementations((*sdk.Msg)(nil),
		&MsgList{},
		&MsgCancelListing{},
		&MsgBuy{},
		&MsgMakeOffer{},
		&MsgCancelOffer{},
		&MsgAcceptOffer{},
		&MsgMakeCollectionOffer{},
		&MsgAcceptCollectionOffer{},
		&MsgUpdateParams{},
	)
	msgservice.RegisterMsgServiceDesc(registry, &_Msg_serviceDesc)
}
