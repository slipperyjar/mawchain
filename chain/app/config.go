package app

import (
	sdkmath "cosmossdk.io/math"
	sdk "github.com/cosmos/cosmos-sdk/types"

	"github.com/slipperyjar/degen-chain/chain/app/params"
)

func init() {
	SetConfig()
}

// SetConfig applies the network identity from chain.json (via app/params) to the SDK globals:
// bech32 prefixes, coin type, bond denom and power reduction. It seals the config, so it runs
// once from init(); later calls are no-ops.
func SetConfig() {
	cfg := sdk.GetConfig()
	if cfg.GetBech32AccountAddrPrefix() == params.Bech32Prefix && cfg.GetCoinType() == params.CoinType {
		return
	}
	cfg.SetCoinType(params.CoinType)
	cfg.SetPurpose(44)
	cfg.SetBech32PrefixForAccount(params.Bech32Prefix, params.Bech32PrefixAccPub)
	cfg.SetBech32PrefixForValidator(params.Bech32PrefixValAddr, params.Bech32PrefixValPub)
	cfg.SetBech32PrefixForConsensusNode(params.Bech32PrefixConsAddr, params.Bech32PrefixConsPub)
	cfg.Seal()

	sdk.DefaultBondDenom = params.BaseDenom
	// One unit of consensus power = one display coin (10^exponent base units).
	sdk.DefaultPowerReduction = sdkmath.NewIntWithDecimal(1, int(params.DenomExponent))
}
