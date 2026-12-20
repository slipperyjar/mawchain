// Command degend is the Degen Chain node and CLI.
package main

import (
	"fmt"
	"os"

	clienthelpers "cosmossdk.io/client/v2/helpers"
	svrcmd "github.com/cosmos/cosmos-sdk/server/cmd"
	"github.com/cosmos/cosmos-sdk/version"

	"github.com/slipperyjar/degen-chain/chain/app"
	"github.com/slipperyjar/degen-chain/chain/app/params"
	"github.com/slipperyjar/degen-chain/chain/cmd/degend/cmd"
)

// The build injects version.Version and version.Commit (Makefile ldflags); the names come
// from chain.json so that `degend version --long` never carries a hardcoded codename.
func init() {
	if version.Name == "" {
		version.Name = params.CodeName
	}
	if version.AppName == "" || version.AppName == "<appd>" { // SDK placeholder
		version.AppName = params.CodeName + "d"
	}
}

func main() {
	rootCmd := cmd.NewRootCmd()
	if err := svrcmd.Execute(rootCmd, clienthelpers.EnvPrefix, app.DefaultNodeHome); err != nil {
		_, _ = fmt.Fprintln(rootCmd.OutOrStderr(), err)
		os.Exit(1)
	}
}
