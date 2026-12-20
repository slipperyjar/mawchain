// Package cli holds the hand-written x/names commands. AutoCLI generates the others.
package cli

import (
	"github.com/cosmos/cosmos-sdk/client"
	"github.com/cosmos/cosmos-sdk/client/flags"
	"github.com/cosmos/cosmos-sdk/client/tx"
	"github.com/spf13/cobra"

	"github.com/slipperyjar/degen-chain/chain/x/names/types"
)

// Flag names of set-records.
const (
	FlagAvatar   = "avatar"
	FlagX        = "x"
	FlagTelegram = "telegram"
	FlagWebsite  = "website"
	FlagText     = "text"
)

// GetTxCmd returns the x/names tx root with the hand-written commands.
func GetTxCmd() *cobra.Command {
	cmd := &cobra.Command{
		Use:                        types.ModuleName,
		Short:                      "x/names transactions",
		DisableFlagParsing:         true,
		SuggestionsMinimumDistance: 2,
		RunE:                       client.ValidateCmd,
	}
	cmd.AddCommand(CmdSetRecords())
	return cmd
}

// CmdSetRecords is `degend tx names set-records [name]`.
func CmdSetRecords() *cobra.Command {
	cmd := &cobra.Command{
		Use:   "set-records [name]",
		Short: "Replace all records of a name you own; omitted fields become empty",
		Args:  cobra.ExactArgs(1),
		RunE: func(cmd *cobra.Command, args []string) error {
			clientCtx, err := client.GetClientTxContext(cmd)
			if err != nil {
				return err
			}
			var r types.Records
			for name, dst := range map[string]*string{
				FlagAvatar: &r.Avatar, FlagX: &r.X, FlagTelegram: &r.Telegram, FlagWebsite: &r.Website, FlagText: &r.Text,
			} {
				if *dst, err = cmd.Flags().GetString(name); err != nil {
					return err
				}
			}
			msg := &types.MsgSetRecords{Owner: clientCtx.GetFromAddress().String(), Name: args[0], Records: r}
			return tx.GenerateOrBroadcastTxCLI(clientCtx, cmd.Flags(), msg)
		},
	}
	cmd.Flags().String(FlagAvatar, "", "avatar NFT as nft:{collection}/{id}")
	cmd.Flags().String(FlagX, "", "X profile URL (https://x.com/…)")
	cmd.Flags().String(FlagTelegram, "", "Telegram URL (https://t.me/…)")
	cmd.Flags().String(FlagWebsite, "", "website URL (https://…)")
	cmd.Flags().String(FlagText, "", "bio, up to 256 characters")
	flags.AddTxFlagsToCmd(cmd)
	return cmd
}
