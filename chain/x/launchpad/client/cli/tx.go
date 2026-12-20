// Package cli holds the hand-written x/launchpad commands. AutoCLI generates the others.
package cli

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"fmt"

	sdkmath "cosmossdk.io/math"
	"github.com/cosmos/cosmos-sdk/client"
	"github.com/cosmos/cosmos-sdk/client/flags"
	"github.com/cosmos/cosmos-sdk/client/tx"
	"github.com/spf13/cobra"

	"github.com/slipperyjar/degen-chain/chain/x/launchpad/types"
	tokencli "github.com/slipperyjar/degen-chain/chain/x/token/client/cli"
	tokentypes "github.com/slipperyjar/degen-chain/chain/x/token/types"
)

// Flag names of the hand-written commands.
const (
	FlagSalt         = "salt"
	FlagDevBuy       = "dev-buy"
	FlagMinTokensOut = "min-tokens-out"
	FlagSuffix       = "suffix"
)

// maxGrindTries bounds the salt search: 4 suffix characters need ≈ 1M tries on average.
const maxGrindTries = 64 << 20

// GetTxCmd returns the x/launchpad tx root with the hand-written commands.
func GetTxCmd() *cobra.Command {
	cmd := &cobra.Command{
		Use:                        types.ModuleName,
		Short:                      "x/launchpad transactions",
		DisableFlagParsing:         true,
		SuggestionsMinimumDistance: 2,
		RunE:                       client.ValidateCmd,
	}
	cmd.AddCommand(CmdCreate())
	return cmd
}

// CmdCreate is `degend tx launchpad create [symbol] [name]`.
func CmdCreate() *cobra.Command {
	cmd := &cobra.Command{
		Use:   "create [symbol] [name]",
		Short: "Launch a coin on a bonding curve (pays the create fee to the treasury)",
		Long: `Launch a coin: fixed supply, 6 decimals, immutable metadata, all of it on the curve and in the
graduation reserve. The Token Address is derived from the signer and a 32-byte salt. Without --salt
the command searches a salt whose TA ends with the required suffix (read from the chain unless
--suffix is given) and prints the TA to stderr before broadcasting.
--dev-buy spends that many base units of the native coin (fee included) on the new curve in the
same tx; it may take at most max_dev_buy_bps of the curve.`,
		Args: cobra.ExactArgs(2),
		RunE: func(cmd *cobra.Command, args []string) error {
			clientCtx, err := client.GetClientTxContext(cmd)
			if err != nil {
				return err
			}
			md, err := tokencli.MetadataFromFlags(cmd.Flags())
			if err != nil {
				return err
			}
			devBuy, err := intFlag(cmd, FlagDevBuy)
			if err != nil {
				return err
			}
			minOut, err := intFlag(cmd, FlagMinTokensOut)
			if err != nil {
				return err
			}
			creator := clientCtx.GetFromAddress()
			salt, err := saltForCreate(cmd, clientCtx, creator)
			if err != nil {
				return err
			}
			ta := tokentypes.DeriveTA(creator, salt)
			_, _ = fmt.Fprintf(cmd.ErrOrStderr(), "token address: %s\ndenom: %s\n", tokentypes.TAString(ta), tokentypes.DenomFromTA(ta))

			msg := &types.MsgCreate{
				Creator:      creator.String(),
				Salt:         salt[:],
				Symbol:       args[0],
				Name:         args[1],
				Metadata:     md,
				DevBuyQuote:  devBuy,
				MinTokensOut: minOut,
			}
			return tx.GenerateOrBroadcastTxCLI(clientCtx, cmd.Flags(), msg)
		},
	}
	cmd.Flags().String(FlagSalt, "", "32-byte salt as 64 hex characters (default: search one that matches the suffix)")
	cmd.Flags().String(FlagSuffix, "", "TA suffix to search for (default: required_ta_suffix from the chain)")
	cmd.Flags().String(FlagDevBuy, "0", "dev buy in base units of the native coin, fee included")
	cmd.Flags().String(FlagMinTokensOut, "0", "least tokens (base units) the dev buy must get")
	tokencli.AddMetadataFlags(cmd.Flags())
	flags.AddTxFlagsToCmd(cmd)
	return cmd
}

func intFlag(cmd *cobra.Command, name string) (sdkmath.Int, error) {
	s, err := cmd.Flags().GetString(name)
	if err != nil {
		return sdkmath.Int{}, err
	}
	v, ok := sdkmath.NewIntFromString(s)
	if !ok || v.IsNegative() {
		return sdkmath.Int{}, fmt.Errorf("--%s %q is not a non-negative integer", name, s)
	}
	return v, nil
}

func saltForCreate(cmd *cobra.Command, clientCtx client.Context, creator []byte) ([tokentypes.SaltLength]byte, error) {
	var salt [tokentypes.SaltLength]byte
	s, err := cmd.Flags().GetString(FlagSalt)
	if err != nil {
		return salt, err
	}
	if s != "" {
		bz, err := hex.DecodeString(s)
		if err != nil {
			return salt, fmt.Errorf("--%s: %w", FlagSalt, err)
		}
		return tokentypes.SaltFromBytes(bz)
	}
	suffix, err := cmd.Flags().GetString(FlagSuffix)
	if err != nil {
		return salt, err
	}
	if !cmd.Flags().Changed(FlagSuffix) {
		res, err := types.NewQueryClient(clientCtx).Params(context.Background(), &types.QueryParamsRequest{})
		if err != nil {
			return salt, fmt.Errorf("read required_ta_suffix (or pass --%s / --%s): %w", FlagSuffix, FlagSalt, err)
		}
		suffix = res.Params.RequiredTaSuffix
	}
	salt, _, err = types.GrindSalt(creator, suffix, rand.Reader, maxGrindTries)
	return salt, err
}
