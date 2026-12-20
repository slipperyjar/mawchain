#!/bin/sh
# Upgrade rehearsal on a throwaway localnet (P01 §6): the node runs the pre-upgrade binary under
# Cosmovisor, governance passes MsgSoftwareUpgrade "v0.2.0", the old binary halts at the plan
# height and Cosmovisor restarts the node on the new binary, which runs the v0.2.0 handler.
#
#   make -C chain upgrade-test
#
# Env: DEGEND_OLD (built with -tags pre_v0_2_0), DEGEND_NEW, COSMOVISOR (v1.7.x). Needs curl, jq.
# Uses the default localnet ports and a temporary home; UPGRADE_KEEP=1 keeps both afterwards.
# The gov voting period is shortened to 20 s in this test genesis only.
set -eu

SCRIPT_DIR=$(cd "$(dirname "$0")" && pwd)
: "${DEGEND_OLD:?set DEGEND_OLD (make -C chain build-pre-upgrade)}"
: "${DEGEND_NEW:?set DEGEND_NEW (make -C chain build)}"
: "${COSMOVISOR:?set COSMOVISOR (make -C chain tools)}"
for tool in curl jq; do
  command -v "$tool" >/dev/null || { echo "upgrade-test: $tool is required" >&2; exit 1; }
done

UPGRADE_NAME=v0.2.0
VOTING_PERIOD=20s
eval "$("$DEGEND_NEW" identity --network local)"
HOME_DIR=$(mktemp -d "${TMPDIR:-/tmp}/degen-upgrade.XXXXXX")
LOG="$HOME_DIR.log"
RPC=http://127.0.0.1:26657
PID=""

cleanup() {
  if [ -n "$PID" ] && [ "${UPGRADE_KEEP:-0}" != "1" ]; then
    kill "$PID" 2>/dev/null || true
    wait "$PID" 2>/dev/null || true
    pkill -f "$HOME_DIR" 2>/dev/null || true
    rm -rf "$HOME_DIR" "$LOG"
  fi
}
trap cleanup EXIT INT TERM
fail() { echo "upgrade-test: FAIL: $*" >&2; [ -f "$LOG" ] && tail -n 30 "$LOG" >&2; exit 1; }
step() { echo "upgrade-test: $*"; }
cli() { "$DEGEND_NEW" "$@" --home "$HOME_DIR"; }
height() {
  h=$(curl -sf "$RPC/status" 2>/dev/null | jq -r '.result.sync_info.latest_block_height' 2>/dev/null || true)
  case $h in '' | *[!0-9]*) echo 0 ;; *) echo "$h" ;; esac
}
wait_height() { # wait_height <height> <timeout s>
  t=0
  while [ "$(height)" -lt "$1" ]; do
    t=$((t + 1))
    [ "$t" -le "$2" ] || fail "height $1 not reached within $2 s (at $(height))"
    sleep 1
  done
}
tx() { # tx <key> <args…>
  from=$1
  shift
  cli tx "$@" --from "$from" --keyring-backend test --chain-id "$DEGEN_CHAIN_ID" \
  --gas auto --gas-adjustment 1.5 --gas-prices "$DEGEN_MIN_GAS_PRICES" --yes --output json; }
wait_tx() {
  i=0
  while [ "$i" -lt 30 ]; do
    if out=$(cli q tx "$1" --output json 2>/dev/null); then
      [ "$(printf '%s' "$out" | jq -r .code)" = 0 ] || fail "tx $1: $(printf '%s' "$out" | jq -r .raw_log)"
      return 0
    fi
    i=$((i + 1))
    sleep 1
  done
  fail "tx '$1' was not committed"
}

if curl -sf "$RPC/status" >/dev/null 2>&1; then fail "something already listens on $RPC (stop it first)"; fi
"$DEGEND_OLD" version --long | grep -q "build_tags:.*pre_v0_2_0" || fail "$DEGEND_OLD was not built with -tags pre_v0_2_0"

step "localnet with the old binary ($("$DEGEND_OLD" version)) in $HOME_DIR"
LOCALNET_HOME="$HOME_DIR" DEGEND="$DEGEND_OLD" "$SCRIPT_DIR/localnet.sh" init >/dev/null 2>&1
GEN="$HOME_DIR/config/genesis.json"
jq --arg vp "$VOTING_PERIOD" '.app_state.gov.params.voting_period = $vp' "$GEN" >"$GEN.tmp" && mv "$GEN.tmp" "$GEN"

export DAEMON_NAME=degend DAEMON_HOME="$HOME_DIR" DAEMON_RESTART_AFTER_UPGRADE=true \
  DAEMON_ALLOW_DOWNLOAD_BINARIES=false UNSAFE_SKIP_BACKUP=true
"$COSMOVISOR" init "$DEGEND_OLD" >/dev/null 2>&1
"$COSMOVISOR" add-upgrade "$UPGRADE_NAME" "$DEGEND_NEW" >/dev/null 2>&1
[ -x "$HOME_DIR/cosmovisor/upgrades/$UPGRADE_NAME/bin/degend" ] || fail "cosmovisor add-upgrade did not stage the new binary"

"$COSMOVISOR" run start --home "$HOME_DIR" >"$LOG" 2>&1 &
PID=$!
wait_height 3 60
step "chain is running on the old binary (height $(height))"

H=$(($(height) + 40))
GOV=$(cli q auth module-account gov --output json | jq -r '.account.value.address // .account.base_account.address')
DEPOSIT=$(cli q gov params --output json | jq -r '.params.min_deposit[0] | "\(.amount)\(.denom)"')
cat >"$HOME_DIR/proposal.json" <<EOF
{
  "messages": [{
    "@type": "/cosmos.upgrade.v1beta1.MsgSoftwareUpgrade",
    "authority": "$GOV",
    "plan": {"name": "$UPGRADE_NAME", "height": "$H", "info": ""}
  }],
  "deposit": "$DEPOSIT",
  "title": "Upgrade to $UPGRADE_NAME",
  "summary": "Rehearsal of the $UPGRADE_NAME software upgrade (testnet).",
  "metadata": ""
}
EOF
# alice pays the deposit; the validator (all of the stake) votes.
HASH=$(tx alice gov submit-proposal "$HOME_DIR/proposal.json" 2>/dev/null | jq -r .txhash)
wait_tx "$HASH"
ID=$(cli q gov proposals --output json | jq -r '.proposals[-1].id')
step "proposal $ID: upgrade $UPGRADE_NAME at height $H, voting period $VOTING_PERIOD"
HASH=$(tx validator gov vote "$ID" yes 2>/dev/null | jq -r .txhash)
wait_tx "$HASH"

step "waiting for the upgrade height…"
wait_height "$H" 120
wait_height $((H + 3)) 120
STATUS=$(cli q gov proposal "$ID" --output json | jq -r '.proposal.status')
[ "$STATUS" = PROPOSAL_STATUS_PASSED ] || fail "proposal status $STATUS"
grep -q "UPGRADE \"$UPGRADE_NAME\" NEEDED" "$LOG" || fail "the old binary did not halt at the plan height"
APPLIED=$(cli q upgrade applied "$UPGRADE_NAME" --output json | jq -r '.header.height // .height // empty')
[ "$APPLIED" = "$H" ] || fail "upgrade applied at '$APPLIED', want $H"
CURRENT=$(readlink "$HOME_DIR/cosmovisor/current")
case $CURRENT in *"upgrades/$UPGRADE_NAME"*) ;; *) fail "cosmovisor/current → $CURRENT" ;; esac
step "OK: proposal passed, old binary halted at $H, Cosmovisor switched to $CURRENT, handler applied, chain at $(height)"
