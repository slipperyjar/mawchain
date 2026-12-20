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
	legacy.RegisterAminoMsg(cdc, &MsgCreatePool{}, "degen/amm/MsgCreatePool")
	legacy.RegisterAminoMsg(cdc, &MsgAddLiquidity{}, "degen/amm/MsgAddLiquidity")
	legacy.RegisterAminoMsg(cdc, &MsgRemoveLiquidity{}, "degen/amm/MsgRemoveLiquidity")
	legacy.RegisterAminoMsg(cdc, &MsgSwapExactIn{}, "degen/amm/MsgSwapExactIn")
	legacy.RegisterAminoMsg(cdc, &MsgSwapExactOut{}, "degen/amm/MsgSwapExactOut")
	legacy.RegisterAminoMsg(cdc, &MsgUpdateParams{}, "degen/x/amm/MsgUpdateParams")
	cdc.RegisterConcrete(&Params{}, "degen/x/amm/Params", nil)
}

// RegisterInterfaces registers the Msg implementations and the Msg service descriptor.
func RegisterInterfaces(registry codectypes.InterfaceRegistry) {
	registry.RegisterImplementations((*sdk.Msg)(nil),
		&MsgCreatePool{},
		&MsgAddLiquidity{},
		&MsgRemoveLiquidity{},
		&MsgSwapExactIn{},
		&MsgSwapExactOut{},
		&MsgUpdateParams{},
	)
	msgservice.RegisterMsgServiceDesc(registry, &_Msg_serviceDesc)
}
