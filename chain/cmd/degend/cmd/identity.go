package cmd

import (
	"encoding/json"
	"fmt"
	"sort"
	"strconv"

	"github.com/spf13/cobra"

	"github.com/slipperyjar/degen-chain/chain/app/params"
)

const flagFormat = "format"
const flagNetwork = "network"

// identityVars returns the network identity compiled into this binary (from chain.json via
// app/params), with the same variable names as infra/localnet/chain.env.
func identityVars(network string) (map[string]string, error) {
	chainID, ok := params.ChainIDs[network]
	if !ok {
		return nil, fmt.Errorf("unknown network %q (want local, devnet or testnet)", network)
	}
	return map[string]string{
		"DEGEN_CODENAME":        params.CodeName,
		"DEGEN_BRAND_NAME":      params.BrandName,
		"DEGEN_DOMAIN":          params.Domain,
		"DEGEN_CHAIN_ID":        chainID,
		"DEGEN_BECH32_PREFIX":   params.Bech32Prefix,
		"DEGEN_COIN_TYPE":       strconv.FormatUint(uint64(params.CoinType), 10),
		"DEGEN_COIN_TYPE_FINAL": strconv.FormatBool(params.CoinTypeFinal),
		"DEGEN_DENOM":           params.BaseDenom,
		"DEGEN_DISPLAY_DENOM":   params.DisplayDenom,
		"DEGEN_DENOM_EXPONENT":  strconv.FormatUint(uint64(params.DenomExponent), 10),
		"DEGEN_MIN_GAS_PRICES":  params.MinGasPrices,
	}, nil
}

// NewIdentityCmd prints the network identity so that shell scripts never hardcode it:
//
//	eval "$(degend identity --network local)"
func NewIdentityCmd() *cobra.Command {
	cmd := &cobra.Command{
		Use:   "identity",
		Short: "Print the network identity compiled from chain.json (env or json)",
		Args:  cobra.NoArgs,
		// Offline: skip the root pre-run, which would create config files in the node home
		// (scripts call identity before they create the home).
		PersistentPreRunE: func(*cobra.Command, []string) error { return nil },
		RunE: func(cmd *cobra.Command, _ []string) error {
			network, _ := cmd.Flags().GetString(flagNetwork)
			format, _ := cmd.Flags().GetString(flagFormat)
			vars, err := identityVars(network)
			if err != nil {
				return err
			}
			out := cmd.OutOrStdout()
			switch format {
			case "json":
				bz, err := json.MarshalIndent(vars, "", "  ")
				if err != nil {
					return err
				}
				_, err = fmt.Fprintln(out, string(bz))
				return err
			case "env":
				keys := make([]string, 0, len(vars))
				for k := range vars {
					keys = append(keys, k)
				}
				sort.Strings(keys)
				for _, k := range keys {
					if _, err := fmt.Fprintf(out, "%s=%s\n", k, strconv.Quote(vars[k])); err != nil {
						return err
					}
				}
				return nil
			default:
				return fmt.Errorf("unknown --%s %q (want env or json)", flagFormat, format)
			}
		},
	}
	cmd.Flags().String(flagNetwork, "local", "network whose chain ID to print: local, devnet or testnet")
	cmd.Flags().String(flagFormat, "env", "output format: env (shell-quoted KEY=value lines) or json")
	return cmd
}
