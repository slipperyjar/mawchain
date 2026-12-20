#!/bin/sh
# E2E smoke test of P03 (x/nftlaunch, x/nftmarket, x/names): fresh localnet → a collection with
# an allowlist phase and a public phase → mints → reveal → listing, sweep, collection offer →
# soulbound badge → names. Every step checks the tx code, the typed events and the fields that
# 01 §13 requires, and the gRPC-gateway REST routes the apps use.
#
#   make -C chain smoke-nft-names   # or: DEGEND=chain/build/degend chain/scripts/smoke-nft-names.sh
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
HOME_DIR=${SMOKE_HOME:-$(mktemp -d "${TMPDIR:-/tmp}/degen-smoke-nft.XXXXXX")}
WORK="$HOME_DIR/smoke-files"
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
# txf <key> <args...>: broadcast with simulated gas; prints the tx hash.
txf() {
  from=$1
  shift
  cli tx "$@" --from "$from" --keyring-backend test --chain-id "$DEGEN_CHAIN_ID" \
    --gas auto --gas-adjustment 1.5 --gas-prices "$DEGEN_MIN_GAS_PRICES" --yes --output json | jq -r .txhash
}
# txfixed <key> <args...>: fixed gas, for txs that must fail on chain (simulation would refuse).
txfixed() {
  from=$1
  shift
  cli tx "$@" --from "$from" --keyring-backend test --chain-id "$DEGEN_CHAIN_ID" \
    --gas 400000 --gas-prices "$DEGEN_MIN_GAS_PRICES" --yes --output json | jq -r .txhash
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
code_of() { printf '%s' "$1" | jq -r .code; }
# events <res> <type>: number of events of a type in a tx result.
events() { printf '%s' "$1" | jq -r --arg t "$2" '[.events[] | select(.type == $t)] | length'; }
# attr <res> <type> <key>: the (JSON-decoded) value of an attribute of the first event of a type.
attr() {
  printf '%s' "$1" | jq -r --arg t "$2" --arg k "$3" \
    '[.events[] | select(.type == $t)][0].attributes[] | select(.key == $k) | .value | (try fromjson catch .) | if type == "string" then . else tojson end'
}
# require_attrs <res> <type> <key...>: the first event of a type carries all the keys (01 §13).
require_attrs() {
  res=$1
  typ=$2
  shift 2
  keys=$(printf '%s' "$res" | jq -r --arg t "$typ" '[.events[] | select(.type == $t)][0].attributes | map(.key) | join(" ")')
  [ -n "$keys" ] || fail "$typ not emitted"
  for k in "$@"; do
    case " $keys " in *" $k "*) ;; *) fail "$typ lacks the field '$k' (has: $keys)" ;; esac
  done
  ok "$typ carries $*"
}
# tx_ok <description> <hash>: waits for the tx, checks code 0, prints nothing; result in $RES.
tx_ok() {
  RES=$(wait_tx "$2")
  [ "$(code_of "$RES")" = 0 ] || fail "$1: code $(code_of "$RES"): $(printf '%s' "$RES" | jq -r .raw_log)"
  ok "$1"
}
# tx_fails <description> <hash> <codespace> <code>
tx_fails() {
  RES=$(wait_tx "$2")
  check "$1" "$(printf '%s' "$RES" | jq -r '"\(.codespace) \(.code)"')" "$3 $4"
}
iso() { date -u -d "@$1" +%Y-%m-%dT%H:%M:%SZ 2>/dev/null || date -u -r "$1" +%Y-%m-%dT%H:%M:%SZ; }
salt() { od -An -tx1 -N32 /dev/urandom | tr -d ' \n'; }
balance() { curl -sf "$REST/cosmos/bank/v1beta1/balances/$1/by_denom?denom=$DEGEN_DENOM" | jq -r .balance.amount; }

if curl -sf "$RPC/status" >/dev/null 2>&1; then fail "something already listens on $RPC (stop it first)"; fi

echo "smoke-nft-names: localnet in $HOME_DIR"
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
ok "blocks are produced"
mkdir -p "$WORK"

ALICE=$(cli keys show alice -a --keyring-backend test)
BOB=$(cli keys show bob -a --keyring-backend test)
TREASURY=$(cli q auth module-account treasury --output json | jq -r '.account.value.address // .account.base_account.address')
# UNIT = one display coin in base units (10^exponent).
UNIT=1
i=0
while [ "$i" -lt "$DEGEN_DENOM_EXPONENT" ]; do UNIT=${UNIT}0; i=$((i + 1)); done

echo "== x/nftlaunch"
# Allowlist with alice only: root and proofs from the offline CLI (same code as the chain).
printf '# allowlist\n%s\n' "$ALICE" >"$WORK/allowlist.txt"
ROOT=$(cli q nftlaunch merkle-root "$WORK/allowlist.txt")
check "merkle root is 32 bytes" "${#ROOT}" 64
NOW=$(date -u +%s)
SWITCH=$((NOW + 25))
cat >"$WORK/collection.json" <<EOF
{
  "symbol": "SMOKE",
  "name": "Smoke Rats",
  "description": "P03 smoke collection",
  "image_uri": "https://img.example/smoke-rats.png",
  "placeholder_uri": "ipfs://bafysmokehidden/placeholder.json",
  "max_supply": 10,
  "royalty_bps": 500,
  "transferable": true,
  "phases": [
    {"name": "Allowlist", "start_time": "$(iso $((NOW - 60)))", "end_time": "$(iso "$SWITCH")",
     "price": "$UNIT", "per_wallet_limit": 2, "merkle_root": "$ROOT"},
    {"name": "Public", "start_time": "$(iso "$SWITCH")", "price": "$((2 * UNIT))", "per_wallet_limit": 5}
  ]
}
EOF
SALT=$(salt)
COLL=$(cli q nftlaunch derive-address "$ALICE" "$SALT" | sed -n 's/^collection: //p')
tx_ok "create collection" "$(txf alice nftlaunch create-collection "$WORK/collection.json" --salt "$SALT")"
require_attrs "$RES" degen.nftlaunch.v1.EventCollectionCreated collection creator symbol name max_supply royalty_bps transferable phases
check "collection address = derive-address" "$(attr "$RES" degen.nftlaunch.v1.EventCollectionCreated collection)" "$COLL"
check "x/nft class_id = Collection Address" "$(curl -sf "$REST/cosmos/nft/v1beta1/classes/$COLL" | jq -r .class.id)" "$COLL"

C=$(curl -sf "$REST/degen/nftlaunch/v1/collections/$COLL")
check "REST collection: active phase 0" "$(printf '%s' "$C" | jq -r '.active_phase // 0')" 0
check "REST collection: not revealed" "$(printf '%s' "$C" | jq -r '.revealed // false')" false
check "REST collections by creator" "$(curl -sf "$REST/degen/nftlaunch/v1/creators/$ALICE/collections" | jq -r '.collections[0].address')" "$COLL"

TREASURY_BEFORE=$(balance "$TREASURY")
tx_ok "allowlist mint (alice, proof from --allowlist)" "$(txf alice nftlaunch mint "$COLL" 0 2 --allowlist "$WORK/allowlist.txt")"
require_attrs "$RES" degen.nftlaunch.v1.EventMinted collection minter ids phase_index paid fee
check "EventMinted ids" "$(attr "$RES" degen.nftlaunch.v1.EventMinted ids)" '["1","2"]'
check "x/nft EventMint per NFT" "$(events "$RES" cosmos.nft.v1beta1.EventMint)" 2
FEE=$(attr "$RES" degen.nftlaunch.v1.EventMinted fee)
check "mint fee (2.5%, ceil) went to the treasury" "$(($(balance "$TREASURY") - TREASURY_BEFORE))" "$FEE"
check "REST minted-by" "$(curl -sf "$REST/degen/nftlaunch/v1/collections/$COLL/phases/0/minted/$ALICE" | jq -r .count)" 2
tx_fails "bob is not on the allowlist" "$(txfixed bob nftlaunch mint "$COLL" 0 1)" nftlaunch 7
tx_fails "per-wallet limit of the allowlist phase" "$(txfixed alice nftlaunch mint "$COLL" 0 1 --allowlist "$WORK/allowlist.txt")" nftlaunch 8
tx_fails "public phase not active yet" "$(txfixed bob nftlaunch mint "$COLL" 1 1)" nftlaunch 6

while [ "$(date -u +%s)" -le $((SWITCH + 2)) ]; do sleep 1; done
tx_ok "public mint (bob, 5)" "$(txf bob nftlaunch mint "$COLL" 1 5)"
check "public ids continue" "$(attr "$RES" degen.nftlaunch.v1.EventMinted ids)" '["3","4","5","6","7"]'
check "token_uri before reveal = placeholder" \
  "$(curl -sf "$REST/degen/nftlaunch/v1/collections/$COLL/tokens/3/uri" | jq -r .uri)" "ipfs://bafysmokehidden/placeholder.json"
tx_ok "reveal" "$(txf alice nftlaunch reveal "$COLL" ipfs://bafysmokereveal/)"
require_attrs "$RES" degen.nftlaunch.v1.EventRevealed collection base_uri
check "token_uri after reveal" \
  "$(curl -sf "$REST/degen/nftlaunch/v1/collections/$COLL/tokens/3/uri" | jq -r .uri)" "ipfs://bafysmokereveal/3.json"
tx_ok "freeze metadata" "$(txf alice nftlaunch freeze-metadata "$COLL")"
require_attrs "$RES" degen.nftlaunch.v1.EventMetadataFrozen collection
tx_fails "reveal after freeze" "$(txfixed alice nftlaunch reveal "$COLL" ipfs://bafyrug/)" nftlaunch 13
tx_ok "withdraw proceeds" "$(txf alice nftlaunch withdraw-proceeds "$COLL")"
require_attrs "$RES" degen.nftlaunch.v1.EventProceedsWithdrawn collection creator amount

echo "== x/nftmarket"
PRICE=$((10 * UNIT))
tx_ok "bob lists #3" "$(txf bob nftmarket list "$COLL" 3 "$PRICE")"
require_attrs "$RES" degen.nftmarket.v1.EventListed listing_id collection nft_id seller price
check "escrow move emits x/nft EventSend" "$(events "$RES" cosmos.nft.v1beta1.EventSend)" 1
L3=$(attr "$RES" degen.nftmarket.v1.EventListed listing_id)
tx_ok "bob lists #4" "$(txf bob nftmarket list "$COLL" 4 "$((PRICE + 1))")"
L4=$(attr "$RES" degen.nftmarket.v1.EventListed listing_id)
check "REST listings cheapest first" "$(curl -sf "$REST/degen/nftmarket/v1/collections/$COLL/listings" | jq -r '[.listings[].nft_id] | join(",")')" "3,4"
check "REST listing by NFT" "$(curl -sf "$REST/degen/nftmarket/v1/collections/$COLL/nfts/4/listing" | jq -r .listing.id)" "$L4"
tx_fails "sweep above max_total" "$(txfixed alice nftmarket buy "$((2 * PRICE))" "$L3" "$L4")" nftmarket 12
tx_ok "alice sweeps 2 listings" "$(txf alice nftmarket buy "$((2 * PRICE + 1))" "$L3" "$L4")"
require_attrs "$RES" degen.nftmarket.v1.EventSale collection nft_id seller buyer price royalty royalty_recipient fee listing_id kind
check "two sales" "$(events "$RES" degen.nftmarket.v1.EventSale)" 2
check "sale kind" "$(attr "$RES" degen.nftmarket.v1.EventSale kind)" SALE_KIND_LISTING
check "royalty is 5% (floor)" "$(attr "$RES" degen.nftmarket.v1.EventSale royalty)" "$((PRICE * 500 / 10000))"
check "fee is 2% (ceil)" "$(attr "$RES" degen.nftmarket.v1.EventSale fee)" "$(((PRICE * 200 + 9999) / 10000))"
check "REST x/nft owner after buy" "$(curl -sf "$REST/cosmos/nft/v1beta1/owner/$COLL/3" | jq -r .owner)" "$ALICE"

tx_ok "alice makes a collection offer for 3" "$(txf alice nftmarket make-collection-offer "$COLL" "$((5 * UNIT))" 3)"
require_attrs "$RES" degen.nftmarket.v1.EventOfferMade offer_id kind collection bidder price_per_item quantity
OFFER=$(attr "$RES" degen.nftmarket.v1.EventOfferMade offer_id)
check "REST collection offers" "$(curl -sf "$REST/degen/nftmarket/v1/collections/$COLL/offers" | jq -r '.offers[0].id')" "$OFFER"
tx_ok "bob accepts with #5" "$(txf bob nftmarket accept-collection-offer "$OFFER" 5)"
check "collection offer sale kind" "$(attr "$RES" degen.nftmarket.v1.EventSale kind)" SALE_KIND_COLLECTION_OFFER
check "offer remaining" "$(attr "$RES" degen.nftmarket.v1.EventSale offer_remaining)" 2
tx_ok "alice cancels the rest" "$(txf alice nftmarket cancel-offer "$OFFER")"
require_attrs "$RES" degen.nftmarket.v1.EventOfferCancelled offer_id collection bidder refund reason
check "refund of the remaining 2" "$(attr "$RES" degen.nftmarket.v1.EventOfferCancelled refund)" "$((10 * UNIT))"
check "market escrow is empty" "$(balance "$(cli q auth module-account nftmarket --output json | jq -r '.account.value.address // .account.base_account.address')")" 0

echo "== soulbound badge"
cat >"$WORK/badge.json" <<EOF
{
  "symbol": "BADGE",
  "name": "Smoke Badge",
  "placeholder_uri": "ipfs://bafybadge/badge.json",
  "max_supply": 100,
  "transferable": false,
  "admin_mint": true,
  "phases": []
}
EOF
SALT=$(salt)
BADGE=$(cli q nftlaunch derive-address "$ALICE" "$SALT" | sed -n 's/^collection: //p')
tx_ok "create badge collection" "$(txf alice nftlaunch create-collection "$WORK/badge.json" --salt "$SALT")"
tx_ok "admin mint to bob" "$(txf alice nftlaunch admin-mint "$BADGE" "$BOB")"
require_attrs "$RES" degen.nftlaunch.v1.EventAdminMinted collection creator recipients ids
# The ante decorator runs in CheckTx too: the tx is refused at broadcast and never enters a block.
SEND=$(cli tx nft send "$BADGE" 1 "$ALICE" --from bob --keyring-backend test --chain-id "$DEGEN_CHAIN_ID" \
  --gas 400000 --gas-prices "$DEGEN_MIN_GAS_PRICES" --yes --output json)
check "x/nft MsgSend of a badge is refused by the ante handler" "$(printf '%s' "$SEND" | jq -r '"\(.codespace) \(.code)"')" "nftlaunch 19"
check "the badge stays with bob" "$(curl -sf "$REST/cosmos/nft/v1beta1/owner/$BADGE/1" | jq -r .owner)" "$BOB"
tx_fails "badge cannot be listed" "$(txfixed bob nftmarket list "$BADGE" 1 "$UNIT")" nftmarket 15

echo "== x/names"
NAME="smoke$(od -An -tu2 -N2 /dev/urandom | tr -d ' ')"
check "REST price (5+ chars, 1 year)" "$(curl -sf "$REST/degen/names/v1/price/$NAME/1" | jq -r '"\(.price.amount) \(.available)"')" "$((100 * UNIT)) true"
TREASURY_BEFORE=$(balance "$TREASURY")
tx_ok "register $NAME" "$(txf alice names register "$NAME" 1)"
require_attrs "$RES" degen.names.v1.EventNameRegistered name owner expires_at years paid
check "registration paid to the treasury" "$(($(balance "$TREASURY") - TREASURY_BEFORE))" "$((100 * UNIT))"
tx_ok "set primary" "$(txf alice names set-primary "$NAME")"
require_attrs "$RES" degen.names.v1.EventPrimarySet owner name
tx_ok "set records" "$(txf alice names set-records "$NAME" --x "https://x.com/smoke" --avatar "nft:$COLL/3" --text "gm")"
require_attrs "$RES" degen.names.v1.EventRecordsSet name owner records
R=$(curl -sf "$REST/degen/names/v1/names/$NAME.$DEGEN_CODENAME")
check "resolve with the TLD" "$(printf '%s' "$R" | jq -r .address)" "$ALICE"
check "resolve status" "$(printf '%s' "$R" | jq -r .status)" NAME_STATUS_ACTIVE
check "avatar verified (alice owns #3)" "$(printf '%s' "$R" | jq -r '.avatar_verified // false')" true
check "reverse" "$(curl -sf "$REST/degen/names/v1/reverse/$ALICE" | jq -r .name)" "$NAME"
check "names by owner" "$(curl -sf "$REST/degen/names/v1/owners/$ALICE/names" | jq -r '.names[0].record.name')" "$NAME"
tx_fails "taken name" "$(txfixed bob names register "$NAME" 1)" names 3
tx_ok "transfer to bob" "$(txf alice names transfer "$NAME" "$BOB")"
require_attrs "$RES" degen.names.v1.EventNameTransferred name owner to expires_at
check "reverse cleared after transfer" "$(curl -s -o /dev/null -w '%{http_code}' "$REST/degen/names/v1/reverse/$ALICE")" 404
check "records cleared after transfer" "$(curl -sf "$REST/degen/names/v1/names/$NAME" | jq -r '.record.records.x // ""')" ""
tx_ok "anyone renews an active name" "$(txf alice names renew "$NAME" 1)"
require_attrs "$RES" degen.names.v1.EventNameRenewed name owner payer expires_at years paid
check "unknown name is 404" "$(curl -s -o /dev/null -w '%{http_code}' "$REST/degen/names/v1/names/nobody-here")" 404

echo "smoke-nft-names: all $PASS checks passed"
