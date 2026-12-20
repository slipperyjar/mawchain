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
	legacy.RegisterAminoMsg(cdc, &MsgCreateCollection{}, "degen/nftlaunch/MsgCreateCollection")
	legacy.RegisterAminoMsg(cdc, &MsgUpdatePhases{}, "degen/nftlaunch/MsgUpdatePhases")
	legacy.RegisterAminoMsg(cdc, &MsgMint{}, "degen/nftlaunch/MsgMint")
	legacy.RegisterAminoMsg(cdc, &MsgAdminMint{}, "degen/nftlaunch/MsgAdminMint")
	legacy.RegisterAminoMsg(cdc, &MsgReveal{}, "degen/nftlaunch/MsgReveal")
	legacy.RegisterAminoMsg(cdc, &MsgFreezeMetadata{}, "degen/nftlaunch/MsgFreezeMetadata")
	legacy.RegisterAminoMsg(cdc, &MsgWithdrawProceeds{}, "degen/nftlaunch/MsgWithdrawProceeds")
	legacy.RegisterAminoMsg(cdc, &MsgUpdateParams{}, "degen/x/nftlaunch/MsgUpdateParams")
	cdc.RegisterConcrete(&Params{}, "degen/x/nftlaunch/Params", nil)
}

// RegisterInterfaces registers the Msg implementations and the Msg service descriptor.
func RegisterInterfaces(registry codectypes.InterfaceRegistry) {
	registry.RegisterImplementations((*sdk.Msg)(nil),
		&MsgCreateCollection{},
		&MsgUpdatePhases{},
		&MsgMint{},
		&MsgAdminMint{},
		&MsgReveal{},
		&MsgFreezeMetadata{},
		&MsgWithdrawProceeds{},
		&MsgUpdateParams{},
	)
	msgservice.RegisterMsgServiceDesc(registry, &_Msg_serviceDesc)
}
