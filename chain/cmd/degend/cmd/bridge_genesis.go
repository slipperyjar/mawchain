package cmd

import (
	"encoding/json"
	"fmt"
	"os"

	"github.com/cosmos/cosmos-sdk/client"
	"github.com/cosmos/cosmos-sdk/client/flags"
	"github.com/cosmos/cosmos-sdk/codec"
	"github.com/cosmos/cosmos-sdk/server"
	"github.com/cosmos/cosmos-sdk/x/genutil"
	genutiltypes "github.com/cosmos/cosmos-sdk/x/genutil/types"
	"github.com/spf13/cobra"

	bridgetypes "github.com/slipperyjar/degen-chain/chain/x/bridge/types"
)

// SetBridgeParams replaces the x/bridge params in an app state with the proto-JSON params in bz.
// The params are validated; wrapped tokens of the assets are created by InitGenesis.
func SetBridgeParams(cdc codec.JSONCodec, appState map[string]json.RawMessage, bz []byte) (map[string]json.RawMessage, error) {
	var p bridgetypes.Params
	if err := cdc.UnmarshalJSON(bz, &p); err != nil {
		return nil, fmt.Errorf("parse bridge params: %w", err)
	}
	if err := p.Validate(); err != nil {
		return nil, err
	}
	gs := bridgetypes.DefaultGenesis()
	if raw, ok := appState[bridgetypes.ModuleName]; ok && len(raw) > 0 {
		if err := cdc.UnmarshalJSON(raw, gs); err != nil {
			return nil, fmt.Errorf("parse bridge genesis: %w", err)
		}
	}
	gs.Params = p
	if err := gs.Validate(); err != nil {
		return nil, err
	}
	out, err := cdc.MarshalJSON(gs)
	if err != nil {
		return nil, err
	}
	appState[bridgetypes.ModuleName] = out
	return appState, nil
}

// NewSetBridgeParamsCmd is `degend genesis set-bridge-params [params.json]`.
func NewSetBridgeParamsCmd(defaultNodeHome string) *cobra.Command {
	cmd := &cobra.Command{
		Use:   "set-bridge-params [params.json]",
		Short: "Configure x/bridge in genesis.json: attesters, threshold, guardian, chains and assets (P14)",
		Long: `Reads x/bridge Params in proto JSON (the format of 'degend q bridge params -o json' under
"params"), validates them and writes them into genesis.json. Every asset gets its wrapped token
created in x/token when the chain starts. Networks that are already running change the bridge with
a governance proposal (MsgUpdateBridgeParams) instead.`,
		Args: cobra.ExactArgs(1),
		RunE: func(cmd *cobra.Command, args []string) error {
			clientCtx := client.GetClientContextFromCmd(cmd)
			bz, err := os.ReadFile(args[0])
			if err != nil {
				return err
			}
			genFile := server.GetServerContextFromCmd(cmd).Config.GenesisFile()
			appState, appGenesis, err := genutiltypes.GenesisStateFromGenFile(genFile)
			if err != nil {
				return err
			}
			if appState, err = SetBridgeParams(clientCtx.Codec, appState, bz); err != nil {
				return err
			}
			if appGenesis.AppState, err = json.MarshalIndent(appState, "", " "); err != nil {
				return err
			}
			return genutil.ExportGenesisFile(appGenesis, genFile)
		},
	}
	cmd.Flags().String(flags.FlagHome, defaultNodeHome, "node home directory")
	return cmd
}
