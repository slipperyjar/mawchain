#!/usr/bin/env bash
# Software upgrade: ./upgrade.sh <env> <version> <height|+blocks> [--name NAME] [--propose] [--vote] [ansible args…]
#   version     release vX.Y.Z (chain/build/release, url or image, like degend_version)
#   height      absolute upgrade height, or +N blocks from now
#   --name      upgrade plan name (default: the version, 01 §15)
#   --propose   submit MsgSoftwareUpgrade from the first validator (deposit split between validators)
#   --vote      every validator adds its deposit share and votes yes
# Stages the binary in cosmovisor/upgrades/<name>/bin on every node, checks readiness, records the
# upgrade in inventory/<env>/group_vars/all/upgrades.yml and republishes peers.json.
# shellcheck source-path=SCRIPTDIR source=scripts/common.sh
source "$(dirname "$0")/scripts/common.sh"

ENV=${1:-}
require_env "$ENV"
VERSION=${2:-}
HEIGHT=${3:-}
[ -n "$VERSION" ] && [ -n "$HEIGHT" ] || die "usage: ./upgrade.sh <env> <version> <height|+blocks> [--name NAME] [--propose] [--vote]"
shift 3

EXTRA=(-e "upgrade_version=$VERSION" -e "upgrade_height=$HEIGHT")
ARGS=()
while [ $# -gt 0 ]; do
  case $1 in
    --name) EXTRA+=(-e "upgrade_name=${2:?--name needs a value}"); shift 2 ;;
    --propose) EXTRA+=(-e upgrade_propose=true); shift ;;
    --vote) EXTRA+=(-e upgrade_vote=true); shift ;;
    *) ARGS+=("$1"); shift ;;
  esac
done

playbook "$ENV" upgrade.yml "${EXTRA[@]}" "${ARGS[@]}"
