package cmd

import (
	"time"

	pruningtypes "cosmossdk.io/store/pruning/types"
	cmtcfg "github.com/cometbft/cometbft/config"
	serverconfig "github.com/cosmos/cosmos-sdk/server/config"

	"github.com/slipperyjar/degen-chain/chain/app"
	"github.com/slipperyjar/degen-chain/chain/app/params"
)

// CometBFT and app.toml defaults of degend (P01 §2). `degend init` writes them into the node
// home; chain/config-templates holds the rendered reference (`degend config-templates`).
const (
	TimeoutCommit        = 800 * time.Millisecond // TUNE: ≈1 s blocks
	TimeoutPropose       = time.Second
	MempoolSize          = 10_000
	MempoolMaxTxsBytes   = 256 * 1024 * 1024 // 256 MB
	TxIndexer            = "kv"              // tx lookup by hash
	PrometheusListenAddr = ":26660"
	PruningKeepRecent    = "100000"
	PruningInterval      = "10"
	SnapshotInterval     = 1000 // state sync (P04)
	SnapshotKeepRecent   = 2
)

// corsAppConfigTemplate is the [cors] section appended to the SDK app.toml template.
var corsAppConfigTemplate = `
###############################################################################
###                             CORS (REST API)                             ###
###############################################################################

[` + app.CORSConfigSection + `]

# Browser origins allowed to call the REST API (CORS allowlist). Ignored when
# api.enabled-unsafe-cors = true. Defaults to the app URLs generated from chain.json.
allowed-origins = [{{ range .CORS.AllowedOrigins }}{{ printf "%q, " . }}{{end}}]
`

// initCometBFTConfig returns the CometBFT defaults of degend.
func initCometBFTConfig() *cmtcfg.Config {
	cfg := cmtcfg.DefaultConfig()

	cfg.Consensus.TimeoutCommit = TimeoutCommit
	cfg.Consensus.TimeoutPropose = TimeoutPropose
	cfg.Consensus.CreateEmptyBlocks = true
	cfg.Consensus.CreateEmptyBlocksInterval = 0

	cfg.Mempool.Size = MempoolSize
	cfg.Mempool.MaxTxsBytes = MempoolMaxTxsBytes

	cfg.TxIndex.Indexer = TxIndexer

	cfg.Instrumentation.Prometheus = true
	cfg.Instrumentation.PrometheusListenAddr = PrometheusListenAddr

	// Apps call RPC from the browser (broadcast, websocket): same allowlist as REST.
	cfg.RPC.CORSAllowedOrigins = append([]string(nil), params.AppOrigins...)
	return cfg
}

// AppConfig is app.toml: the SDK server config plus the [cors] section.
type AppConfig struct {
	serverconfig.Config `mapstructure:",squash"`

	CORS app.CORSConfig `mapstructure:"cors"`
}

// defaultAppConfig returns the app.toml defaults of a regular (pruned) node.
func defaultAppConfig() AppConfig {
	srv := serverconfig.DefaultConfig()
	srv.MinGasPrices = params.MinGasPrices

	srv.Pruning = pruningtypes.PruningOptionCustom
	srv.PruningKeepRecent = PruningKeepRecent
	srv.PruningInterval = PruningInterval

	srv.StateSync.SnapshotInterval = SnapshotInterval
	srv.StateSync.SnapshotKeepRecent = SnapshotKeepRecent

	srv.API.Enable = true
	srv.API.EnableUnsafeCORS = false
	srv.GRPC.Enable = true
	srv.GRPCWeb.Enable = true

	return AppConfig{Config: *srv, CORS: app.DefaultCORSConfig()}
}

// archiveAppConfig returns app.toml for an archive node: no pruning at all.
func archiveAppConfig() AppConfig {
	cfg := defaultAppConfig()
	cfg.Pruning = pruningtypes.PruningOptionNothing
	cfg.PruningKeepRecent = "0"
	cfg.PruningInterval = "0"
	return cfg
}

// appConfigTemplate is the SDK template plus the [cors] section.
func appConfigTemplate() string {
	return serverconfig.DefaultConfigTemplate + corsAppConfigTemplate
}

// initAppConfig returns the app.toml template and defaults used by every command.
func initAppConfig() (string, interface{}) {
	return appConfigTemplate(), defaultAppConfig()
}
