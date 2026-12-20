package app

import (
	"encoding/json"
	"fmt"
	"time"

	sdkmath "cosmossdk.io/math"
	cmttypes "github.com/cometbft/cometbft/types"
	"github.com/cosmos/cosmos-sdk/codec"
	sdk "github.com/cosmos/cosmos-sdk/types"
	banktypes "github.com/cosmos/cosmos-sdk/x/bank/types"
	govtypes "github.com/cosmos/cosmos-sdk/x/gov/types"
	govv1 "github.com/cosmos/cosmos-sdk/x/gov/types/v1"
	minttypes "github.com/cosmos/cosmos-sdk/x/mint/types"
	slashingtypes "github.com/cosmos/cosmos-sdk/x/slashing/types"
	"github.com/cosmos/cosmos-sdk/x/staking"
	stakingtypes "github.com/cosmos/cosmos-sdk/x/staking/types"
	"github.com/cosmos/gogoproto/proto"

	"github.com/slipperyjar/degen-chain/chain/app/params"
	tokentypes "github.com/slipperyjar/degen-chain/chain/x/token/types"
)

// GenesisState is the genesis state of the app: module name → raw JSON.
type GenesisState map[string]json.RawMessage

// Testnet economics of 01 §4 (all TUNE: changeable later through governance).
const (
	// Staking.
	MaxValidators = 50
	UnbondingTime = 24 * time.Hour

	// Mint: fixed 5% inflation, block time ≈ 1 s → 365.25 × 24 × 3600 blocks per year.
	BlocksPerYear = 31_557_600

	// Slashing.
	SignedBlocksWindow   = 10_000
	DowntimeJailDuration = 10 * time.Minute

	// Gov.
	VotingPeriod          = time.Hour
	ExpeditedVotingPeriod = 15 * time.Minute
	MinDepositDisplay     = 1_000
	// ExpeditedMinDepositDisplay must exceed MinDepositDisplay (gov invariant); 01 §4 does not set it.
	ExpeditedMinDepositDisplay = 5_000
)

// Consensus parameters of the block (01 §4, P19). CometBFT's defaults are a 21 MB block and no
// block gas limit (max_gas = -1): one block could then carry as much work as its bytes allow and
// stall the 1 s block time. A gas limit bounds the work of a block; the heaviest single message
// (an x/nftlaunch admin mint to 100 wallets, ≈ 2.5M gas, P19 TestNFTGas) fits 40 times over.
// Evidence older than the unbonding period cannot be punished any more, so it expires with it.
const (
	BlockMaxGas            int64 = 100_000_000
	BlockMaxBytes          int64 = 4 * 1024 * 1024
	EvidenceMaxAgeDuration       = UnbondingTime
	// EvidenceMaxAgeNumBlocks is the unbonding period in ≈ 1 s blocks.
	EvidenceMaxAgeNumBlocks int64 = int64(UnbondingTime / time.Second)
)

// ApplyConsensusParams sets the block and evidence limits above on a genesis' consensus params
// (`degend init`); the other CometBFT defaults stay.
func ApplyConsensusParams(p *cmttypes.ConsensusParams) error {
	p.Block.MaxGas = BlockMaxGas
	p.Block.MaxBytes = BlockMaxBytes
	p.Evidence.MaxAgeDuration = EvidenceMaxAgeDuration
	p.Evidence.MaxAgeNumBlocks = EvidenceMaxAgeNumBlocks
	if p.Evidence.MaxBytes > p.Block.MaxBytes {
		p.Evidence.MaxBytes = p.Block.MaxBytes / 2
	}
	return p.ValidateBasic()
}

// Decimal parameters of 01 §4.
var (
	Inflation               = sdkmath.LegacyMustNewDecFromStr("0.05")
	MinSignedPerWindow      = sdkmath.LegacyMustNewDecFromStr("0.5")
	SlashFractionDoubleSign = sdkmath.LegacyMustNewDecFromStr("0.05")
	SlashFractionDowntime   = sdkmath.LegacyMustNewDecFromStr("0.0001")
)

// NativeDenomMetadata is the x/bank metadata of the native coin (01 §1, §3).
func NativeDenomMetadata() banktypes.Metadata {
	return banktypes.Metadata{
		Description: fmt.Sprintf("The native coin of %s (testnet, no value)", params.BrandName),
		DenomUnits: []*banktypes.DenomUnit{
			{Denom: params.BaseDenom, Exponent: 0},
			{Denom: params.DisplayDenom, Exponent: params.DenomExponent},
		},
		Base:    params.BaseDenom,
		Display: params.DisplayDenom,
		Name:    params.DisplayDenom,
		Symbol:  params.DisplayDenom,
	}
}

// ApplyNetworkGenesis rewrites module genesis states with the network parameters of 01 §4:
// staking, mint, slashing, gov, the native denom metadata and x/token defaults. Accounts and
// balances are left untouched (see `degend genesis apply-allocations`).
func ApplyNetworkGenesis(cdc codec.JSONCodec, gs GenesisState) (GenesisState, error) {
	out := make(GenesisState, len(gs))
	for k, v := range gs {
		out[k] = v
	}

	var stakingGen stakingtypes.GenesisState
	if err := cdc.UnmarshalJSON(gs[stakingtypes.ModuleName], &stakingGen); err != nil {
		return nil, fmt.Errorf("staking genesis: %w", err)
	}
	stakingGen.Params.BondDenom = params.BaseDenom
	stakingGen.Params.MaxValidators = MaxValidators
	stakingGen.Params.UnbondingTime = UnbondingTime
	if err := setModule(cdc, out, stakingtypes.ModuleName, &stakingGen, func() error { return staking.ValidateGenesis(&stakingGen) }); err != nil {
		return nil, err
	}

	var mint minttypes.GenesisState
	if err := cdc.UnmarshalJSON(gs[minttypes.ModuleName], &mint); err != nil {
		return nil, fmt.Errorf("mint genesis: %w", err)
	}
	mint.Minter.Inflation = Inflation
	mint.Params.MintDenom = params.BaseDenom
	mint.Params.InflationMin = Inflation
	mint.Params.InflationMax = Inflation
	mint.Params.InflationRateChange = sdkmath.LegacyZeroDec()
	mint.Params.BlocksPerYear = BlocksPerYear
	if err := setModule(cdc, out, minttypes.ModuleName, &mint, func() error { return minttypes.ValidateGenesis(mint) }); err != nil {
		return nil, err
	}

	var slashing slashingtypes.GenesisState
	if err := cdc.UnmarshalJSON(gs[slashingtypes.ModuleName], &slashing); err != nil {
		return nil, fmt.Errorf("slashing genesis: %w", err)
	}
	slashing.Params.SignedBlocksWindow = SignedBlocksWindow
	slashing.Params.MinSignedPerWindow = MinSignedPerWindow
	slashing.Params.DowntimeJailDuration = DowntimeJailDuration
	slashing.Params.SlashFractionDoubleSign = SlashFractionDoubleSign
	slashing.Params.SlashFractionDowntime = SlashFractionDowntime
	if err := setModule(cdc, out, slashingtypes.ModuleName, &slashing, func() error { return slashingtypes.ValidateGenesis(slashing) }); err != nil {
		return nil, err
	}

	var gov govv1.GenesisState
	if err := cdc.UnmarshalJSON(gs[govtypes.ModuleName], &gov); err != nil {
		return nil, fmt.Errorf("gov genesis: %w", err)
	}
	if gov.Params == nil {
		p := govv1.DefaultParams()
		gov.Params = &p
	}
	votingPeriod, expedited := VotingPeriod, ExpeditedVotingPeriod
	gov.Params.VotingPeriod = &votingPeriod
	gov.Params.ExpeditedVotingPeriod = &expedited
	gov.Params.MinDeposit = sdk.NewCoins(sdk.NewCoin(params.BaseDenom, tokentypes.DisplayToBase(MinDepositDisplay)))
	gov.Params.ExpeditedMinDeposit = sdk.NewCoins(sdk.NewCoin(params.BaseDenom, tokentypes.DisplayToBase(ExpeditedMinDepositDisplay)))
	if err := setModule(cdc, out, govtypes.ModuleName, &gov, func() error { return govv1.ValidateGenesis(&gov) }); err != nil {
		return nil, err
	}

	var bank banktypes.GenesisState
	if err := cdc.UnmarshalJSON(gs[banktypes.ModuleName], &bank); err != nil {
		return nil, fmt.Errorf("bank genesis: %w", err)
	}
	native := NativeDenomMetadata()
	replaced := false
	for i, md := range bank.DenomMetadata {
		if md.Base == native.Base {
			bank.DenomMetadata[i], replaced = native, true
		}
	}
	if !replaced {
		bank.DenomMetadata = append(bank.DenomMetadata, native)
	}
	if err := setModule(cdc, out, banktypes.ModuleName, &bank, bank.Validate); err != nil {
		return nil, err
	}

	var token tokentypes.GenesisState
	if err := cdc.UnmarshalJSON(gs[tokentypes.ModuleName], &token); err != nil {
		return nil, fmt.Errorf("token genesis: %w", err)
	}
	token.Params = tokentypes.DefaultParams()
	if err := setModule(cdc, out, tokentypes.ModuleName, &token, token.Validate); err != nil {
		return nil, err
	}
	return out, nil
}

func setModule(cdc codec.JSONCodec, gs GenesisState, name string, msg proto.Message, validate func() error) error {
	if err := validate(); err != nil {
		return fmt.Errorf("%s genesis: %w", name, err)
	}
	bz, err := cdc.MarshalJSON(msg)
	if err != nil {
		return fmt.Errorf("%s genesis: %w", name, err)
	}
	gs[name] = bz
	return nil
}
