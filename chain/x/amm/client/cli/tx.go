// Package cli holds the hand-written x/amm commands. AutoCLI generates the others.
package cli

import (
	"fmt"
	"strconv"
	"strings"

	sdkmath "cosmossdk.io/math"
	"github.com/cosmos/cosmos-sdk/client"
	"github.com/cosmos/cosmos-sdk/client/flags"
	"github.com/cosmos/cosmos-sdk/client/tx"
	sdk "github.com/cosmos/cosmos-sdk/types"
	"github.com/spf13/cobra"

	"github.com/slipperyjar/degen-chain/chain/x/amm/types"
)

// FlagRoute is a hop of a swap route: "pool-id:denom-out", repeated or comma separated.
const FlagRoute = "route"

// GetTxCmd returns the x/amm tx root with the hand-written commands.
func GetTxCmd() *cobra.Command {
	cmd := &cobra.Command{
		Use:                        types.ModuleName,
		Short:                      "x/amm transactions",
		DisableFlagParsing:         true,
		SuggestionsMinimumDistance: 2,
		RunE:                       client.ValidateCmd,
	}
	cmd.AddCommand(CmdCreatePool(), CmdSwapExactIn(), CmdSwapExactOut())
	return cmd
}

// CmdCreatePool is `degend tx amm create-pool [coin-a] [coin-b] [fee-bps]`.
func CmdCreatePool() *cobra.Command {
	cmd := &cobra.Command{
		Use:   "create-pool [coin-a] [coin-b] [fee-bps]",
		Short: "Create a pool with its first liquidity (pays the pool creation fee to the treasury)",
		Long: `Create a constant-product pool. Coins are amount+denom in base units, e.g. 1000000000<native denom>
and 5000000t/<TA>. fee-bps must be one of the allowed fee tiers (q amm params).`,
		Args: cobra.ExactArgs(3),
		RunE: func(cmd *cobra.Command, args []string) error {
			clientCtx, err := client.GetClientTxContext(cmd)
			if err != nil {
				return err
			}
			a, err := sdk.ParseCoinNormalized(args[0])
			if err != nil {
				return fmt.Errorf("coin-a: %w", err)
			}
			b, err := sdk.ParseCoinNormalized(args[1])
			if err != nil {
				return fmt.Errorf("coin-b: %w", err)
			}
			fee, err := strconv.ParseUint(args[2], 10, 32)
			if err != nil {
				return fmt.Errorf("fee-bps: %w", err)
			}
			msg := &types.MsgCreatePool{
				Creator: clientCtx.GetFromAddress().String(),
				DenomA:  a.Denom, AmountA: a.Amount,
				DenomB: b.Denom, AmountB: b.Amount,
				FeeBps: uint32(fee),
			}
			return tx.GenerateOrBroadcastTxCLI(clientCtx, cmd.Flags(), msg)
		},
	}
	flags.AddTxFlagsToCmd(cmd)
	return cmd
}

// CmdSwapExactIn is `degend tx amm swap-in [token-in] [min-amount-out] --route id:denom[,…]`.
func CmdSwapExactIn() *cobra.Command {
	cmd := &cobra.Command{
		Use:   "swap-in [token-in] [min-amount-out] --route pool-id:denom-out[,pool-id:denom-out…]",
		Short: "Sell exactly token-in along the route; fail if the result is below min-amount-out",
		Args:  cobra.ExactArgs(2),
		RunE: func(cmd *cobra.Command, args []string) error {
			clientCtx, err := client.GetClientTxContext(cmd)
			if err != nil {
				return err
			}
			in, err := sdk.ParseCoinNormalized(args[0])
			if err != nil {
				return fmt.Errorf("token-in: %w", err)
			}
			minOut, ok := sdkmath.NewIntFromString(args[1])
			if !ok {
				return fmt.Errorf("min-amount-out %q is not an integer", args[1])
			}
			routes, err := routesFlag(cmd)
			if err != nil {
				return err
			}
			msg := &types.MsgSwapExactIn{
				Sender: clientCtx.GetFromAddress().String(), Routes: routes, TokenIn: in, MinAmountOut: minOut,
			}
			return tx.GenerateOrBroadcastTxCLI(clientCtx, cmd.Flags(), msg)
		},
	}
	cmd.Flags().StringSlice(FlagRoute, nil, "route hops pool-id:denom-out, in order (required)")
	flags.AddTxFlagsToCmd(cmd)
	return cmd
}

// CmdSwapExactOut is `degend tx amm swap-out [token-out] [max-amount-in] --route id:denom[,…]`.
func CmdSwapExactOut() *cobra.Command {
	cmd := &cobra.Command{
		Use:   "swap-out [token-out] [max-amount-in] --route pool-id:denom-out[,pool-id:denom-out…]",
		Short: "Buy exactly token-out along the route; fail if it costs more than max-amount-in",
		Args:  cobra.ExactArgs(2),
		RunE: func(cmd *cobra.Command, args []string) error {
			clientCtx, err := client.GetClientTxContext(cmd)
			if err != nil {
				return err
			}
			out, err := sdk.ParseCoinNormalized(args[0])
			if err != nil {
				return fmt.Errorf("token-out: %w", err)
			}
			maxIn, ok := sdkmath.NewIntFromString(args[1])
			if !ok {
				return fmt.Errorf("max-amount-in %q is not an integer", args[1])
			}
			routes, err := routesFlag(cmd)
			if err != nil {
				return err
			}
			msg := &types.MsgSwapExactOut{
				Sender: clientCtx.GetFromAddress().String(), Routes: routes, TokenOut: out, MaxAmountIn: maxIn,
			}
			return tx.GenerateOrBroadcastTxCLI(clientCtx, cmd.Flags(), msg)
		},
	}
	cmd.Flags().StringSlice(FlagRoute, nil, "route hops pool-id:denom-out, in order (required)")
	flags.AddTxFlagsToCmd(cmd)
	return cmd
}

// ParseRoutes parses "pool-id:denom-out" hops.
func ParseRoutes(hops []string) ([]types.SwapRoute, error) {
	if len(hops) == 0 {
		return nil, fmt.Errorf("--%s is required", FlagRoute)
	}
	routes := make([]types.SwapRoute, 0, len(hops))
	for _, h := range hops {
		id, denom, ok := strings.Cut(strings.TrimSpace(h), ":")
		if !ok || denom == "" {
			return nil, fmt.Errorf("route hop %q: want pool-id:denom-out", h)
		}
		poolID, err := strconv.ParseUint(id, 10, 64)
		if err != nil {
			return nil, fmt.Errorf("route hop %q: pool id: %w", h, err)
		}
		routes = append(routes, types.SwapRoute{PoolId: poolID, DenomOut: denom})
	}
	return routes, nil
}

func routesFlag(cmd *cobra.Command) ([]types.SwapRoute, error) {
	hops, err := cmd.Flags().GetStringSlice(FlagRoute)
	if err != nil {
		return nil, err
	}
	return ParseRoutes(hops)
}
