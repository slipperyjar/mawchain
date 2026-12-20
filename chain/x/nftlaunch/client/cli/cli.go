// Package cli holds the hand-written x/nftlaunch commands (JSON collection specs, allowlist
// proofs, offline helpers). AutoCLI generates the others.
package cli

import (
	"bufio"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"os"
	"strconv"
	"strings"
	"time"

	sdkmath "cosmossdk.io/math"
	"github.com/cosmos/cosmos-sdk/client"
	"github.com/cosmos/cosmos-sdk/client/flags"
	"github.com/cosmos/cosmos-sdk/client/tx"
	sdk "github.com/cosmos/cosmos-sdk/types"
	"github.com/spf13/cobra"

	"github.com/slipperyjar/degen-chain/chain/x/nftlaunch/types"
)

// Flag names of the hand-written commands.
const (
	FlagSalt      = "salt"
	FlagProof     = "proof"
	FlagAllowlist = "allowlist"
)

// PhaseSpec is the JSON form of a phase in collection and phase files: RFC 3339 times, the price
// as an integer string in base units and the merkle root as 64 hex characters (or empty).
type PhaseSpec struct {
	Name           string `json:"name"`
	StartTime      string `json:"start_time"`
	EndTime        string `json:"end_time,omitempty"`
	Price          string `json:"price"`
	PerWalletLimit uint32 `json:"per_wallet_limit"`
	MerkleRoot     string `json:"merkle_root,omitempty"`
}

// CollectionSpec is the JSON file of `create-collection`.
type CollectionSpec struct {
	Symbol           string      `json:"symbol"`
	Name             string      `json:"name"`
	Description      string      `json:"description"`
	ImageURI         string      `json:"image_uri"`
	BaseURI          string      `json:"base_uri"`
	PlaceholderURI   string      `json:"placeholder_uri"`
	MaxSupply        uint32      `json:"max_supply"`
	RoyaltyBps       uint32      `json:"royalty_bps"`
	RoyaltyRecipient string      `json:"royalty_recipient"`
	Transferable     bool        `json:"transferable"`
	AdminMint        bool        `json:"admin_mint"`
	Phases           []PhaseSpec `json:"phases"`
}

// ToPhase converts a phase spec to the proto type.
func (s PhaseSpec) ToPhase() (types.Phase, error) {
	var p types.Phase
	p.Name = s.Name
	start, err := time.Parse(time.RFC3339, s.StartTime)
	if err != nil {
		return p, fmt.Errorf("phase %q: start_time: %w", s.Name, err)
	}
	p.StartTime = start.UTC()
	if s.EndTime != "" {
		end, err := time.Parse(time.RFC3339, s.EndTime)
		if err != nil {
			return p, fmt.Errorf("phase %q: end_time: %w", s.Name, err)
		}
		end = end.UTC()
		p.EndTime = &end
	}
	price, ok := sdkmath.NewIntFromString(s.Price)
	if !ok {
		return p, fmt.Errorf("phase %q: price %q is not an integer", s.Name, s.Price)
	}
	p.Price = price
	p.PerWalletLimit = s.PerWalletLimit
	if s.MerkleRoot != "" {
		if p.MerkleRoot, err = hex.DecodeString(s.MerkleRoot); err != nil {
			return p, fmt.Errorf("phase %q: merkle_root: %w", s.Name, err)
		}
	}
	return p, nil
}

func phasesFromSpecs(specs []PhaseSpec) ([]types.Phase, error) {
	out := make([]types.Phase, len(specs))
	for i, s := range specs {
		p, err := s.ToPhase()
		if err != nil {
			return nil, err
		}
		out[i] = p
	}
	return out, nil
}

func readJSON(path string, dst any) error {
	bz, err := os.ReadFile(path)
	if err != nil {
		return err
	}
	dec := json.NewDecoder(strings.NewReader(string(bz)))
	dec.DisallowUnknownFields()
	if err := dec.Decode(dst); err != nil {
		return fmt.Errorf("%s: %w", path, err)
	}
	return nil
}

// ReadAddresses reads one bech32 address per line (blank lines and lines starting with # are
// skipped) and checks each of them.
func ReadAddresses(path string) ([]string, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	var out []string
	sc := bufio.NewScanner(f)
	for line := 1; sc.Scan(); line++ {
		s := strings.TrimSpace(sc.Text())
		if s == "" || strings.HasPrefix(s, "#") {
			continue
		}
		if _, err := sdk.AccAddressFromBech32(s); err != nil {
			return nil, fmt.Errorf("%s:%d: %w", path, line, err)
		}
		out = append(out, s)
	}
	if err := sc.Err(); err != nil {
		return nil, err
	}
	if len(out) == 0 {
		return nil, fmt.Errorf("%s: no addresses", path)
	}
	return out, nil
}

// GetTxCmd returns the x/nftlaunch tx root with the hand-written commands.
func GetTxCmd() *cobra.Command {
	cmd := &cobra.Command{
		Use:                        types.ModuleName,
		Short:                      "x/nftlaunch transactions",
		DisableFlagParsing:         true,
		SuggestionsMinimumDistance: 2,
		RunE:                       client.ValidateCmd,
	}
	cmd.AddCommand(CmdCreateCollection(), CmdUpdatePhases(), CmdMint())
	return cmd
}

// CmdCreateCollection is `degend tx nftlaunch create-collection [collection.json]`.
func CmdCreateCollection() *cobra.Command {
	cmd := &cobra.Command{
		Use:   "create-collection [collection.json]",
		Short: "Create an NFT collection from a JSON spec",
		Long: `Create an NFT collection. The Collection Address is derived from the signer and a 32-byte salt
(random unless --salt is given) and printed to stderr before broadcasting.

collection.json:
  {"symbol": "DGN", "name": "Degen Pioneers", "description": "…", "image_uri": "https://…",
   "base_uri": "", "placeholder_uri": "ipfs://…/hidden.json", "max_supply": 1000,
   "royalty_bps": 500, "royalty_recipient": "", "transferable": true, "admin_mint": false,
   "phases": [{"name": "Allowlist", "start_time": "2026-12-08T15:00:00Z",
               "end_time": "2026-12-08T16:00:00Z", "price": "5000000", "per_wallet_limit": 2,
               "merkle_root": "<64 hex, see 'q nftlaunch merkle-root'>"},
              {"name": "Public", "start_time": "2026-12-08T16:00:00Z", "price": "10000000"}]}`,
		Args: cobra.ExactArgs(1),
		RunE: func(cmd *cobra.Command, args []string) error {
			clientCtx, err := client.GetClientTxContext(cmd)
			if err != nil {
				return err
			}
			var spec CollectionSpec
			if err := readJSON(args[0], &spec); err != nil {
				return err
			}
			phases, err := phasesFromSpecs(spec.Phases)
			if err != nil {
				return err
			}
			salt, err := saltFlag(cmd)
			if err != nil {
				return err
			}
			creator := clientCtx.GetFromAddress()
			addr := types.CollectionAddressString(types.DeriveCollectionAddress(creator, salt))
			_, _ = fmt.Fprintf(cmd.ErrOrStderr(), "collection address: %s\n", addr)
			msg := &types.MsgCreateCollection{
				Creator:          creator.String(),
				Salt:             salt[:],
				Symbol:           spec.Symbol,
				Name:             spec.Name,
				Description:      spec.Description,
				ImageUri:         spec.ImageURI,
				BaseUri:          spec.BaseURI,
				PlaceholderUri:   spec.PlaceholderURI,
				MaxSupply:        spec.MaxSupply,
				RoyaltyBps:       spec.RoyaltyBps,
				RoyaltyRecipient: spec.RoyaltyRecipient,
				Transferable:     spec.Transferable,
				AdminMint:        spec.AdminMint,
				Phases:           phases,
			}
			return tx.GenerateOrBroadcastTxCLI(clientCtx, cmd.Flags(), msg)
		},
	}
	cmd.Flags().String(FlagSalt, "", "32-byte salt as 64 hex characters (random if empty)")
	flags.AddTxFlagsToCmd(cmd)
	return cmd
}

// CmdUpdatePhases is `degend tx nftlaunch update-phases [collection] [phases.json]`.
func CmdUpdatePhases() *cobra.Command {
	cmd := &cobra.Command{
		Use:   "update-phases [collection] [phases.json]",
		Short: "Replace the mint phases (creator only, before the first phase starts)",
		Long:  "phases.json is a JSON array of phases in the format of create-collection.",
		Args:  cobra.ExactArgs(2),
		RunE: func(cmd *cobra.Command, args []string) error {
			clientCtx, err := client.GetClientTxContext(cmd)
			if err != nil {
				return err
			}
			var specs []PhaseSpec
			if err := readJSON(args[1], &specs); err != nil {
				return err
			}
			phases, err := phasesFromSpecs(specs)
			if err != nil {
				return err
			}
			msg := &types.MsgUpdatePhases{Creator: clientCtx.GetFromAddress().String(), Collection: args[0], Phases: phases}
			return tx.GenerateOrBroadcastTxCLI(clientCtx, cmd.Flags(), msg)
		},
	}
	flags.AddTxFlagsToCmd(cmd)
	return cmd
}

// CmdMint is `degend tx nftlaunch mint [collection] [phase-index] [quantity]`.
func CmdMint() *cobra.Command {
	cmd := &cobra.Command{
		Use:   "mint [collection] [phase-index] [quantity]",
		Short: "Mint 1..10 NFTs in the active phase, paying its price",
		Long: `Mint NFTs. For an allowlist phase pass the merkle proof of the signer with --proof
(comma-separated hex hashes) or let the CLI build it from the allowlist file with --allowlist.`,
		Args: cobra.ExactArgs(3),
		RunE: func(cmd *cobra.Command, args []string) error {
			clientCtx, err := client.GetClientTxContext(cmd)
			if err != nil {
				return err
			}
			phase, err := strconv.ParseUint(args[1], 10, 32)
			if err != nil {
				return fmt.Errorf("phase-index: %w", err)
			}
			qty, err := strconv.ParseUint(args[2], 10, 32)
			if err != nil {
				return fmt.Errorf("quantity: %w", err)
			}
			minter := clientCtx.GetFromAddress().String()
			proof, err := proofFromFlags(cmd, minter)
			if err != nil {
				return err
			}
			msg := &types.MsgMint{
				Minter:      minter,
				Collection:  args[0],
				PhaseIndex:  uint32(phase),
				Quantity:    uint32(qty),
				MerkleProof: proof,
			}
			return tx.GenerateOrBroadcastTxCLI(clientCtx, cmd.Flags(), msg)
		},
	}
	cmd.Flags().String(FlagProof, "", "merkle proof: comma-separated 64-hex hashes")
	cmd.Flags().String(FlagAllowlist, "", "allowlist file (one address per line) to build the proof from")
	flags.AddTxFlagsToCmd(cmd)
	return cmd
}

func proofFromFlags(cmd *cobra.Command, minter string) ([][]byte, error) {
	proofHex, _ := cmd.Flags().GetString(FlagProof)
	allowlist, _ := cmd.Flags().GetString(FlagAllowlist)
	switch {
	case proofHex != "" && allowlist != "":
		return nil, fmt.Errorf("use either --%s or --%s", FlagProof, FlagAllowlist)
	case proofHex != "":
		var out [][]byte
		for _, h := range strings.Split(proofHex, ",") {
			bz, err := hex.DecodeString(strings.TrimSpace(h))
			if err != nil {
				return nil, fmt.Errorf("--%s: %w", FlagProof, err)
			}
			out = append(out, bz)
		}
		return out, nil
	case allowlist != "":
		addrs, err := ReadAddresses(allowlist)
		if err != nil {
			return nil, err
		}
		tree, err := types.NewAllowlistTree(addrs)
		if err != nil {
			return nil, err
		}
		proof, ok := tree.Proof(types.AllowlistLeaf(minter))
		if !ok {
			return nil, fmt.Errorf("%s is not in %s", minter, allowlist)
		}
		out := make([][]byte, len(proof))
		for i := range proof {
			out[i] = proof[i][:]
		}
		return out, nil
	}
	return nil, nil
}

func saltFlag(cmd *cobra.Command) ([types.SaltLength]byte, error) {
	var salt [types.SaltLength]byte
	s, err := cmd.Flags().GetString(FlagSalt)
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

// GetQueryCmd returns the x/nftlaunch query root with the offline helpers.
func GetQueryCmd() *cobra.Command {
	cmd := &cobra.Command{
		Use:                        types.ModuleName,
		Short:                      "x/nftlaunch queries",
		DisableFlagParsing:         true,
		SuggestionsMinimumDistance: 2,
		RunE:                       client.ValidateCmd,
	}
	cmd.AddCommand(CmdDeriveAddress(), CmdMerkleRoot(), CmdMerkleProof())
	return cmd
}

// CmdDeriveAddress is `degend q nftlaunch derive-address [creator] [salt-hex]` (offline, 01 §2.4).
func CmdDeriveAddress() *cobra.Command {
	return &cobra.Command{
		Use:   "derive-address [creator] [salt-hex]",
		Short: "Derive the Collection Address for a creator and a 32-byte salt (offline)",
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
			addr := types.DeriveCollectionAddress(creator, salt)
			_, err = fmt.Fprintf(cmd.OutOrStdout(), "collection: %s\ncollection_hex: %X\n", types.CollectionAddressString(addr), addr)
			return err
		},
	}
}

// CmdMerkleRoot is `degend q nftlaunch merkle-root [addresses-file]` (offline).
func CmdMerkleRoot() *cobra.Command {
	return &cobra.Command{
		Use:   "merkle-root [addresses-file]",
		Short: "Compute the allowlist merkle root of an address list (offline, one address per line)",
		Args:  cobra.ExactArgs(1),
		RunE: func(cmd *cobra.Command, args []string) error {
			addrs, err := ReadAddresses(args[0])
			if err != nil {
				return err
			}
			tree, err := types.NewAllowlistTree(addrs)
			if err != nil {
				return err
			}
			root := tree.Root()
			_, err = fmt.Fprintln(cmd.OutOrStdout(), hex.EncodeToString(root[:]))
			return err
		},
	}
}

// CmdMerkleProof is `degend q nftlaunch merkle-proof [addresses-file] [address]` (offline).
func CmdMerkleProof() *cobra.Command {
	return &cobra.Command{
		Use:   "merkle-proof [addresses-file] [address]",
		Short: "Print the allowlist proof of an address as comma-separated hex (offline)",
		Args:  cobra.ExactArgs(2),
		RunE: func(cmd *cobra.Command, args []string) error {
			addrs, err := ReadAddresses(args[0])
			if err != nil {
				return err
			}
			tree, err := types.NewAllowlistTree(addrs)
			if err != nil {
				return err
			}
			proof, ok := tree.Proof(types.AllowlistLeaf(args[1]))
			if !ok {
				return fmt.Errorf("%s is not in %s", args[1], args[0])
			}
			parts := make([]string, len(proof))
			for i := range proof {
				parts[i] = hex.EncodeToString(proof[i][:])
			}
			_, err = fmt.Fprintln(cmd.OutOrStdout(), strings.Join(parts, ","))
			return err
		},
	}
}
