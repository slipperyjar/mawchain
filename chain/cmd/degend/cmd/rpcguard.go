package cmd

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"os/signal"
	"syscall"
	"time"

	"github.com/spf13/cobra"

	"github.com/slipperyjar/degen-chain/chain/internal/rpcguard"
)

// NewRPCGuardCmd runs the method-allowlisting proxy in front of the CometBFT RPC of a public node
// (infra/ansible/roles/proxy puts nginx in front of it).
func NewRPCGuardCmd() *cobra.Command {
	cmd := &cobra.Command{
		Use:   "rpc-guard",
		Short: "Serve the node's CometBFT RPC with only the methods public clients need",
		Long: `Proxies the CometBFT RPC (GET /<method>, POST JSON-RPC and batches, /websocket) and lets
through only the methods apps, wallets, indexers and state sync use. Consensus dumps, peer lists,
mempool listings, unsafe routes and the route index are refused without reaching the node.

Listen on localhost and keep nginx in front for TLS, origins and rate limits.`,
		Args: cobra.NoArgs,
		// The guard reads no node home: skip the root's config handling.
		PersistentPreRunE: func(*cobra.Command, []string) error { return nil },
		RunE: func(cmd *cobra.Command, _ []string) error {
			listen, _ := cmd.Flags().GetString("listen")
			upstream, _ := cmd.Flags().GetString("upstream")
			g, err := rpcguard.New(upstream)
			if err != nil {
				return err
			}
			srv := &http.Server{
				Addr:              listen,
				Handler:           g,
				ReadHeaderTimeout: 10 * time.Second,
				IdleTimeout:       120 * time.Second,
				MaxHeaderBytes:    64 << 10,
			}
			ctx, stop := signal.NotifyContext(cmd.Context(), syscall.SIGINT, syscall.SIGTERM)
			defer stop()
			errc := make(chan error, 1)
			go func() { errc <- srv.ListenAndServe() }()
			fmt.Fprintf(cmd.OutOrStdout(), "rpc-guard: %s → %s\n", listen, upstream)
			select {
			case err := <-errc:
				return err
			case <-ctx.Done():
			}
			shutdown, cancel := context.WithTimeout(context.Background(), 10*time.Second)
			defer cancel()
			if err := srv.Shutdown(shutdown); err != nil && !errors.Is(err, http.ErrServerClosed) {
				return err
			}
			return nil
		},
	}
	cmd.Flags().String("listen", "127.0.0.1:26670", "address to serve on (keep it on localhost)")
	cmd.Flags().String("upstream", "http://127.0.0.1:26657", "the node's CometBFT RPC")
	return cmd
}
