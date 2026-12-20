#!/usr/bin/env bash
# Node installer for external validators and full nodes (P04 §3). Testnet: tokens have no value.
#
#   curl -fsSL https://rpc.<network domain>/install.sh | sudo bash -s -- --moniker my-node [--state-sync] [--docker]
#
# Options:
#   --moniker NAME          node name (required)
#   --network NET           devnet | testnet (default: testnet)
#   --state-sync            start from a recent snapshot instead of block 1 (minutes instead of hours)
#   --docker                run the node with docker compose instead of systemd + Cosmovisor
#   --peers-url URL         peers.json to use (default: https://rpc.<network domain>/peers.json)
#   --external-address A    public host:port announced to peers (default: auto-detected by peers)
#   --image IMAGE           docker image (default: dockerImage of peers.json, tagged with the version)
#   --wait SECONDS          wait for the node to answer and print its sync status (default: 60)
#   --force                 continue when the machine is below the recommended size
#
# What it does: checks the OS (Ubuntu 22.04/24.04), CPU, RAM and disk; installs degend and
# Cosmovisor from the network's peers.json (sha256-checked); runs `degend init`; downloads the
# genesis and checks its sha256; sets seeds, peers and state sync; installs a systemd service (or a
# docker compose project) and prints the sync status and the next steps (faucet → create-validator).
# The node never receives a key from the network: your validator keys are created on this machine.
set -euo pipefail
# shellcheck source-path=SCRIPTDIR

# Network defaults (generated from packages/config/chain.json). The published copy embeds them;
# a checkout reads network.env next to this script.
if [ "${DEGEN_NETWORK_ENV_EMBEDDED:-0}" != 1 ]; then
  _here=$(cd "$(dirname "${BASH_SOURCE[0]:-$0}")" 2>/dev/null && pwd || echo .)
  # shellcheck source=network.env
  [ -f "$_here/network.env" ] && . "$_here/network.env"
fi

MIN_CPUS=4
MIN_RAM_MB=7600 # 8 GB machines report a little less
MIN_DISK_GB=150
TRUST_OFFSET=2000
DEGEN_USER=degen
DEGEN_HOME_DIR=/home/$DEGEN_USER
NODE_HOME=$DEGEN_HOME_DIR/.degen
DOCKER_DIR=/opt/degen-node

MONIKER=""
NETWORK=${DEGEN_DEFAULT_NETWORK:-testnet}
STATE_SYNC=0
USE_DOCKER=0
PEERS_URL=""
EXTERNAL_ADDRESS=""
IMAGE=""
WAIT=60
FORCE=0

log() { printf '\033[1m==>\033[0m %s\n' "$*"; }
warn() { printf '\033[33mwarning:\033[0m %s\n' "$*" >&2; }
die() { printf '\033[31merror:\033[0m %s\n' "$*" >&2; exit 1; }
usage() { sed -n '2,20p' "${BASH_SOURCE[0]:-$0}" 2>/dev/null | sed 's/^# \{0,1\}//' || true; exit "${1:-0}"; }

parse_args() {
  while [ $# -gt 0 ]; do
    case $1 in
      --moniker) MONIKER=${2:-}; shift 2 ;;
      --network) NETWORK=${2:-}; shift 2 ;;
      --state-sync) STATE_SYNC=1; shift ;;
      --docker) USE_DOCKER=1; shift ;;
      --peers-url) PEERS_URL=${2:-}; shift 2 ;;
      --external-address) EXTERNAL_ADDRESS=${2:-}; shift 2 ;;
      --image) IMAGE=${2:-}; shift 2 ;;
      --wait) WAIT=${2:-}; shift 2 ;;
      --force) FORCE=1; shift ;;
      -h | --help) usage 0 ;;
      *) die "unknown option: $1 (see --help)" ;;
    esac
  done
  [ -n "$MONIKER" ] || die "--moniker is required"
  # Monikers are public: printable ASCII only, no quotes or control characters.
  [[ $MONIKER =~ ^[A-Za-z0-9._\ -]{1,64}$ ]] || die "--moniker: 1–64 letters, digits, space, dot, dash, underscore"
  [[ $WAIT =~ ^[0-9]+$ ]] || die "--wait needs seconds"
  case $NETWORK in devnet | testnet) ;; *) die "--network must be devnet or testnet" ;; esac
  local up
  up=$(printf '%s' "$NETWORK" | tr '[:lower:]' '[:upper:]')
  EXPECTED_CHAIN_ID=$(eval "printf '%s' \"\${DEGEN_${up}_CHAIN_ID:-}\"")
  NETWORK_RPC=$(eval "printf '%s' \"\${DEGEN_${up}_RPC:-}\"")
  FAUCET_URL=$(eval "printf '%s' \"\${DEGEN_${up}_FAUCET:-}\"")
  if [ -z "$PEERS_URL" ]; then
    [ -n "$NETWORK_RPC" ] || die "no network defaults: pass --peers-url"
    PEERS_URL="$NETWORK_RPC/peers.json"
  fi
}

check_system() {
  [ "$(id -u)" = 0 ] || die "run as root: curl -fsSL … | sudo bash -s -- --moniker …"
  local id ver
  # shellcheck disable=SC1091
  id=$(. /etc/os-release && printf '%s' "$ID")
  # shellcheck disable=SC1091
  ver=$(. /etc/os-release && printf '%s' "$VERSION_ID")
  case "$id $ver" in
    "ubuntu 22.04" | "ubuntu 24.04") ;;
    *) die "Ubuntu 22.04 or 24.04 required (found $id $ver)" ;;
  esac
  case $(uname -m) in
    x86_64) ARCH=amd64 ;;
    aarch64 | arm64) ARCH=arm64 ;;
    *) die "unsupported CPU architecture $(uname -m)" ;;
  esac
  local cpus ram_mb disk_gb short=()
  cpus=$(nproc)
  ram_mb=$(awk '/MemTotal/ {print int($2 / 1024)}' /proc/meminfo)
  local where=$DEGEN_HOME_DIR
  [ "$USE_DOCKER" = 0 ] || where=$DOCKER_DIR
  while [ ! -d "$where" ]; do where=$(dirname "$where"); done
  disk_gb=$(df -Pk "$where" | awk 'NR == 2 {print int($4 / 1048576)}')
  [ "$cpus" -ge "$MIN_CPUS" ] || short+=("$cpus CPUs (recommended $MIN_CPUS)")
  [ "$ram_mb" -ge "$MIN_RAM_MB" ] || short+=("${ram_mb} MB RAM (recommended 8 GB)")
  [ "$disk_gb" -ge "$MIN_DISK_GB" ] || short+=("${disk_gb} GB free disk (recommended ${MIN_DISK_GB}+ GB NVMe)")
  if [ ${#short[@]} -gt 0 ]; then
    for s in "${short[@]}"; do warn "machine is small: $s"; done
    [ "$FORCE" = 1 ] || die "below the recommended size; --force continues anyway"
  fi
  log "system: Ubuntu $ver, $ARCH, $cpus CPUs, ${ram_mb} MB RAM, ${disk_gb} GB free"
}

install_deps() {
  local pkgs=(curl jq ca-certificates tar)
  [ "$USE_DOCKER" = 1 ] && pkgs+=(docker.io docker-compose-v2)
  local missing=()
  for p in "${pkgs[@]}"; do dpkg -s "$p" >/dev/null 2>&1 || missing+=("$p"); done
  if [ ${#missing[@]} -gt 0 ]; then
    log "installing ${missing[*]}"
    DEBIAN_FRONTEND=noninteractive apt-get update -qq
    DEBIAN_FRONTEND=noninteractive apt-get install -y -qq "${missing[@]}" >/dev/null
  fi
  [ "$USE_DOCKER" = 0 ] || systemctl enable --now docker >/dev/null
}

fetch_peers() {
  log "network: $PEERS_URL"
  PEERS=$(curl -fsSL --max-time 30 "$PEERS_URL") || die "cannot download $PEERS_URL"
  [ "$(jq -r .schemaVersion <<<"$PEERS")" = 1 ] || die "peers.json schemaVersion is not 1"
  CHAIN_ID=$(jq -r .chainId <<<"$PEERS")
  if [ -n "$EXPECTED_CHAIN_ID" ] && [ "$CHAIN_ID" != "$EXPECTED_CHAIN_ID" ]; then
    die "peers.json is for $CHAIN_ID, expected $EXPECTED_CHAIN_ID ($NETWORK)"
  fi
  RPC=$(jq -r '.endpoints.rpc[0]' <<<"$PEERS")
  SEEDS=$(jq -r '.seeds | join(",")' <<<"$PEERS")
  PERSISTENT=$(jq -r '.persistentPeers | join(",")' <<<"$PEERS")
  if [ "$STATE_SYNC" = 1 ] && [ "$(jq -r .stateSync.enabled <<<"$PEERS")" != true ]; then
    die "this network serves no state-sync snapshots: install without --state-sync"
  fi
  log "chain $CHAIN_ID, RPC $RPC"
}

# download <url> <sha256> <dest>
download() {
  curl -fsSL --max-time 600 -o "$3.part" "$1" || die "download failed: $1"
  local got
  got=$(sha256sum "$3.part" | awk '{print $1}')
  [ "$got" = "$2" ] || { rm -f "$3.part"; die "sha256 mismatch for $1 (got $got, want $2)"; }
  mv "$3.part" "$3"
}

# asset <json object with assets> → "url sha256" for linux/$ARCH
asset() {
  jq -r --arg p "linux/$ARCH" '.assets[$p] | if . == null then empty else "\(.url) \(.sha256)" end' <<<"$1"
}

choose_binaries() {
  local running
  running=$(curl -fsSL --max-time 15 "$RPC/abci_info" | jq -r '.result.response.version') || die "cannot reach $RPC"
  if [ "$STATE_SYNC" = 1 ]; then
    # State sync restores the newest snapshot, a multiple of snapshotInterval below the tip. Start
    # with the binary of that height and stage every later upgrade: right after an upgrade the
    # newest snapshot can still be older than the upgrade height, and Cosmovisor then switches
    # binaries when the replay reaches it.
    local latest interval snap
    latest=$(curl -fsSL --max-time 15 "$RPC/status" | jq -r .result.sync_info.latest_block_height) || die "cannot reach $RPC"
    interval=$(jq -r '.stateSync.snapshotInterval // 0' <<<"$PEERS")
    snap=$latest
    if [ "$interval" -gt 0 ]; then snap=$(((latest - 2) / interval * interval)); fi
    if [ "$snap" -lt 1 ]; then snap=1; fi
    START=$(jq -c --argjson h "$snap" '[.binaries[] | select(.height <= $h)] | last // .binaries[0]' <<<"$PEERS")
    STAGE=$(jq -c --argjson h "$snap" '[.binaries[] | select(.height > $h)]' <<<"$PEERS")
  else
    START=$(jq -c '.binaries[0]' <<<"$PEERS")
    STAGE=$(jq -c '.binaries[1:]' <<<"$PEERS")
  fi
  if [ "$USE_DOCKER" = 0 ] && [ -z "$(asset "$START")" ]; then die "no linux/$ARCH binary in peers.json"; fi
  log "network runs $running; node starts with $(jq -r .version <<<"$START")"
}

config_set() { # config_set <file> <key> <value> (degend config set on the node home)
  local out
  out=$(node_cli config set "$1" "$2" "$3" --skip-validate 2>&1) || die "degend config set $1 $2 failed: $out"
}

# Trusted block for state sync: the network's own trust point in peers.json (refreshed every few
# minutes by the RPC servers), otherwise a block TRUST_OFFSET below the tip, read from the RPC.
trust_point() {
  local latest height hash
  height=$(jq -r '.stateSync.trustHeight // 0' <<<"$PEERS")
  hash=$(jq -r '.stateSync.trustHash // ""' <<<"$PEERS")
  if [ "$height" -gt 0 ] && [ -n "$hash" ]; then
    TRUST_HEIGHT=$height
    TRUST_HASH=$hash
    return
  fi
  latest=$(curl -fsSL --max-time 15 "$RPC/block" | jq -r .result.block.header.height)
  height=$((latest - TRUST_OFFSET))
  [ "$height" -ge 1 ] || die "the chain is only $latest blocks high: state sync needs more, install without --state-sync"
  hash=$(curl -fsSL --max-time 15 "$RPC/block?height=$height" | jq -r .result.block_id.hash)
  TRUST_HEIGHT=$height
  TRUST_HASH=$hash
}

configure_node() {
  log "degend init $MONIKER ($CHAIN_ID)"
  if [ -f "$DATA_DIR/config/node_key.json" ]; then
    warn "$DATA_DIR is already initialised: keeping its keys"
  else
    local out
    out=$(node_cli init "$MONIKER" --chain-id "$CHAIN_ID" 2>&1) || die "degend init failed: $out"
  fi
  local url sha
  url=$(jq -r .genesis.url <<<"$PEERS")
  sha=$(jq -r .genesis.sha256 <<<"$PEERS")
  download "$url" "$sha" "$DATA_DIR/config/genesis.json"
  chown "$OWNER" "$DATA_DIR/config/genesis.json"
  log "genesis sha256 $sha"

  config_set config p2p.seeds "$SEEDS"
  config_set config p2p.persistent_peers "$PERSISTENT"
  [ -z "$EXTERNAL_ADDRESS" ] || config_set config p2p.external_address "$EXTERNAL_ADDRESS"
  config_set config moniker "$MONIKER"
  if [ "$USE_DOCKER" = 1 ]; then
    config_set config rpc.laddr "tcp://0.0.0.0:26657"
  fi
  if [ "$STATE_SYNC" = 1 ]; then
    trust_point
    config_set config statesync.enable true
    config_set config statesync.rpc_servers "$(jq -r '.stateSync.rpcServers | join(",")' <<<"$PEERS")"
    config_set config statesync.trust_height "$TRUST_HEIGHT"
    config_set config statesync.trust_hash "$TRUST_HASH"
    config_set config statesync.trust_period "$(jq -r '.stateSync.trustPeriod // "16h0m0s"' <<<"$PEERS")"
    log "state sync from height $TRUST_HEIGHT ($TRUST_HASH)"
  fi
  config_set client chain-id "$CHAIN_ID"
}

install_native() {
  id "$DEGEN_USER" >/dev/null 2>&1 || useradd --system --create-home --home-dir "$DEGEN_HOME_DIR" --shell /bin/bash "$DEGEN_USER"
  mkdir -p "$DEGEN_HOME_DIR"
  chown "$DEGEN_USER:$DEGEN_USER" "$DEGEN_HOME_DIR"
  DATA_DIR=$NODE_HOME
  OWNER="$DEGEN_USER:$DEGEN_USER"
  local tmp=$TMP_DIR

  # Cosmovisor
  local cv url sha
  cv=$(jq -c .cosmovisor <<<"$PEERS")
  read -r url sha <<<"$(asset "$cv")"
  [ -n "$url" ] || die "no Cosmovisor for linux/$ARCH in peers.json"
  download "$url" "$sha" "$tmp/cosmovisor.tar.gz"
  tar -xzf "$tmp/cosmovisor.tar.gz" -C "$tmp" cosmovisor
  install -m 0755 "$tmp/cosmovisor" /usr/local/bin/cosmovisor

  # degend: the start binary + (without state sync) every later upgrade
  local dir
  if [ "$(jq -r .name <<<"$START")" = genesis ]; then dir=genesis; else dir="upgrades/$(jq -r .name <<<"$START")"; fi
  mkdir -p "$NODE_HOME/cosmovisor/$dir/bin"
  read -r url sha <<<"$(asset "$START")"
  download "$url" "$sha" "$NODE_HOME/cosmovisor/$dir/bin/degend"
  chmod 0755 "$NODE_HOME/cosmovisor/$dir/bin/degend"
  [ -e "$NODE_HOME/cosmovisor/current" ] || ln -s "$NODE_HOME/cosmovisor/$dir" "$NODE_HOME/cosmovisor/current"
  local n
  for n in $(jq -r '.[].name' <<<"$STAGE"); do
    read -r url sha <<<"$(asset "$(jq -c --arg n "$n" '.[] | select(.name == $n)' <<<"$STAGE")")"
    [ -n "$url" ] || die "no linux/$ARCH binary for upgrade $n"
    mkdir -p "$NODE_HOME/cosmovisor/upgrades/$n/bin"
    download "$url" "$sha" "$NODE_HOME/cosmovisor/upgrades/$n/bin/degend"
    chmod 0755 "$NODE_HOME/cosmovisor/upgrades/$n/bin/degend"
    log "staged upgrade $n"
  done
  ln -sfn "$NODE_HOME/cosmovisor/current/bin/degend" /usr/local/bin/degend
  chown -R "$OWNER" "$NODE_HOME"
  chmod 0750 "$DEGEN_HOME_DIR" "$NODE_HOME"

  node_cli() { runuser -u "$DEGEN_USER" -- /usr/local/bin/degend "$@" --home "$NODE_HOME"; }
  configure_node

  cat >/etc/systemd/system/degend.service <<EOF
[Unit]
Description=Degen node $CHAIN_ID (testnet, tokens have no value)
After=network-online.target
Wants=network-online.target

[Service]
User=$DEGEN_USER
Group=$DEGEN_USER
Environment=DAEMON_NAME=degend
Environment=DAEMON_HOME=$NODE_HOME
Environment=DAEMON_ALLOW_DOWNLOAD_BINARIES=false
Environment=DAEMON_RESTART_AFTER_UPGRADE=true
Environment=UNSAFE_SKIP_BACKUP=true
ExecStart=/usr/local/bin/cosmovisor run start --home $NODE_HOME
Restart=always
RestartSec=5
LimitNOFILE=65535
NoNewPrivileges=true

[Install]
WantedBy=multi-user.target
EOF
  systemctl daemon-reload
  systemctl enable --now degend >/dev/null 2>&1
  log "systemd service degend started (logs: journalctl -fu degend)"
}

install_docker() {
  if [ -z "$IMAGE" ]; then
    local repo
    repo=$(jq -r '.dockerImage // empty' <<<"$PEERS")
    [ -n "$repo" ] || die "peers.json has no dockerImage: pass --image"
    IMAGE="$repo:$(jq -r .version <<<"$START")"
  fi
  mkdir -p "$DOCKER_DIR/data"
  chown 1000:1000 "$DOCKER_DIR/data"
  DATA_DIR=$DOCKER_DIR/data
  OWNER=1000:1000
  docker pull -q "$IMAGE" >/dev/null || die "cannot pull $IMAGE"
  node_cli() { docker run --rm -u 1000:1000 -v "$DATA_DIR:/home/degen/.degen" --entrypoint degend "$IMAGE" "$@" --home /home/degen/.degen; }
  configure_node
  write_compose "$DOCKER_DIR/docker-compose.validator.yml"
  cat >"$DOCKER_DIR/.env" <<EOF
DEGEND_IMAGE=$IMAGE
DEGEN_DATA_DIR=$DATA_DIR
EOF
  docker compose -f "$DOCKER_DIR/docker-compose.validator.yml" --env-file "$DOCKER_DIR/.env" up -d
  log "docker compose project in $DOCKER_DIR started (logs: docker compose -f $DOCKER_DIR/docker-compose.validator.yml logs -f)"
}

# Same content as infra/public/docker-compose.validator.yml (a test keeps them equal).
write_compose() {
  cat >"$1" <<'EOF'
# One-command node with docker (P04 §3): p2p public, RPC on 127.0.0.1 only.
#   DEGEND_IMAGE=ghcr.io/<owner>/degend:vX.Y.Z DEGEN_DATA_DIR=./data docker compose -f docker-compose.validator.yml up -d
# The data folder must be initialised first (install.sh --docker does it). Upgrades: change the image
# tag to the new version at the upgrade height and run `up -d` again (no Cosmovisor in docker).
name: degen-node
services:
  degend:
    image: ${DEGEND_IMAGE:?set DEGEND_IMAGE}
    command: ['start', '--home', '/home/degen/.degen']
    restart: unless-stopped
    stop_grace_period: 30s
    ports:
      - '26656:26656'
      - '127.0.0.1:26657:26657'
    volumes:
      - ${DEGEN_DATA_DIR:-./data}:/home/degen/.degen
    ulimits:
      nofile: { soft: 65535, hard: 65535 }
    logging:
      driver: json-file
      options: { max-size: 50m, max-file: '3' }
EOF
}

report() {
  local status="" t=0
  while [ "$t" -lt "$WAIT" ]; do
    if status=$(curl -fsS --max-time 3 http://127.0.0.1:26657/status 2>/dev/null); then break; fi
    sleep 3
    t=$((t + 3))
  done
  echo
  if [ -n "$status" ]; then
    log "node $(jq -r .result.node_info.id <<<"$status") at height $(jq -r .result.sync_info.latest_block_height <<<"$status"), catching_up=$(jq -r .result.sync_info.catching_up <<<"$status")"
  else
    warn "the node does not answer on 127.0.0.1:26657 yet (state sync can take a few minutes)"
  fi
  local cli="degend"
  [ "$USE_DOCKER" = 0 ] && cli="sudo -u $DEGEN_USER degend --home $NODE_HOME"
  [ "$USE_DOCKER" = 1 ] && cli="docker compose -f $DOCKER_DIR/docker-compose.validator.yml exec degend degend --home /home/degen/.degen"
  cat <<EOF

Next steps (testnet, tokens have no value):
  1. Wait until catching_up=false:   curl -s localhost:26657/status | jq .result.sync_info
  2. Create your operator key ON THIS MACHINE and back up the mnemonic offline:
       $cli keys add operator --keyring-backend file
  3. Get test DEGEN for it:          ${FAUCET_URL:-the network faucet}
  4. Become a validator:
       $cli comet show-validator     # consensus pubkey for validator.json
       $cli tx staking create-validator validator.json --from operator --keyring-backend file \\
         --chain-id $CHAIN_ID --gas auto --gas-adjustment 1.5 --gas-prices ${DEGEN_MIN_GAS_PRICES:-<min gas price>}
     (validator.json fields: docs page "Run a validator")
  5. Back up $([ "$USE_DOCKER" = 1 ] && echo "$DOCKER_DIR/data" || echo "$NODE_HOME")/config/priv_validator_key.json offline.
     NEVER run the same priv_validator_key.json on two machines: that is a double sign,
     the validator is slashed and tombstoned for good.
EOF
}

main() {
  TMP_DIR=$(mktemp -d)
  trap 'rm -rf "$TMP_DIR"' EXIT
  parse_args "$@"
  check_system
  install_deps
  fetch_peers
  choose_binaries
  if [ "$USE_DOCKER" = 1 ]; then
    if [ "$(jq length <<<"$STAGE")" -gt 0 ]; then
      warn "docker mode has no Cosmovisor: switch DEGEND_IMAGE in $DOCKER_DIR/.env at each upgrade height ($(jq -r 'map("\(.version)@\(.height)") | join(", ")' <<<"$STAGE")) and run docker compose up -d"
    fi
    install_docker
  else
    install_native
  fi
  report
}

main "$@"
