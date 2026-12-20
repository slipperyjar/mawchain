#!/usr/bin/env bash
# Add a server: ./add-node.sh <env> <validator|rpc|seed|services> <ip> [name] [--moniker M] [--provider P] [--state-sync] [--user U]
# Appends one line to inventory/<env>/hosts.ini and runs the roles only on the new host (plus the
# monitoring host for its scrape targets). A new validator starts as a full node: fund its operator
# key and send create-validator (RUN_A_VALIDATOR.md). New rpc/seed nodes reach peers.json with the
# next full ./deploy.sh <env>.
# shellcheck source-path=SCRIPTDIR source=scripts/common.sh
source "$(dirname "$0")/scripts/common.sh"

ENV=${1:-}
require_env "$ENV"
ROLE=${2:-}
IP=${3:-}
[ -n "$ROLE" ] && [ -n "$IP" ] || die "usage: ./add-node.sh <env> <validator|rpc|seed|services> <ip> [name] [--moniker M] [--provider P] [--state-sync] [--user U]"
shift 3
case $ROLE in
  validator) GROUP=validators ;;
  rpc | seed | services) GROUP=$ROLE ;;
  *) die "role must be validator, rpc, seed or services" ;;
esac
[[ $IP =~ ^[0-9a-fA-F.:]+$ ]] || die "'$IP' is not an IP address"

NAME=""
if [ $# -gt 0 ] && [[ $1 != --* ]]; then NAME=$1; shift; fi
MONIKER=""
PROVIDER=""
STATE_SYNC=0
BOOTSTRAP_USER=""
while [ $# -gt 0 ]; do
  case $1 in
    --moniker) MONIKER=${2:?}; shift 2 ;;
    --provider) PROVIDER=${2:?}; shift 2 ;;
    --state-sync) STATE_SYNC=1; shift ;;
    --user) BOOTSTRAP_USER=${2:?}; shift 2 ;;
    *) die "unknown option $1" ;;
  esac
done

HOSTS="inventory/$ENV/hosts.ini"
if [ -z "$NAME" ]; then
  n=1
  while grep -qE "^${ROLE}-${n}( |$)" "$HOSTS"; do n=$((n + 1)); done
  NAME="$ROLE-$n"
fi
[[ $NAME =~ ^[a-z0-9][a-z0-9-]*$ ]] || die "host name '$NAME': lowercase letters, digits, dashes"
grep -qE "^${NAME}( |$)" "$HOSTS" && die "$NAME is already in $HOSTS"
grep -qE "ansible_host=${IP//./\\.}( |$)" "$HOSTS" && die "$IP is already in $HOSTS"
grep -qE "^\[$GROUP\]" "$HOSTS" || die "$HOSTS has no [$GROUP] section"

LINE="$NAME ansible_host=$IP"
[ -n "$MONIKER" ] && LINE="$LINE moniker=$MONIKER"
[ -n "$PROVIDER" ] && LINE="$LINE provider=$PROVIDER"
[ "$STATE_SYNC" = 1 ] && LINE="$LINE node_state_sync=true"

# Insert after the last host line of the section.
awk -v group="[$GROUP]" -v line="$LINE" '
  function flush() { if (pending) { print line; pending = 0 } }
  /^\[/ { if (insec) { flush(); insec = 0 } if ($0 == group) { insec = 1; pending = 1 } print; next }
  insec && /^[[:space:]]*$/ { flush(); print; next }
  { print }
  END { if (insec) flush() }
' "$HOSTS" >"$HOSTS.tmp" && mv "$HOSTS.tmp" "$HOSTS"
echo "added to $HOSTS: [$GROUP] $LINE"

if [ -n "$BOOTSTRAP_USER" ]; then
  playbook "$ENV" bootstrap.yml -e "ansible_user=$BOOTSTRAP_USER" --limit "$NAME"
fi
playbook "$ENV" site.yml --limit "$NAME,monitoring"
