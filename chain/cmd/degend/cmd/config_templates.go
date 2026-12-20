package cmd

import (
	"fmt"
	"os"
	"path/filepath"

	cmtcfg "github.com/cometbft/cometbft/config"
	serverconfig "github.com/cosmos/cosmos-sdk/server/config"
	"github.com/spf13/cobra"
)

// Files written by `degend config-templates` (chain/config-templates).
const (
	TemplateConfigTOML     = "config.toml"
	TemplateAppTOML        = "app.toml"
	TemplateAppArchiveTOML = "app-archive.toml"
	templateMoniker        = "degen-node"
)

// WriteConfigTemplates renders the default config.toml, app.toml (pruned node) and
// app-archive.toml (archive node) into dir. They are the reference for operators and the
// Ansible roles of P04; a test keeps the committed copies in sync with the Go defaults.
func WriteConfigTemplates(dir string) error {
	if err := os.MkdirAll(dir, 0o750); err != nil {
		return err
	}
	cmt := initCometBFTConfig()
	cmt.Moniker = templateMoniker // the default is the hostname: keep the output deterministic
	cmtcfg.WriteConfigFile(filepath.Join(dir, TemplateConfigTOML), cmt)

	serverconfig.SetConfigTemplate(appConfigTemplate())
	serverconfig.WriteConfigFile(filepath.Join(dir, TemplateAppTOML), defaultAppConfig())
	serverconfig.WriteConfigFile(filepath.Join(dir, TemplateAppArchiveTOML), archiveAppConfig())
	return nil
}

// NewConfigTemplatesCmd writes the reference node configs.
func NewConfigTemplatesCmd() *cobra.Command {
	return &cobra.Command{
		Use:   "config-templates [dir]",
		Short: "Write the reference config.toml, app.toml and app-archive.toml into dir",
		Args:  cobra.ExactArgs(1),
		// Offline: no node home is read or created.
		PersistentPreRunE: func(*cobra.Command, []string) error { return nil },
		RunE: func(cmd *cobra.Command, args []string) error {
			if err := WriteConfigTemplates(args[0]); err != nil {
				return err
			}
			_, err := fmt.Fprintf(cmd.OutOrStdout(), "wrote %s, %s, %s to %s\n",
				TemplateConfigTOML, TemplateAppTOML, TemplateAppArchiveTOML, args[0])
			return err
		},
	}
}
