package cmd

import (
	"encoding/json"
	"fmt"

	"github.com/cosmos/cosmos-sdk/client"
	"github.com/cosmos/cosmos-sdk/server"
	"github.com/cosmos/cosmos-sdk/types/module"
	"github.com/cosmos/cosmos-sdk/x/genutil"
	genutilcli "github.com/cosmos/cosmos-sdk/x/genutil/client/cli"
	genutiltypes "github.com/cosmos/cosmos-sdk/x/genutil/types"
	"github.com/spf13/cobra"

	"github.com/slipperyjar/degen-chain/chain/app"
)

// NewInitCmd is the SDK `init` command followed by the network genesis parameters of 01 §4
// (staking, mint, slashing, gov, native denom metadata) and the block and evidence limits of
// app.ApplyConsensusParams. `degend init` therefore produces a
// genesis that is ready for `genesis apply-allocations` and gentx.
func NewInitCmd(mbm module.BasicManager, defaultNodeHome string) *cobra.Command {
	cmd := genutilcli.InitCmd(mbm, defaultNodeHome)
	sdkRun := cmd.RunE
	cmd.Short += " (with Degen network parameters)"
	cmd.RunE = func(cmd *cobra.Command, args []string) error {
		if err := sdkRun(cmd, args); err != nil {
			return err
		}
		clientCtx := client.GetClientContextFromCmd(cmd)
		genFile := server.GetServerContextFromCmd(cmd).Config.GenesisFile()
		return applyNetworkGenesisFile(clientCtx, genFile)
	}
	return cmd
}

func applyNetworkGenesisFile(clientCtx client.Context, genFile string) error {
	appGenesis, err := genutiltypes.AppGenesisFromFile(genFile)
	if err != nil {
		return fmt.Errorf("read genesis: %w", err)
	}
	var state app.GenesisState
	if err := json.Unmarshal(appGenesis.AppState, &state); err != nil {
		return fmt.Errorf("parse app_state: %w", err)
	}
	state, err = app.ApplyNetworkGenesis(clientCtx.Codec, state)
	if err != nil {
		return err
	}
	if appGenesis.Consensus == nil || appGenesis.Consensus.Params == nil {
		return fmt.Errorf("genesis has no consensus params")
	}
	if err := app.ApplyConsensusParams(appGenesis.Consensus.Params); err != nil {
		return fmt.Errorf("consensus params: %w", err)
	}
	if appGenesis.AppState, err = json.MarshalIndent(state, "", " "); err != nil {
		return err
	}
	return genutil.ExportGenesisFile(appGenesis, genFile)
}
