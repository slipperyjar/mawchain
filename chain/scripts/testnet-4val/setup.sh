#!/bin/sh
# Generates a 4-validator + 1 RPC node network inside the degend image (P01 §5):
# keys, gentxs, the genesis (allocations from scripts/genesis/allocations.json) and configs with
# persistent peers. Runs as the one-shot "setup" service of docker-compose.yml; idempotent.
#
# Validator keys are random per setup and live in the docker volume (test keyring, TEST ONLY).
# alice, bob, faucet and treasury-op use the public TEST ONLY mnemonics of the localnet.
set -eu

ROOT=${TESTNET_ROOT:-/home/degen/testnet}
SCRIPTS=${SCRIPTS_DIR:-/opt/degen/scripts}
GENESIS_DIR="$SCRIPTS/genesis"
VALIDATORS="val0 val1 val2 val3"
NODES="$VALIDATORS rpc"

eval "$(degend identity --network local)"
CHAIN_ID=${CHAIN_ID:-$DEGEN_CHAIN_ID}

if [ -f "$ROOT/.ready" ] && [ "${FORCE:-0}" != "1" ]; then
  echo "testnet-4val: already set up in $ROOT (FORCE=1 to regenerate)"
  exit 0
fi
mkdir -p "$ROOT"
find "$ROOT" -mindepth 1 -maxdepth 1 -exec rm -rf {} +

# 1000 whole coins stay unstaked on each validator for fees.
RESERVE=1000
i=0
while [ "$i" -lt "$DEGEN_DENOM_EXPONENT" ]; do RESERVE=$((RESERVE * 10)); i=$((i + 1)); done

# shellcheck source=../genesis/test-mnemonics.env
. "$GENESIS_DIR/test-mnemonics.env"

COORD="$ROOT/coordinator"
kc() { degend "$@" --keyring-backend test --home "$COORD"; }
kn() { node=$1; shift; degend "$@" --keyring-backend test --home "$ROOT/$node"; }

echo "testnet-4val: chain $CHAIN_ID, nodes: $NODES"
degend init coordinator --chain-id "$CHAIN_ID" --home "$COORD" >/dev/null 2>&1
for k in alice bob faucet treasury-op; do
  case $k in
    alice) m=$MNEMONIC_ALICE ;;
    bob) m=$MNEMONIC_BOB ;;
    faucet) m=$MNEMONIC_FAUCET ;;
    treasury-op) m=$MNEMONIC_TREASURY_OP ;;
  esac
  printf '%s\n' "$m" | kc keys add "$k" --recover --output json >/dev/null
done

VAL_FLAGS=""
for n in $NODES; do
  degend init "$n" --chain-id "$CHAIN_ID" --home "$ROOT/$n" >/dev/null 2>&1
done
for v in $VALIDATORS; do
  kn "$v" keys add validator --output json >/dev/null 2>&1
  VAL_FLAGS="$VAL_FLAGS --validator $(kn "$v" keys show validator -a)"
done

# shellcheck disable=SC2086 # VAL_FLAGS is a list of flags
kc genesis apply-allocations "$GENESIS_DIR/allocations.json" $VAL_FLAGS

stake=$(degend genesis validator-stake "$GENESIS_DIR/allocations.json" --validators 4)
self=$((stake - RESERVE))
mkdir -p "$COORD/config/gentx"
for v in $VALIDATORS; do
  cp "$COORD/config/genesis.json" "$ROOT/$v/config/genesis.json"
  kn "$v" genesis gentx validator "${self}${DEGEN_DENOM}" --chain-id "$CHAIN_ID" --moniker "$v" \
    --ip "$v" --output-document "$COORD/config/gentx/$v.json" >/dev/null 2>&1
done
degend genesis collect-gentxs --home "$COORD" >/dev/null 2>&1
degend genesis validate-genesis --home "$COORD"

node_id() { degend comet show-node-id --home "$ROOT/$1"; }
peers_except() { # comma-separated validator peers, without $1
  out=""
  for v in $VALIDATORS; do
    [ "$v" = "$1" ] && continue
    out="${out:+$out,}$(node_id "$v")@$v:26656"
  done
  printf '%s' "$out"
}

for n in $NODES; do
  cp "$COORD/config/genesis.json" "$ROOT/$n/config/genesis.json"
  cfg() { degend config set "$@" --home "$ROOT/$n" --skip-validate; }
  cfg config p2p.persistent_peers "$(peers_except "$n")"
  cfg config p2p.addr_book_strict false
  cfg config p2p.allow_duplicate_ip true
  cfg config rpc.laddr "tcp://0.0.0.0:26657"
  cfg app api.address "tcp://0.0.0.0:1317"
  cfg app grpc.address "0.0.0.0:9090"
  cfg client chain-id "$CHAIN_ID"
  cfg client keyring-backend test
done

touch "$ROOT/.ready"
echo "testnet-4val: ready (TEST ONLY keys). Each validator self-delegates $self$DEGEN_DENOM:"
for v in $VALIDATORS; do printf '  %-5s %s  node %s\n' "$v" "$(kn "$v" keys show validator -a)" "$(node_id "$v")"; done
