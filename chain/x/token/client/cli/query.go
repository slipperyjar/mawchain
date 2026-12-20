package cli

import (
	"encoding/hex"
	"fmt"

	"github.com/cosmos/cosmos-sdk/client"
	sdk "github.com/cosmos/cosmos-sdk/types"
	"github.com/spf13/cobra"

	"github.com/slipperyjar/degen-chain/chain/x/token/types"
)

// GetQueryCmd returns the x/token query root with the hand-written commands.
func GetQueryCmd() *cobra.Command {
	cmd := &cobra.Command{
		Use:                        types.ModuleName,
		Short:                      "x/token queries",
		DisableFlagParsing:         true,
		SuggestionsMinimumDistance: 2,
		RunE:                       client.ValidateCmd,
	}
	cmd.AddCommand(CmdDeriveTA())
	return cmd
}

// CmdDeriveTA is `degend q token derive-ta [creator] [salt-hex]`: offline TA derivation (01 §2.3).
func CmdDeriveTA() *cobra.Command {
	return &cobra.Command{
		Use:   "derive-ta [creator] [salt-hex]",
		Short: "Derive the Token Address and denom for a creator and a 32-byte salt (offline)",
		Args:  cobra.ExactArgs(2),
		RunE: func(cmd *cobra.Command, args []string) error {
			creator, err := sdk.AccAddressFromBech32(args[0])
			if err != nil {
				return fmt.Errorf("creator: %w", err)
			}
			bz, err := hex.DecodeString(args[1])
			if err != nil {
				return fmt.Errorf("salt: %w", err)
			}
			salt, err := types.SaltFromBytes(bz)
			if err != nil {
				return err
			}
			ta := types.DeriveTA(creator, salt)
			_, err = fmt.Fprintf(cmd.OutOrStdout(), "ta: %s\ndenom: %s\nta_hex: %X\n",
				types.TAString(ta), types.DenomFromTA(ta), ta)
			return err
		},
	}
}
