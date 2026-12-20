// Package cli holds the hand-written x/token commands. AutoCLI generates the others.
package cli

import (
	"crypto/rand"
	"encoding/hex"
	"fmt"
	"strconv"

	sdkmath "cosmossdk.io/math"
	"github.com/cosmos/cosmos-sdk/client"
	"github.com/cosmos/cosmos-sdk/client/flags"
	"github.com/cosmos/cosmos-sdk/client/tx"
	"github.com/spf13/cobra"
	"github.com/spf13/pflag"

	"github.com/slipperyjar/degen-chain/chain/x/token/types"
)

// Flag names of the hand-written commands.
const (
	FlagSalt        = "salt"
	FlagRecipient   = "recipient"
	FlagMintable    = "mintable"
	FlagDescription = "description"
	FlagImageURI    = "image-uri"
	FlagImageSHA256 = "image-sha256"
	FlagX           = "x"
	FlagTelegram    = "telegram"
	FlagWebsite     = "website"
)

// GetTxCmd returns the x/token tx root with the hand-written commands.
func GetTxCmd() *cobra.Command {
	cmd := &cobra.Command{
		Use:                        types.ModuleName,
		Short:                      "x/token transactions",
		DisableFlagParsing:         true,
		SuggestionsMinimumDistance: 2,
		RunE:                       client.ValidateCmd,
	}
	cmd.AddCommand(CmdCreateToken(), CmdUpdateMetadata())
	return cmd
}

// CmdCreateToken is `degend tx token create [symbol] [name] [decimals] [initial-supply]`.
func CmdCreateToken() *cobra.Command {
	cmd := &cobra.Command{
		Use:   "create [symbol] [name] [decimals] [initial-supply]",
		Short: "Create a standard token (pays the creation fee to the treasury)",
		Long: `Create a standard token. Its Token Address is derived from the signer and a 32-byte salt
(random unless --salt is given) and printed to stderr before broadcasting.
initial-supply is in base units: 1000000 with decimals 6 is one whole token.`,
		Args: cobra.ExactArgs(4),
		RunE: func(cmd *cobra.Command, args []string) error {
			clientCtx, err := client.GetClientTxContext(cmd)
			if err != nil {
				return err
			}
			decimals, err := strconv.ParseUint(args[2], 10, 32)
			if err != nil {
				return fmt.Errorf("decimals: %w", err)
			}
			supply, ok := sdkmath.NewIntFromString(args[3])
			if !ok {
				return fmt.Errorf("initial-supply %q is not an integer", args[3])
			}
			salt, err := saltFlag(cmd.Flags())
			if err != nil {
				return err
			}
			recipient, _ := cmd.Flags().GetString(FlagRecipient)
			mintable, _ := cmd.Flags().GetBool(FlagMintable)
			md, err := MetadataFromFlags(cmd.Flags())
			if err != nil {
				return err
			}

			creator := clientCtx.GetFromAddress()
			ta := types.DeriveTA(creator, salt)
			_, _ = fmt.Fprintf(cmd.ErrOrStderr(), "token address: %s\ndenom: %s\n", types.TAString(ta), types.DenomFromTA(ta))

			msg := &types.MsgCreateToken{
				Creator:       creator.String(),
				Salt:          salt[:],
				Symbol:        args[0],
				Name:          args[1],
				Decimals:      uint32(decimals),
				InitialSupply: supply,
				Recipient:     recipient,
				Metadata:      md,
				Mintable:      mintable,
			}
			return tx.GenerateOrBroadcastTxCLI(clientCtx, cmd.Flags(), msg)
		},
	}
	cmd.Flags().String(FlagSalt, "", "32-byte salt as 64 hex characters (random if empty)")
	cmd.Flags().String(FlagRecipient, "", "recipient of the initial supply (default: the signer)")
	cmd.Flags().Bool(FlagMintable, false, "make the signer the mint admin (otherwise the supply is fixed)")
	AddMetadataFlags(cmd.Flags())
	flags.AddTxFlagsToCmd(cmd)
	return cmd
}

// CmdUpdateMetadata is `degend tx token update-metadata [ta]`.
func CmdUpdateMetadata() *cobra.Command {
	cmd := &cobra.Command{
		Use:   "update-metadata [ta]",
		Short: "Replace the whole metadata of a token (metadata admin only); omitted fields become empty",
		Args:  cobra.ExactArgs(1),
		RunE: func(cmd *cobra.Command, args []string) error {
			clientCtx, err := client.GetClientTxContext(cmd)
			if err != nil {
				return err
			}
			if _, err := types.ParseTA(args[0]); err != nil {
				return err
			}
			md, err := MetadataFromFlags(cmd.Flags())
			if err != nil {
				return err
			}
			msg := &types.MsgUpdateMetadata{
				Authority: clientCtx.GetFromAddress().String(),
				Ta:        args[0],
				Metadata:  md,
			}
			return tx.GenerateOrBroadcastTxCLI(clientCtx, cmd.Flags(), msg)
		},
	}
	AddMetadataFlags(cmd.Flags())
	flags.AddTxFlagsToCmd(cmd)
	return cmd
}

// AddMetadataFlags adds the token metadata flags (shared with x/launchpad create).
func AddMetadataFlags(fs *pflag.FlagSet) {
	fs.String(FlagDescription, "", "description (max length is a module param, 280 by default)")
	fs.String(FlagImageURI, "", "image URI (https:// or ipfs://)")
	fs.String(FlagImageSHA256, "", "SHA-256 of the image file, 64 lowercase hex characters")
	fs.String(FlagX, "", "X profile URL (https://x.com/…)")
	fs.String(FlagTelegram, "", "Telegram URL (https://t.me/…)")
	fs.String(FlagWebsite, "", "website URL (https://…)")
}

// MetadataFromFlags reads the flags of AddMetadataFlags.
func MetadataFromFlags(fs *pflag.FlagSet) (types.Metadata, error) {
	var md types.Metadata
	for name, dst := range map[string]*string{
		FlagDescription: &md.Description,
		FlagImageURI:    &md.ImageUri,
		FlagImageSHA256: &md.ImageSha256,
		FlagX:           &md.X,
		FlagTelegram:    &md.Telegram,
		FlagWebsite:     &md.Website,
	} {
		v, err := fs.GetString(name)
		if err != nil {
			return md, err
		}
		*dst = v
	}
	return md, nil
}

func saltFlag(fs *pflag.FlagSet) ([types.SaltLength]byte, error) {
	var salt [types.SaltLength]byte
	s, err := fs.GetString(FlagSalt)
	if err != nil {
		return salt, err
	}
	if s == "" {
		_, err := rand.Read(salt[:])
		return salt, err
	}
	bz, err := hex.DecodeString(s)
	if err != nil {
		return salt, fmt.Errorf("--%s: %w", FlagSalt, err)
	}
	return types.SaltFromBytes(bz)
}
