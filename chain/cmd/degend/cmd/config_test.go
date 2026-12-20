package cmd

import (
	"bufio"
	"bytes"
	"encoding/json"
	"flag"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	pruningtypes "cosmossdk.io/store/pruning/types"
	"github.com/stretchr/testify/require"

	"github.com/slipperyjar/degen-chain/chain/app/params"
)

var updateTemplates = flag.Bool("update-templates", false, "rewrite chain/config-templates from the Go defaults")

const templatesDir = "../../../config-templates"

// TestConfigTemplatesUpToDate keeps chain/config-templates in sync with the Go defaults.
// Regenerate with `make -C chain config-templates`.
func TestConfigTemplatesUpToDate(t *testing.T) {
	if *updateTemplates {
		require.NoError(t, WriteConfigTemplates(templatesDir))
	}
	dir := t.TempDir()
	require.NoError(t, WriteConfigTemplates(dir))
	for _, name := range []string{TemplateConfigTOML, TemplateAppTOML, TemplateAppArchiveTOML} {
		want, err := os.ReadFile(filepath.Join(dir, name))
		require.NoError(t, err)
		got, err := os.ReadFile(filepath.Join(templatesDir, name))
		require.NoError(t, err, "run `make -C chain config-templates`")
		require.Equalf(t, string(want), string(got), "%s is stale: run `make -C chain config-templates`", name)
	}
}

func TestCometBFTDefaults(t *testing.T) {
	cfg := initCometBFTConfig()
	require.Equal(t, 800*time.Millisecond, cfg.Consensus.TimeoutCommit)
	require.Equal(t, time.Second, cfg.Consensus.TimeoutPropose)
	require.True(t, cfg.Consensus.CreateEmptyBlocks)
	require.Equal(t, 10_000, cfg.Mempool.Size)
	require.Equal(t, int64(256*1024*1024), cfg.Mempool.MaxTxsBytes)
	require.Equal(t, "kv", cfg.TxIndex.Indexer)
	require.True(t, cfg.Instrumentation.Prometheus)
	require.Equal(t, params.AppOrigins, cfg.RPC.CORSAllowedOrigins)
	require.NoError(t, cfg.ValidateBasic())
}

func TestAppDefaults(t *testing.T) {
	c := defaultAppConfig()
	require.Equal(t, params.MinGasPrices, c.MinGasPrices)
	require.Equal(t, pruningtypes.PruningOptionCustom, c.Pruning)
	require.Equal(t, "100000", c.PruningKeepRecent)
	require.Equal(t, "10", c.PruningInterval)
	require.Equal(t, uint64(1000), c.StateSync.SnapshotInterval)
	require.Equal(t, uint32(2), c.StateSync.SnapshotKeepRecent)
	require.True(t, c.API.Enable)
	require.False(t, c.API.EnableUnsafeCORS, "CORS is the allowlist of [cors], not a wildcard")
	require.True(t, c.GRPC.Enable)
	require.Equal(t, params.AppOrigins, c.CORS.AllowedOrigins)
	require.NoError(t, c.ValidateBasic())

	archive := archiveAppConfig()
	require.Equal(t, pruningtypes.PruningOptionNothing, archive.Pruning)
	require.NoError(t, archive.ValidateBasic())

	tmpl, _ := initAppConfig()
	require.Contains(t, tmpl, "[cors]")
	require.Contains(t, tmpl, "allowed-origins")
}

// TestIdentityMatchesChainEnv checks that `degend identity` agrees with the env file that
// codegen writes for docker compose (both come from chain.json).
func TestIdentityMatchesChainEnv(t *testing.T) {
	vars, err := identityVars("local")
	require.NoError(t, err)

	f, err := os.Open("../../../../infra/localnet/chain.env")
	require.NoError(t, err)
	defer f.Close()
	sc := bufio.NewScanner(f)
	n := 0
	for sc.Scan() {
		line := strings.TrimSpace(sc.Text())
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		k, v, ok := strings.Cut(line, "=")
		require.True(t, ok, line)
		require.Containsf(t, vars, k, "degend identity lacks %s", k)
		require.Equalf(t, v, vars[k], "%s differs between chain.env and degend identity", k)
		n++
	}
	require.NoError(t, sc.Err())
	require.Positive(t, n)

	for network, chainID := range params.ChainIDs {
		v, err := identityVars(network)
		require.NoError(t, err)
		require.Equal(t, chainID, v["DEGEN_CHAIN_ID"])
	}
	_, err = identityVars("mainnet")
	require.Error(t, err)
}

func TestIdentityCmd(t *testing.T) {
	run := func(args ...string) (string, error) {
		c := NewIdentityCmd()
		var out bytes.Buffer
		c.SetOut(&out)
		c.SetErr(&out)
		c.SetArgs(args)
		err := c.Execute()
		return out.String(), err
	}

	env, err := run()
	require.NoError(t, err)
	require.Contains(t, env, "DEGEN_CHAIN_ID="+strconv.Quote(params.ChainIDLocal)+"\n")
	require.Contains(t, env, "DEGEN_BRAND_NAME="+strconv.Quote(params.BrandName)+"\n")

	js, err := run("--network", "testnet", "--format", "json")
	require.NoError(t, err)
	var m map[string]string
	require.NoError(t, json.Unmarshal([]byte(js), &m))
	require.Equal(t, params.ChainIDs["testnet"], m["DEGEN_CHAIN_ID"])

	_, err = run("--format", "yaml")
	require.Error(t, err)
	_, err = run("--network", "nope")
	require.Error(t, err)
}
