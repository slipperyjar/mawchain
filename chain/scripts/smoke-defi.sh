#!/bin/sh
# DeFi smoke test (P02 §5): fresh localnet → launch a coin on the bonding curve with a dev buy →
# buy → sell → buy to graduation → swap in the graduated pool → claim creator fees. Checks REST,
# balances, and that every degen.* event in block_results carries the fields of 01 §13.
#
#   make -C chain smoke-defi     # or: DEGEND=chain/build/degend chain/scripts/smoke-defi.sh
#
# Needs curl and jq. Uses the default localnet ports (26657, 26656, 1317, 9090) and a temporary
# home; set SMOKE_KEEP=1 to keep the node running and the home on disk afterwards.
set -eu

SCRIPT_DIR=$(cd "$(dirname "$0")" && pwd)
CHAIN_DIR=$(dirname "$SCRIPT_DIR")
DEGEND=${DEGEND:-$CHAIN_DIR/build/degend}
for tool in curl jq; do
  command -v "$tool" >/dev/null || { echo "smoke-defi: $tool is required" >&2; exit 1; }
done
[ -x "$DEGEND" ] || { echo "smoke-defi: $DEGEND not found (make -C chain build)" >&2; exit 1; }

eval "$("$DEGEND" identity --network local)"
HOME_DIR=${SMOKE_HOME:-$(mktemp -d "${TMPDIR:-/tmp}/degen-smoke-defi.XXXXXX")}
RPC=http://127.0.0.1:26657
REST=http://127.0.0.1:1317
LOG="$HOME_DIR.log"
NODE_PID=""
PASS=0
EVENTS_CHECKED=0

# Required attribute keys of the events this script triggers (01 §13).
SPEC='{
  "degen.token.v1.EventTokenCreated": ["ta","denom","creator","symbol","name","decimals","total_supply","origin","origin_chain","origin_address","metadata","metadata_admin","mint_admin"],
  "degen.amm.v1.EventPoolCreated": ["pool_id","creator","denom0","denom1","reserve0","reserve1","fee_bps","shares","source","lp_denom"],
  "degen.amm.v1.EventSwap": ["pool_id","sender","denom_in","amount_in","denom_out","amount_out","fee_amount","protocol_fee","reserve0","reserve1","hop","route_len"],
  "degen.launchpad.v1.EventCurveCreated": ["ta","denom","creator","v_quote","v_token","r_token","reserved_token"],
  "degen.launchpad.v1.EventCurveTrade": ["ta","denom","trader","side","token_amount","quote_gross","quote_net","fee_total","fee_protocol","fee_creator","v_quote","v_token","r_quote","r_token","progress_bps"],
  "degen.launchpad.v1.EventGraduated": ["ta","denom","pool_id","quote_amount","token_amount","lp_burned","graduation_fee"],
  "degen.launchpad.v1.EventCreatorFeesClaimed": ["ta","denom","creator","amount"]
}'

cleanup() {
  if [ -n "$NODE_PID" ] && [ "${SMOKE_KEEP:-0}" != "1" ]; then
    kill "$NODE_PID" 2>/dev/null || true
    wait "$NODE_PID" 2>/dev/null || true
    rm -rf "$HOME_DIR" "$LOG"
  fi
}
trap cleanup EXIT INT TERM

fail() { echo "smoke-defi: FAIL: $*" >&2; [ -f "$LOG" ] && tail -n 20 "$LOG" >&2; exit 1; }
ok() { PASS=$((PASS + 1)); echo "  ok  $*"; }
check() { # check <description> <actual> <expected>
  [ "$2" = "$3" ] || fail "$1: got '$2', want '$3'"
  ok "$1"
}
cli() { "$DEGEND" "$@" --home "$HOME_DIR"; }
# tx <from> <args…>: broadcast with simulated gas, print the tx hash.
tx() {
  from=$1
  shift
  cli tx "$@" --from "$from" --keyring-backend test --chain-id "$DEGEN_CHAIN_ID" \
    --gas auto --gas-adjustment 1.5 --gas-prices "$DEGEN_MIN_GAS_PRICES" --yes --output json | jq -r .txhash
}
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
get() { curl -sf "$REST$1" || fail "GET $1"; }
balance() { get "/cosmos/bank/v1beta1/balances/$1/by_denom?denom=$2" | jq -r .balance.amount; }
# attr <tx json> <event type> <key>: first value of an event attribute (typed events hold JSON).
attr() {
  printf '%s' "$1" | jq -r --arg t "$2" --arg k "$3" \
    '[.events[] | select(.type == $t) | .attributes[] | select(.key == $k) | .value][0] | (fromjson? // .)'
}
count_events() { printf '%s' "$1" | jq -r --arg t "$2" '[.events[] | select(.type == $t)] | length'; }
# expect_ok <description> <tx json>: tx succeeded and its block_results events match 01 §13.
expect_ok() {
  check "$1" "$(printf '%s' "$2" | jq -r .code)" 0
  h=$(printf '%s' "$2" | jq -r .height)
  hash=$(printf '%s' "$2" | jq -r .txhash)
  results=$(curl -sf "$RPC/block_results?height=$h") || fail "block_results at $h"
  # The tx's index in the block, from the block itself.
  idx=$(curl -sf "$RPC/tx?hash=0x$hash" | jq -r .result.index)
  missing=$(printf '%s' "$results" | jq -r --argjson spec "$SPEC" --argjson i "$idx" '
    [.result.txs_results[$i].events[] | select($spec[.type]) |
      {type, have: [.attributes[].key]} | . as $e | ($spec[$e.type] - $e.have) |
      select(length > 0) | "\($e.type) lacks \(join(","))"] | join("; ")')
  [ -z "$missing" ] || fail "block_results at $h: $missing"
  n=$(printf '%s' "$results" | jq -r --argjson spec "$SPEC" --argjson i "$idx" \
    '[.result.txs_results[$i].events[] | select($spec[.type])] | length')
  EVENTS_CHECKED=$((EVENTS_CHECKED + n))
}

if curl -sf "$RPC/status" >/dev/null 2>&1; then fail "something already listens on $RPC (stop it first)"; fi

echo "smoke-defi: localnet in $HOME_DIR"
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
BOB=$(cli keys show bob -a --keyring-backend test)
modaddr() { cli q auth module-account "$1" --output json | jq -r '.account.value.address // .account.base_account.address'; }
TREASURY=$(modaddr treasury)
BURN=$(modaddr burn)
LAUNCHPAD=$(modaddr launchpad)
LP_PARAMS=$(get /degen/launchpad/v1/params)
SUFFIX=$(printf '%s' "$LP_PARAMS" | jq -r .params.required_ta_suffix)
GRAD_FEE=$(printf '%s' "$LP_PARAMS" | jq -r .params.graduation_fee.amount)
TIER=$(get /degen/amm/v1/params | jq -r .params.graduation_fee_tier)
one() { echo "$1$(printf '%0*d' "$DEGEN_DENOM_EXPONENT" 0)"; } # whole coins → base units

# 1. Launch with a dev buy (the CLI searches a salt for the required TA suffix).
DEV_BUY=$(one 100)
RES=$(wait_tx "$(tx alice launchpad create SMOKE "Smoke Coin" --dev-buy "$DEV_BUY" \
  --description "Smoke test curve coin" --image-uri "https://img.example/smoke.png")")
expect_ok "create tx succeeded" "$RES"
TA=$(attr "$RES" degen.launchpad.v1.EventCurveCreated ta)
DENOM=$(attr "$RES" degen.launchpad.v1.EventCurveCreated denom)
check "denom is t/{TA}" "$DENOM" "t/$TA"
case $TA in *"$SUFFIX") ok "TA ends with the required suffix '$SUFFIX' ($TA)" ;; *) fail "TA $TA lacks suffix $SUFFIX" ;; esac
check "token origin is launchpad" "$(attr "$RES" degen.token.v1.EventTokenCreated origin)" ORIGIN_LAUNCHPAD
check "token has no metadata admin" "$(attr "$RES" degen.token.v1.EventTokenCreated metadata_admin)" ""
check "dev buy traded" "$(attr "$RES" degen.launchpad.v1.EventCurveTrade side)" TRADE_SIDE_BUY
check "REST curve by denom" "$(get "/degen/launchpad/v1/curves/$DENOM" | jq -r .curve.ta)" "$TA"
check "REST curves by creator" "$(get "/degen/launchpad/v1/creators/$ALICE/curves" | jq -r '.curves[0].ta')" "$TA"

# 2. Buy with the quoted min_tokens_out.
BUY=$(one 500)
QUOTE=$(get "/degen/launchpad/v1/quote/buy?ta=$TA&quote_in=$BUY")
OUT=$(printf '%s' "$QUOTE" | jq -r .tokens_out)
RES=$(wait_tx "$(tx bob launchpad buy "$TA" "$BUY" "$OUT")")
expect_ok "buy tx succeeded" "$RES"
check "bought the quoted amount" "$(balance "$BOB" "$DENOM")" "$OUT"
check "trade event amount" "$(attr "$RES" degen.launchpad.v1.EventCurveTrade token_amount)" "$OUT"

# 3. Sell half back.
HALF=$((OUT / 2))
QUOTE=$(get "/degen/launchpad/v1/quote/sell?ta=$TA&tokens_in=$HALF")
QOUT=$(printf '%s' "$QUOTE" | jq -r .quote_out)
RES=$(wait_tx "$(tx bob launchpad sell "$TA" "$HALF" "$QOUT")")
expect_ok "sell tx succeeded" "$RES"
check "sell event side" "$(attr "$RES" degen.launchpad.v1.EventCurveTrade side)" TRADE_SIDE_SELL
check "sell event net quote" "$(attr "$RES" degen.launchpad.v1.EventCurveTrade quote_net)" "$QOUT"

# 4. Buy to graduation: the last buy takes exactly what is left and refunds the rest.
WHALE=$(one 20000)
QUOTE=$(get "/degen/launchpad/v1/quote/buy?ta=$TA&quote_in=$WHALE")
check "quote says the buy completes the curve" "$(printf '%s' "$QUOTE" | jq -r .completes)" true
TREASURY_BEFORE=$(balance "$TREASURY" "$DEGEN_DENOM")
RES=$(wait_tx "$(tx bob launchpad buy "$TA" "$WHALE" "$(printf '%s' "$QUOTE" | jq -r .tokens_out)")")
expect_ok "graduation tx succeeded" "$RES"
check "one EventGraduated" "$(count_events "$RES" degen.launchpad.v1.EventGraduated)" 1
POOL=$(attr "$RES" degen.launchpad.v1.EventGraduated pool_id)
CURVE=$(get "/degen/launchpad/v1/curves/$TA")
check "curve is complete" "$(printf '%s' "$CURVE" | jq -r .curve.complete)" true
check "curve progress is 100%" "$(printf '%s' "$CURVE" | jq -r .progress_bps)" 10000
check "curve points at the pool" "$(printf '%s' "$CURVE" | jq -r .curve.graduated_pool_id)" "$POOL"
POOLJ=$(get "/degen/amm/v1/pools/$POOL")
check "pool source is graduation" "$(printf '%s' "$POOLJ" | jq -r .pool.source)" POOL_SOURCE_GRADUATION
check "pool fee tier" "$(printf '%s' "$POOLJ" | jq -r .pool.fee_bps)" "$TIER"
SHARES=$(printf '%s' "$POOLJ" | jq -r .pool.total_shares)
check "every LP share is in the burn account" "$(balance "$BURN" "amm/$POOL")" "$SHARES"
check "LP burned matches the event" "$(attr "$RES" degen.launchpad.v1.EventGraduated lp_burned)" "$SHARES"
check "launchpad holds no tokens of the coin" "$(balance "$LAUNCHPAD" "$DENOM")" 0
FEE_PROTO=$(attr "$RES" degen.launchpad.v1.EventCurveTrade fee_protocol)
check "treasury got the graduation fee and the protocol fee" \
  "$(($(balance "$TREASURY" "$DEGEN_DENOM") - TREASURY_BEFORE))" "$((GRAD_FEE + FEE_PROTO))"
RES=$(wait_tx "$(cli tx launchpad buy "$TA" "$(one 1)" 0 --from bob --keyring-backend test --chain-id "$DEGEN_CHAIN_ID" \
  --gas 300000 --gas-prices "$DEGEN_MIN_GAS_PRICES" --yes --output json | jq -r .txhash)")
check "buy after graduation is refused (codespace)" "$(printf '%s' "$RES" | jq -r .codespace)" launchpad
check "buy after graduation is refused (ErrCurveComplete)" "$(printf '%s' "$RES" | jq -r .code)" 3

# 5. Swaps in the graduated pool.
SELL=$(balance "$BOB" "$DENOM")
SELL=$((SELL / 4))
QUOTE=$(get "/degen/amm/v1/quote/exact_in?denom_in=$DENOM&amount_in=$SELL&pool_ids=$POOL")
QOUT=$(printf '%s' "$QUOTE" | jq -r .amount_out)
RES=$(wait_tx "$(tx bob amm swap-in "$SELL$DENOM" "$QOUT" --route "$POOL:$DEGEN_DENOM")")
expect_ok "swap-in (coin → native) succeeded" "$RES"
check "swap event amount out" "$(attr "$RES" degen.amm.v1.EventSwap amount_out)" "$QOUT"
WANT=1000000000
QUOTE=$(get "/degen/amm/v1/quote/exact_out?denom_out=$DENOM&amount_out=$WANT&pool_ids=$POOL")
QIN=$(printf '%s' "$QUOTE" | jq -r .amount_in)
BEFORE=$(balance "$ALICE" "$DENOM")
RES=$(wait_tx "$(tx alice amm swap-out "$WANT$DENOM" "$QIN" --route "$POOL:$DENOM")")
expect_ok "swap-out (native → coin) succeeded" "$RES"
check "swap-out delivered the exact amount" "$(($(balance "$ALICE" "$DENOM") - BEFORE))" "$WANT"
check "swap-out paid the quoted input" "$(attr "$RES" degen.amm.v1.EventSwap amount_in)" "$QIN"

# 6. The creator claims the accrued fees.
ACCRUED=$(get "/degen/launchpad/v1/curves/$TA" | jq -r .curve.creator_fees_accrued)
RES=$(wait_tx "$(tx alice launchpad claim-creator-fees "$TA")")
expect_ok "claim tx succeeded" "$RES"
check "claimed the accrued fees" "$(attr "$RES" degen.launchpad.v1.EventCreatorFeesClaimed amount)" "$ACCRUED"
check "nothing left to claim" "$(get "/degen/launchpad/v1/curves/$TA" | jq -r .curve.creator_fees_accrued)" 0

[ "$EVENTS_CHECKED" -ge 10 ] || fail "only $EVENTS_CHECKED events checked against 01 §13"
ok "$EVENTS_CHECKED events in block_results carry the fields of 01 §13"

POOLJ=$(get "/degen/amm/v1/pools/$POOL")
echo
echo "smoke-defi: final state (base units)"
printf '  %-10s %s %s, %s %s\n' alice "$(balance "$ALICE" "$DEGEN_DENOM")" "$DEGEN_DENOM" "$(balance "$ALICE" "$DENOM")" "$DENOM"
printf '  %-10s %s %s, %s %s\n' bob "$(balance "$BOB" "$DEGEN_DENOM")" "$DEGEN_DENOM" "$(balance "$BOB" "$DENOM")" "$DENOM"
printf '  %-10s %s %s, %s %s\n' treasury "$(balance "$TREASURY" "$DEGEN_DENOM")" "$DEGEN_DENOM" "$(balance "$TREASURY" "$DENOM")" "$DENOM"
printf '  %-10s %s\n' "pool $POOL" "$(printf '%s' "$POOLJ" | jq -c '{denom0: .pool.denom0, reserve0: .pool.reserve0, denom1: .pool.denom1, reserve1: .pool.reserve1, total_shares: .pool.total_shares}')"
echo "smoke-defi: all $PASS checks passed"
