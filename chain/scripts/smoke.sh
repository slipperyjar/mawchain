#!/bin/sh
# E2E smoke test (P01 §7): fresh localnet → create a token through the CLI → check gRPC-gateway
# REST, bank metadata, fees, the TA format and the send-to-TA restriction.
#
#   make -C chain smoke          # or: DEGEND=chain/build/degend chain/scripts/smoke.sh
#
# Needs curl and jq. Uses the default localnet ports (26657, 26656, 1317, 9090) and a temporary
# home; set SMOKE_KEEP=1 to keep the node running and the home on disk afterwards.
set -eu

SCRIPT_DIR=$(cd "$(dirname "$0")" && pwd)
CHAIN_DIR=$(dirname "$SCRIPT_DIR")
DEGEND=${DEGEND:-$CHAIN_DIR/build/degend}
for tool in curl jq; do
  command -v "$tool" >/dev/null || { echo "smoke: $tool is required" >&2; exit 1; }
done
[ -x "$DEGEND" ] || { echo "smoke: $DEGEND not found (make -C chain build)" >&2; exit 1; }

eval "$("$DEGEND" identity --network local)"
HOME_DIR=${SMOKE_HOME:-$(mktemp -d "${TMPDIR:-/tmp}/degen-smoke.XXXXXX")}
RPC=http://127.0.0.1:26657
REST=http://127.0.0.1:1317
LOG="$HOME_DIR.log"
NODE_PID=""
PASS=0

cleanup() {
  if [ -n "$NODE_PID" ] && [ "${SMOKE_KEEP:-0}" != "1" ]; then
    kill "$NODE_PID" 2>/dev/null || true
    wait "$NODE_PID" 2>/dev/null || true
    rm -rf "$HOME_DIR" "$LOG"
  fi
}
trap cleanup EXIT INT TERM

fail() { echo "smoke: FAIL: $*" >&2; [ -f "$LOG" ] && tail -n 20 "$LOG" >&2; exit 1; }
ok() { PASS=$((PASS + 1)); echo "  ok  $*"; }
check() { # check <description> <actual> <expected>
  [ "$2" = "$3" ] || fail "$1: got '$2', want '$3'"
  ok "$1"
}
cli() { "$DEGEND" "$@" --home "$HOME_DIR"; }
tx() { cli tx "$@" --from alice --keyring-backend test --chain-id "$DEGEN_CHAIN_ID" \
  --gas auto --gas-adjustment 1.5 --gas-prices "$DEGEN_MIN_GAS_PRICES" --yes --output json; }
# wait_tx <hash>: prints the committed tx result JSON.
wait_tx() {
  i=0
  while [ "$i" -lt 30 ]; do
    if out=$(cli q tx "$1" --output json 2>/dev/null); then printf '%s' "$out"; return 0; fi
    i=$((i + 1))
    sleep 1
  done
  fail "tx '$1' was not committed"
}
height() {
  h=$(curl -sf "$RPC/status" 2>/dev/null | jq -r '.result.sync_info.latest_block_height' 2>/dev/null || true)
  case $h in '' | *[!0-9]*) echo 0 ;; *) echo "$h" ;; esac
}

if curl -sf "$RPC/status" >/dev/null 2>&1; then fail "something already listens on $RPC (stop it first)"; fi

echo "smoke: localnet in $HOME_DIR"
LOCALNET_HOME="$HOME_DIR" DEGEND="$DEGEND" "$SCRIPT_DIR/localnet.sh" init >/dev/null
LOCALNET_HOME="$HOME_DIR" DEGEND="$DEGEND" "$SCRIPT_DIR/localnet.sh" start >"$LOG" 2>&1 &
NODE_PID=$!
i=0
while [ "$(height)" -lt 2 ]; do
  i=$((i + 1))
  [ "$i" -le 60 ] || fail "no blocks after 60 s"
  kill -0 "$NODE_PID" 2>/dev/null || fail "node exited"
  sleep 1
done
ok "blocks are produced (chain $(curl -sf "$RPC/status" | jq -r .result.node_info.network))"

ALICE=$(cli keys show alice -a --keyring-backend test)
case $ALICE in "$DEGEN_BECH32_PREFIX"1*) ok "keys use the $DEGEN_BECH32_PREFIX prefix ($ALICE)" ;; *) fail "alice address $ALICE" ;; esac
TREASURY=$(cli q auth module-account treasury --output json | jq -r '.account.value.address // .account.base_account.address')
FEE=$(curl -sf "$REST/degen/token/v1/params" | jq -r '.params.creation_fee.amount')
TREASURY_BEFORE=$(curl -sf "$REST/cosmos/bank/v1beta1/balances/$TREASURY/by_denom?denom=$DEGEN_DENOM" | jq -r '.balance.amount')

SALT=$(od -An -tx1 -N32 /dev/urandom | tr -d ' \n')
EXPECTED=$(cli q token derive-ta "$ALICE" "$SALT")
TA=$(printf '%s\n' "$EXPECTED" | sed -n 's/^ta: //p')
DENOM=$(printf '%s\n' "$EXPECTED" | sed -n 's/^denom: //p')
TA_HEX=$(printf '%s\n' "$EXPECTED" | sed -n 's/^ta_hex: //p')
check "TA is 32 bytes" "${#TA_HEX}" 64
check "denom is t/{TA}" "$DENOM" "t/$TA"

SUPPLY=1000000000000
HASH=$(tx token create SMOKE "Smoke Test" 6 "$SUPPLY" --salt "$SALT" \
  --description "Smoke test token" --image-uri "https://img.example/smoke.png" --x "https://x.com/smoke" |
  jq -r .txhash)
RES=$(wait_tx "$HASH")
check "create tx succeeded" "$(printf '%s' "$RES" | jq -r .code)" 0
check "EventTokenCreated emitted" \
  "$(printf '%s' "$RES" | jq -r '[.events[] | select(.type == "degen.token.v1.EventTokenCreated")] | length')" 1

TOKEN=$(curl -sf "$REST/degen/token/v1/tokens/$TA")
check "REST token by TA: symbol" "$(printf '%s' "$TOKEN" | jq -r .token.symbol)" SMOKE
check "REST token by TA: denom" "$(printf '%s' "$TOKEN" | jq -r .token.denom)" "$DENOM"
check "REST token by TA: origin" "$(printf '%s' "$TOKEN" | jq -r .token.origin)" ORIGIN_STANDARD
check "REST token by TA: supply" "$(printf '%s' "$TOKEN" | jq -r .token.total_supply)" "$SUPPLY"
check "REST token by denom" "$(curl -sf "$REST/degen/token/v1/tokens/$DENOM" | jq -r .token.ta)" "$TA"
check "REST token list" "$(curl -sf "$REST/degen/token/v1/tokens" | jq -r --arg ta "$TA" '[.tokens[] | select(.ta == $ta)] | length')" 1
check "REST tokens by creator" "$(curl -sf "$REST/degen/token/v1/creators/$ALICE/tokens" | jq -r '.tokens[0].ta')" "$TA"
check "CLI q token show" "$(cli q token show "$TA" --output json | jq -r .token.name)" "Smoke Test"
check "unknown token is 404" "$(curl -s -o /dev/null -w '%{http_code}' "$REST/degen/token/v1/tokens/t/unknown")" 404

META=$(curl -sf "$REST/cosmos/bank/v1beta1/denoms_metadata_by_query_string?denom=$DENOM")
check "bank metadata: symbol" "$(printf '%s' "$META" | jq -r .metadata.symbol)" SMOKE
check "bank metadata: display unit" "$(printf '%s' "$META" | jq -r .metadata.display)" "$DENOM/SMOKE"
check "bank metadata: image" "$(printf '%s' "$META" | jq -r .metadata.uri)" "https://img.example/smoke.png"
check "creator holds the supply" \
  "$(curl -sf "$REST/cosmos/bank/v1beta1/balances/$ALICE/by_denom?denom=$DENOM" | jq -r .balance.amount)" "$SUPPLY"
TREASURY_AFTER=$(curl -sf "$REST/cosmos/bank/v1beta1/balances/$TREASURY/by_denom?denom=$DEGEN_DENOM" | jq -r '.balance.amount')
check "creation fee went to the treasury" "$((TREASURY_AFTER - TREASURY_BEFORE))" "$FEE"

# Fixed gas: simulation would already refuse the send; we want the on-chain result.
HASH=$(cli tx bank send alice "$TA" "1$DENOM" --keyring-backend test --chain-id "$DEGEN_CHAIN_ID" \
  --gas 200000 --gas-prices "$DEGEN_MIN_GAS_PRICES" --yes --output json | jq -r .txhash)
RES=$(wait_tx "$HASH")
check "send to a TA is refused (code)" "$(printf '%s' "$RES" | jq -r .code)" 14
check "send to a TA is refused (codespace)" "$(printf '%s' "$RES" | jq -r .codespace)" token

ORIGIN_OK="https://$DEGEN_DOMAIN"
check "CORS preflight from an app origin" \
  "$(curl -s -o /dev/null -w '%{http_code} %header{access-control-allow-origin}' -X OPTIONS \
    -H "Origin: $ORIGIN_OK" -H 'Access-Control-Request-Method: GET' "$REST/degen/token/v1/params")" "204 $ORIGIN_OK"
check "no CORS for foreign origins" \
  "$(curl -s -o /dev/null -w '%header{access-control-allow-origin}' -H 'Origin: https://evil.example' "$REST/degen/token/v1/params")" ""

echo "smoke: all $PASS checks passed"
