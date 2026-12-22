package cmd

import (
	"encoding/json"
	"fmt"

	circuittypes "cosmossdk.io/x/circuit/types"
	"github.com/cosmos/cosmos-sdk/client"
	"github.com/cosmos/cosmos-sdk/client/flags"
	"github.com/cosmos/cosmos-sdk/codec"
	codectypes "github.com/cosmos/cosmos-sdk/codec/types"
	"github.com/cosmos/cosmos-sdk/server"
	sdk "github.com/cosmos/cosmos-sdk/types"
	"github.com/cosmos/cosmos-sdk/x/genutil"
	genutiltypes "github.com/cosmos/cosmos-sdk/x/genutil/types"
	"github.com/spf13/cobra"

	"github.com/slipperyjar/degen-chain/chain/app"
)

// SetCircuitBreaker grants addr LEVEL_SOME_MSGS over app.CircuitBreakableMsgURLs in the x/circuit
// genesis of appState, replacing an earlier grant of the same address.
func SetCircuitBreaker(cdc codec.JSONCodec, reg codectypes.InterfaceRegistry, appState map[string]json.RawMessage, addr string) (map[string]json.RawMessage, error) {
	if _, err := sdk.AccAddressFromBech32(addr); err != nil {
		return nil, fmt.Errorf("breaker address: %w", err)
	}
	urls, err := app.CircuitBreakableMsgURLs(reg)
	if err != nil {
		return nil, err
	}
	if len(urls) == 0 {
		return nil, fmt.Errorf("no breakable messages registered")
	}
	gs := &circuittypes.GenesisState{}
	if raw, ok := appState[circuittypes.ModuleName]; ok && len(raw) > 0 {
		if err := cdc.UnmarshalJSON(raw, gs); err != nil {
			return nil, fmt.Errorf("parse circuit genesis: %w", err)
		}
	}
	perms := gs.AccountPermissions[:0]
	for _, p := range gs.AccountPermissions {
		if p.Address != addr {
			perms = append(perms, p)
		}
	}
	gs.AccountPermissions = append(perms, &circuittypes.GenesisAccountPermissions{
		Address: addr,
		Permissions: &circuittypes.Permissions{
			Level:         circuittypes.Permissions_LEVEL_SOME_MSGS,
			LimitTypeUrls: urls,
		},
	})
	out, err := cdc.MarshalJSON(gs)
	if err != nil {
		return nil, err
	}
	appState[circuittypes.ModuleName] = out
	return appState, nil
}

// NewSetCircuitBreakerCmd is `degend genesis set-circuit-breaker [address]`.
func NewSetCircuitBreakerCmd(defaultNodeHome string) *cobra.Command {
	cmd := &cobra.Command{
		Use:   "set-circuit-breaker [address]",
		Short: "Let an account (the team multisig) disable messages of the chain's modules in an incident",
		Long: `Grants the address LEVEL_SOME_MSGS in the x/circuit genesis over every Msg of the chain's
own modules that is not signed by the gov authority (see 'degend circuit-msgs'). With it one
transaction (MsgTripCircuitBreaker) stops a message type; MsgResetCircuitBreaker re-enables it.
Running networks grant the same right with a governance proposal (MsgAuthorizeCircuitBreaker);
infra/runbooks/module-vulnerability.md has both.`,
		Args: cobra.ExactArgs(1),
		RunE: func(cmd *cobra.Command, args []string) error {
			clientCtx := client.GetClientContextFromCmd(cmd)
			genFile := server.GetServerContextFromCmd(cmd).Config.GenesisFile()
			appState, appGenesis, err := genutiltypes.GenesisStateFromGenFile(genFile)
			if err != nil {
				return err
			}
			if appState, err = SetCircuitBreaker(clientCtx.Codec, clientCtx.InterfaceRegistry, appState, args[0]); err != nil {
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

// NewCircuitMsgsCmd is `degend circuit-msgs`: the type URLs for limit_type_urls, as a JSON array.
func NewCircuitMsgsCmd() *cobra.Command {
	return &cobra.Command{
		Use:   "circuit-msgs",
		Short: "Print the Msg type URLs a circuit-breaker account may disable (JSON array)",
		Args:  cobra.NoArgs,
		RunE: func(cmd *cobra.Command, _ []string) error {
			urls, err := app.CircuitBreakableMsgURLs(client.GetClientContextFromCmd(cmd).InterfaceRegistry)
			if err != nil {
				return err
			}
			bz, err := json.MarshalIndent(urls, "", "  ")
			if err != nil {
				return err
			}
			cmd.Println(string(bz))
			return nil
		},
	}
}
