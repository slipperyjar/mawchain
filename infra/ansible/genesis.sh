#!/usr/bin/env bash
# Genesis ceremony: ./genesis.sh <env> [--reset] [--yes-reset CHAIN_ID] [ansible args…]
#   (no flag)   create the network: installs what is missing and runs the ceremony
#               (fails if artifacts/<env>/genesis.json already exists)
#   --reset     new network on the same servers: stops every node and wipes chain data
#               (keys, configs and binaries stay), then runs the ceremony. Asks for the chain id.
#   --yes-reset CHAIN_ID   same without the prompt (automation, test networks)
# shellcheck source-path=SCRIPTDIR source=scripts/common.sh
source "$(dirname "$0")/scripts/common.sh"

ENV=${1:-}
require_env "$ENV"
shift

RESET=0
CONFIRM=""
ARGS=()
while [ $# -gt 0 ]; do
  case $1 in
    --reset) RESET=1; shift ;;
    --yes-reset) RESET=1; CONFIRM=${2:?--yes-reset needs the chain id}; shift 2 ;;
    *) ARGS+=("$1"); shift ;;
  esac
done

if [ "$RESET" = 1 ]; then
  CHAIN_ID=$(env_var "$ENV" degen_chain_id)
  if [ -z "$CONFIRM" ]; then
    echo "This wipes the chain data of every node of '$ENV' ($CHAIN_ID). Keys stay."
    read -r -p "Type the chain id to continue: " CONFIRM
  fi
  [ "$CONFIRM" = "$CHAIN_ID" ] || die "confirmation '$CONFIRM' does not match $CHAIN_ID"
  playbook "$ENV" reset.yml -e genesis_reset_confirm="$CONFIRM" "${ARGS[@]}"
fi

playbook "$ENV" site.yml -e genesis_required=true "${ARGS[@]}"
