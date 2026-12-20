#!/usr/bin/env bash
# Deploy a network: ./deploy.sh <env> [--limit HOSTS] [--bootstrap USER] [--build] [ansible args…]
#   <env>             inventory/<env> (devnet, testnet, e2e)
#   --bootstrap USER  first run on fresh servers: create the admin account as USER (root, ubuntu…)
#   --build           build the genesis release first (make -C chain release VERSION=<degend_version>)
#   --limit HOSTS     only these hosts (ansible --limit)
# Without a genesis yet, the run includes the genesis ceremony (genesis.yml). See SETUP.md.
# shellcheck source-path=SCRIPTDIR source=scripts/common.sh
source "$(dirname "$0")/scripts/common.sh"

ENV=${1:-}
require_env "$ENV"
shift

BOOTSTRAP_USER=""
BUILD=0
ARGS=()
while [ $# -gt 0 ]; do
  case $1 in
    --bootstrap) BOOTSTRAP_USER=${2:?--bootstrap needs a user}; shift 2 ;;
    --build) BUILD=1; shift ;;
    *) ARGS+=("$1"); shift ;;
  esac
done

if [ "$BUILD" = 1 ]; then
  VERSION=$(env_var "$ENV" degend_version)
  [ -n "$VERSION" ] || die "degend_version is not set in inventory/$ENV"
  make -C ../../chain release VERSION="$VERSION"
fi

if [ -n "$BOOTSTRAP_USER" ]; then
  playbook "$ENV" bootstrap.yml -e "ansible_user=$BOOTSTRAP_USER" "${ARGS[@]}"
fi

playbook "$ENV" site.yml "${ARGS[@]}"
