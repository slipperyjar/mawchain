#!/bin/sh
# Single-node local network from scratch (P01 §5): fixed TEST ONLY keys, genesis allocations
# from scripts/genesis/allocations.json, one validator, ≈1 s blocks.
#
#   scripts/localnet.sh            # init (wipes the localnet home) + start
#   scripts/localnet.sh init       # only create the home
#   scripts/localnet.sh start      # start an existing home
#   scripts/localnet.sh ensure     # init only if the home has no genesis yet, then start
#                                  # (the docker image uses this: state survives restarts)
#
# Env (all optional):
#   DEGEND          degend binary            (default: chain/build/degend, else degend on PATH)
#   LOCALNET_HOME   node home                (default: ~/.degen)
#   LOCALNET_BIND   listen address           (default: 127.0.0.1; the docker image uses 0.0.0.0)
#   CHAIN_ID        chain ID                 (default: the local chain ID from chain.json)
#   MONIKER         validator moniker        (default: localnet)
#   LOCALNET_BRIDGE_PARAMS  path to an x/bridge params file (proto JSON) applied to genesis with
#                   `degend genesis set-bridge-params`; the P14 E2E stand sets it
#                   (infra/bridge-stand). Unset: the bridge stays inactive.
#
# The network identity (chain ID, denom, exponent) comes from `degend identity`, i.e. from
# chain.json compiled into the binary — nothing is hardcoded here. POSIX sh: the same script
# runs on the host and in the alpine image.
set -eu

SCRIPT_DIR=$(cd "$(dirname "$0")" && pwd)
CHAIN_DIR=$(dirname "$SCRIPT_DIR")
GENESIS_DIR=${GENESIS_DIR:-$SCRIPT_DIR/genesis}

if [ -z "${DEGEND:-}" ]; then
  if [ -x "$CHAIN_DIR/build/degend" ]; then DEGEND="$CHAIN_DIR/build/degend"; else DEGEND=$(command -v degend || true); fi
fi
if [ -z "$DEGEND" ] || [ ! -x "$DEGEND" ]; then
  echo "degend not found: run 'make -C chain build' or set DEGEND" >&2
  exit 1
fi

eval "$("$DEGEND" identity --network local)"
HOME_DIR=${LOCALNET_HOME:-$HOME/.degen}
BIND=${LOCALNET_BIND:-127.0.0.1}
CHAIN_ID=${CHAIN_ID:-$DEGEN_CHAIN_ID}
MONIKER=${MONIKER:-localnet}
MARKER="$HOME_DIR/.localnet"

# Each validator keeps 1000 whole coins unstaked for fees.
GAS_RESERVE=1000
i=0
while [ "$i" -lt "$DEGEN_DENOM_EXPONENT" ]; do GAS_RESERVE=$((GAS_RESERVE * 10)); i=$((i + 1)); done

# shellcheck source=genesis/test-mnemonics.env
. "$GENESIS_DIR/test-mnemonics.env"

# kr runs degend with the localnet keyring (test backend: TEST ONLY keys, no passphrase).
kr() { "$DEGEND" "$@" --keyring-backend test --home "$HOME_DIR"; }

wipe_home() {
  if [ -d "$HOME_DIR" ] && [ -n "$(ls -A "$HOME_DIR" 2>/dev/null)" ] && [ ! -f "$MARKER" ]; then
    echo "refusing to wipe $HOME_DIR: it was not created by localnet.sh (no $MARKER)." >&2
    echo "Set LOCALNET_HOME to another directory or remove it yourself." >&2
    exit 1
  fi
  # Keep the directory itself (it may be a docker volume mount point).
  mkdir -p "$HOME_DIR"
  find "$HOME_DIR" -mindepth 1 -maxdepth 1 -exec rm -rf {} +
}

add_key() { # add_key <name> <mnemonic>
  printf '%s\n' "$2" | kr keys add "$1" --recover --output json >/dev/null
}

key_addr() { kr keys show "$1" -a; }

init() {
  echo "localnet: initialising $HOME_DIR (chain $CHAIN_ID, TEST ONLY keys)"
  wipe_home
  "$DEGEND" init "$MONIKER" --chain-id "$CHAIN_ID" --home "$HOME_DIR" >/dev/null 2>&1
  touch "$MARKER"

  add_key validator "$MNEMONIC_VALIDATOR"
  add_key alice "$MNEMONIC_ALICE"
  add_key bob "$MNEMONIC_BOB"
  add_key faucet "$MNEMONIC_FAUCET"
  add_key treasury-op "$MNEMONIC_TREASURY_OP"

  kr genesis apply-allocations "$GENESIS_DIR/allocations.json" --validator "$(key_addr validator)"
  if [ -n "${LOCALNET_BRIDGE_PARAMS:-}" ]; then
    "$DEGEND" genesis set-bridge-params "$LOCALNET_BRIDGE_PARAMS" --home "$HOME_DIR"
  fi

  stake=$("$DEGEND" genesis validator-stake "$GENESIS_DIR/allocations.json" --validators 1)
  self=$((stake - GAS_RESERVE))
  kr genesis gentx validator "${self}${DEGEN_DENOM}" --chain-id "$CHAIN_ID" --moniker "$MONIKER" >/dev/null 2>&1
  "$DEGEND" genesis collect-gentxs --home "$HOME_DIR" >/dev/null 2>&1
  "$DEGEND" genesis validate-genesis --home "$HOME_DIR"

  cfg() { "$DEGEND" config set "$@" --home "$HOME_DIR" --skip-validate; }
  cfg config rpc.laddr "tcp://$BIND:26657"
  cfg app api.address "tcp://$BIND:1317"
  cfg app grpc.address "$BIND:9090"
  cfg client chain-id "$CHAIN_ID"
  cfg client keyring-backend test

  echo "localnet: ready. Keys (TEST ONLY): validator alice bob faucet treasury-op"
  for k in validator alice bob faucet treasury-op; do printf '  %-12s %s\n' "$k" "$(key_addr "$k")"; done
}

start() {
  if [ ! -f "$HOME_DIR/config/genesis.json" ]; then
    echo "no genesis in $HOME_DIR: run '$0 init' first" >&2
    exit 1
  fi
  echo "localnet: starting $CHAIN_ID — RPC $BIND:26657, REST $BIND:1317, gRPC $BIND:9090"
  exec "$DEGEND" start --home "$HOME_DIR"
}

case "${1:-all}" in
  init) init ;;
  start) start ;;
  all) init && start ;;
  ensure)
    if [ ! -f "$HOME_DIR/config/genesis.json" ]; then init; fi
    start
    ;;
  *)
    echo "usage: $0 [init|start|all|ensure]" >&2
    exit 2
    ;;
esac
