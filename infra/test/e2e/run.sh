#!/usr/bin/env bash
# P04 rehearsal without servers: docker containers with systemd + sshd play the "fresh VPS" of the
# devnet topology (4 validators, 2 RPC, 1 seed, 2 service servers), and the real playbooks run on
# them through SSH. Test only: fixed public mnemonics, a throwaway TLS CA, a mock Telegram.
#
#   infra/test/e2e/run.sh all        # prepare → up → deploy → check → alert → upgrade → join → scan
#   infra/test/e2e/run.sh <step>…    # prepare | up | deploy | check | alert | upgrade | join | scan | down
#
# Needs: docker (privileged containers), ansible (infra/ansible/requirements.txt), go (chain build),
# openssl, ssh-keygen, curl, jq, nmap. Work files: infra/test/e2e/.work (gitignored).
# Env: E2E_EXTRA_CA=<pem bundle> trusts an egress proxy inside the containers;
#      E2E_UBUNTU_IMAGE overrides the base image (default mirror.gcr.io/library/ubuntu:24.04).
set -euo pipefail

HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
REPO=$(cd "$HERE/../../.." && pwd)
ANSIBLE=$REPO/infra/ansible
WORK=$HERE/.work
ENV_NAME=e2e
NET=degen-e2e
SUBNET=172.30.0.0/24
IMAGE=degen-e2e-vps:latest
GENESIS_VERSION=v0.1.0
UPGRADE_VERSION=v0.2.0
MOCK_IP=172.30.0.250
JOIN_IP=172.30.0.51
# name:ip:dind (dind=1 → docker runs inside, needs its own /var/lib/docker volume)
SERVERS=(
  val-1:172.30.0.11:0 val-2:172.30.0.12:0 val-3:172.30.0.13:0 val-4:172.30.0.14:0
  rpc-1:172.30.0.21:0 rpc-2:172.30.0.22:0 seed-1:172.30.0.31:0
  services-1:172.30.0.41:1 services-2:172.30.0.42:1
)
RPC_PROXY_IP=172.30.0.21

log() { printf '\033[1m[e2e %s]\033[0m %s\n' "$(date +%H:%M:%S)" "$*"; }
ok() { printf '\033[32m  ✓\033[0m %s\n' "$*"; }
die() { printf '\033[31m[e2e] FAIL:\033[0m %s\n' "$*" >&2; exit 1; }

network_hosts() { # rpc/rest/grpc host names of the devnet (generated from chain.json)
  python3 - "$ANSIBLE/group_vars/all/zz_chain.yml" <<'EOF'
import sys, yaml
n = yaml.safe_load(open(sys.argv[1]))["degen_networks"]["devnet"]
print(n["rpc_host"], n["rest_host"], n["grpc_host"], n["chain_id"])
EOF
}
read -r RPC_HOST REST_HOST GRPC_HOST CHAIN_ID < <(network_hosts)
RPC_URL=https://$RPC_HOST

c_exec() { docker exec "$@"; }
rpc() { # rpc <path>: CometBFT RPC through the TLS proxy, as an outside client sees it
  curl --noproxy '*' -fsS --max-time 10 --cacert "$WORK/tls/ca.crt" --resolve "$RPC_HOST:443:$RPC_PROXY_IP" "$RPC_URL$1"
}
height() { rpc /status 2>/dev/null | jq -r '.result.sync_info.latest_block_height' 2>/dev/null || echo 0; }
node_height() { # node_height <container>: height reported by the node itself
  c_exec "$1" curl --noproxy '*' -fsS --max-time 5 http://127.0.0.1:26657/status 2>/dev/null | jq -r .result.sync_info.latest_block_height 2>/dev/null || echo 0
}
height_at_least() { [ "$(height)" -ge "$1" ]; }
near_tip() { # near_tip <container>: the node is at most 3 blocks behind the public RPC
  local n
  n=$(node_height "$1")
  [ $(($(height) - n)) -le 3 ]
}
synced() { # synced <container>: the node reports catching_up=false
  [ "$(c_exec "$1" curl --noproxy '*' -fsS --max-time 5 http://127.0.0.1:26657/status 2>/dev/null | jq -r .result.sync_info.catching_up 2>/dev/null)" = false ]
}
booted() { # booted <container>: systemd finished starting (degraded counts: no cloud units here)
  case $(c_exec "$1" systemctl is-system-running 2>/dev/null) in running | degraded) return 0 ;; *) return 1 ;; esac
}
targets_up() { # every Prometheus target of the monitoring host is up
  c_exec services-2 curl --noproxy '*' -fsS --max-time 5 http://127.0.0.1:9090/api/v1/targets |
    jq -e '(.data.activeTargets | length) > 0 and ([.data.activeTargets[] | select(.health != "up")] | length == 0)'
}
wait_for() { # wait_for <seconds> <description> <command…> (a command or a function of this script)
  local limit=$1 what=$2 t=0
  shift 2
  until "$@" >/dev/null 2>&1; do
    t=$((t + 3))
    [ "$t" -le "$limit" ] || die "$what: not within ${limit}s"
    sleep 3
  done
}

# ---------------------------------------------------------------------------------------------
step_prepare() {
  log "prepare: release binaries, SSH key, TLS CA, genesis addresses, vault"
  mkdir -p "$WORK/release" "$WORK/tls" "$WORK/telegram" "$WORK/image/ca"
  if [ ! -x "$WORK/release/degend-$GENESIS_VERSION-linux-amd64" ]; then
    # The genesis binary plays the old version: built without the v0.2.0 upgrade handler (P01).
    make -C "$REPO/chain" release VERSION="$GENESIS_VERSION" BUILD_TAGS="netgo pre_v0_2_0" \
      RELEASE_ARCHES=amd64 RELEASE_DIR="$WORK/release"
  fi
  if [ ! -x "$WORK/release/degend-$UPGRADE_VERSION-linux-amd64" ]; then
    make -C "$REPO/chain" release VERSION="$UPGRADE_VERSION" RELEASE_ARCHES=amd64 RELEASE_DIR="$WORK/release"
  fi
  (cd "$WORK/release" && sha256sum degend-*-linux-* >SHA256SUMS)
  ok "release: $(cd "$WORK/release" && printf '%s ' degend-*)"

  [ -f "$WORK/id_ed25519" ] || ssh-keygen -q -t ed25519 -N '' -C degen-e2e -f "$WORK/id_ed25519"

  if [ ! -f "$WORK/tls/proxy.crt" ]; then
    openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -days 30 \
      -subj "/CN=Degen e2e test CA (throwaway)" -keyout "$WORK/tls/ca.key" -out "$WORK/tls/ca.crt" 2>/dev/null
    openssl req -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -subj "/CN=$RPC_HOST" \
      -keyout "$WORK/tls/proxy.key" -out "$WORK/tls/proxy.csr" 2>/dev/null
    printf 'subjectAltName=DNS:%s,DNS:%s,DNS:%s\nextendedKeyUsage=serverAuth\n' "$RPC_HOST" "$REST_HOST" "$GRPC_HOST" >"$WORK/tls/ext.cnf"
    openssl x509 -req -in "$WORK/tls/proxy.csr" -CA "$WORK/tls/ca.crt" -CAkey "$WORK/tls/ca.key" -CAcreateserial \
      -days 30 -extfile "$WORK/tls/ext.cnf" -out "$WORK/tls/proxy.crt" 2>/dev/null
  fi
  ok "TLS certificate for $RPC_HOST, $REST_HOST, $GRPC_HOST"

  # Named genesis accounts from the public TEST mnemonics (keys never go to the servers).
  local bin="$WORK/release/degend-$UPGRADE_VERSION-linux-amd64" kh
  kh=$(mktemp -d)
  # shellcheck disable=SC1091
  . "$REPO/chain/scripts/genesis/test-mnemonics.env"
  {
    echo "# Written by infra/test/e2e/run.sh from chain/scripts/genesis/test-mnemonics.env. TEST ONLY."
    echo "genesis_addresses:"
    for pair in faucet:"$MNEMONIC_FAUCET" treasury-op:"$MNEMONIC_TREASURY_OP" alice:"$MNEMONIC_ALICE" bob:"$MNEMONIC_BOB"; do
      local name=${pair%%:*} mnemonic=${pair#*:}
      printf '%s\n' "$mnemonic" | "$bin" keys add "$name" --recover --keyring-backend test --home "$kh" >/dev/null 2>&1
      echo "  $name: $("$bin" keys show "$name" -a --keyring-backend test --home "$kh")"
    done
  } >"$ANSIBLE/inventory/$ENV_NAME/group_vars/all/zz_local_addresses.yml"
  rm -rf "$kh"
  ok "genesis addresses → inventory/$ENV_NAME/group_vars/all/zz_local_addresses.yml"

  cat >"$ANSIBLE/inventory/$ENV_NAME/group_vars/all/vault.yml" <<'EOF'
# Written by infra/test/e2e/run.sh. TEST VALUES ONLY: this inventory runs on local containers.
vault_keyring_passphrase: e2e-keyring-passphrase
vault_telegram_bot_token: "123456:e2e-test-token"
vault_grafana_admin_password: e2e-grafana-admin
vault_postgres_password: e2e-postgres-password-16
vault_services_env: {}
EOF
  cp "$HERE/Dockerfile" "$WORK/image/Dockerfile"
  rm -f "$WORK/image/ca/"*.crt
  cp "$WORK/tls/ca.crt" "$WORK/image/ca/degen-e2e-ca.crt"
  [ -z "${E2E_EXTRA_CA:-}" ] || cp "$E2E_EXTRA_CA" "$WORK/image/ca/extra.crt"
}

# ---------------------------------------------------------------------------------------------
start_server() { # start_server <name> <ip> <dind>
  local name=$1 ip=$2 dind=$3
  local -a extra=()
  if [ "$dind" = 1 ]; then
    extra+=(-v "degen-e2e-$name-docker:/var/lib/docker" -v "degen-e2e-$name-containerd:/var/lib/containerd")
  fi
  docker run -d --name "$name" --hostname "$name" --network "$NET" --ip "$ip" \
    --privileged --cgroupns=host -v /sys/fs/cgroup:/sys/fs/cgroup:rw --tmpfs /run --tmpfs /run/lock \
    --add-host "$RPC_HOST:$RPC_PROXY_IP" --add-host "$REST_HOST:$RPC_PROXY_IP" --add-host "$GRPC_HOST:$RPC_PROXY_IP" \
    --label degen-e2e=1 "${extra[@]}" "$IMAGE" >/dev/null
  docker cp "$WORK/id_ed25519.pub" "$name:/root/.ssh/authorized_keys"
  c_exec "$name" sh -c 'chown root:root /root/.ssh/authorized_keys && chmod 600 /root/.ssh/authorized_keys'
}

step_up() {
  log "up: image, network, ${#SERVERS[@]} servers, Telegram mock"
  docker build -q --build-arg UBUNTU_IMAGE="${E2E_UBUNTU_IMAGE:-mirror.gcr.io/library/ubuntu:24.04}" \
    -t "$IMAGE" "$WORK/image" >/dev/null
  docker network inspect "$NET" >/dev/null 2>&1 || docker network create --subnet "$SUBNET" "$NET" >/dev/null
  local s
  for s in "${SERVERS[@]}"; do
    IFS=: read -r name ip dind <<<"$s"
    docker inspect "$name" >/dev/null 2>&1 || start_server "$name" "$ip" "$dind"
  done
  if ! docker inspect tg-mock >/dev/null 2>&1; then
    docker run -d --name tg-mock --network "$NET" --ip "$MOCK_IP" --label degen-e2e=1 \
      -v "$HERE/telegram-mock.py:/mock.py:ro" -v "$WORK/telegram:/data" --entrypoint python3 "$IMAGE" -u /mock.py >/dev/null
  fi
  for s in "${SERVERS[@]}"; do
    IFS=: read -r name ip dind <<<"$s"
    wait_for 60 "sshd on $name" timeout 3 bash -c "exec 3<>/dev/tcp/$ip/22"
  done
  ok "servers answer on SSH"
}

# ---------------------------------------------------------------------------------------------
step_deploy() {
  log "deploy: ./deploy.sh $ENV_NAME --bootstrap root (bootstrap, base, nodes, genesis ceremony, proxies, services, monitoring)"
  local t0=$SECONDS bootstrap=(--bootstrap root) first=${SERVERS[0]#*:}
  # A repeated run: the admin account exists and root login is already disabled.
  if ssh -q -o BatchMode=yes -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o ConnectTimeout=5 \
    -i "$WORK/id_ed25519" "degenops@${first%%:*}" true 2>/dev/null; then
    bootstrap=()
  fi
  (cd "$ANSIBLE" && ANSIBLE_FORKS=10 ./deploy.sh "$ENV_NAME" "${bootstrap[@]}")
  ok "deploy finished in $(((SECONDS - t0) / 60)) min $(((SECONDS - t0) % 60)) s"
}

# ---------------------------------------------------------------------------------------------
step_check() {
  log "check: blocks, genesis, endpoints, limits, monitoring"
  local h1 h2
  h1=$(height)
  sleep 5
  h2=$(height)
  [ "$h2" -gt "$h1" ] || die "the chain does not produce blocks ($h1 → $h2)"
  ok "blocks: $h1 → $h2 in 5 s"

  local want got name
  want=$(sha256sum "$ANSIBLE/artifacts/$ENV_NAME/genesis.json" | awk '{print $1}')
  for s in "${SERVERS[@]}"; do
    name=${s%%:*}
    case $name in services-*) continue ;; esac
    got=$(c_exec "$name" sha256sum /home/degen/.degen/config/genesis.json | awk '{print $1}')
    [ "$got" = "$want" ] || die "$name genesis sha256 $got != $want"
  done
  ok "genesis sha256 $want on every node"

  local vals
  vals=$(rpc '/validators' | jq -r '.result.total')
  [ "$vals" = 4 ] || die "expected 4 validators, got $vals"
  ok "4 validators in the active set"

  # peers.json: schema, chain id, trust point, files it points to
  local peers
  peers=$(rpc /peers.json)
  printf '%s' "$peers" >"$WORK/peers.json"
  python3 -c 'import json, sys, jsonschema; jsonschema.Draft202012Validator(json.load(open(sys.argv[1]))).validate(json.load(open(sys.argv[2])))' \
    "$REPO/infra/public/peers.schema.json" "$WORK/peers.json" || die "peers.json does not match the schema"
  [ "$(jq -r .chainId <<<"$peers")" = "$CHAIN_ID" ] || die "peers.json chainId"
  [ "$(jq -r .genesis.sha256 <<<"$peers")" = "$want" ] || die "peers.json genesis sha256"
  got=$(rpc /genesis.json | sha256sum | awk '{print $1}')
  [ "$got" = "$want" ] || die "published genesis.json sha256 $got"
  jq -e '.persistentPeers | length == 2' <<<"$peers" >/dev/null || die "persistentPeers should list the 2 RPC nodes only"
  local val_ids
  val_ids=$(for i in 1 2 3 4; do c_exec "val-$i" runuser -u degen -- /usr/local/bin/degend comet show-node-id --home /home/degen/.degen; done)
  for id in $val_ids; do
    ! grep -q "$id" <<<"$peers" || die "validator node id $id leaks in peers.json"
  done
  ok "peers.json valid, genesis matches, validators hidden"

  rpc /install.sh >"$WORK/install.published.sh"
  head -n 5 "$WORK/install.published.sh" | grep -q "network defaults" || die "install.sh is published without network defaults"
  bash -n "$WORK/install.published.sh" || die "published install.sh has a syntax error"
  tail -n 1 "$WORK/install.published.sh" | grep -qx 'main "$@"' || die "published install.sh is cut short"
  ok "install.sh published with embedded network defaults ($(wc -l <"$WORK/install.published.sh") lines)"

  # endpoints through TLS
  local code
  code=$(curl --noproxy '*' -s -o /dev/null -w '%{http_code}' --cacert "$WORK/tls/ca.crt" --resolve "$REST_HOST:443:$RPC_PROXY_IP" \
    "https://$REST_HOST/cosmos/base/tendermint/v1beta1/node_info")
  [ "$code" = 200 ] || die "REST node_info answered $code"
  code=$(curl --noproxy '*' -s -o /dev/null -w '%{http_code}' --http2 --cacert "$WORK/tls/ca.crt" --resolve "$GRPC_HOST:443:$RPC_PROXY_IP" \
    -H 'content-type: application/grpc' -H 'te: trailers' -X POST --data-binary '' \
    "https://$GRPC_HOST/cosmos.base.tendermint.v1beta1.Service/GetNodeInfo")
  [ "$code" = 200 ] || die "gRPC through the proxy answered HTTP $code"
  code=$(curl --noproxy '*' -s -o /dev/null -w '%{http_code}' --cacert "$WORK/tls/ca.crt" --resolve "$RPC_HOST:443:$RPC_PROXY_IP" "$RPC_URL/dump_consensus_state")
  [ "$code" = 403 ] || die "dump_consensus_state answered $code, expected 403"
  code=$(curl --noproxy '*' -s -o /dev/null -w '%{http_code}' --cacert "$WORK/tls/ca.crt" --resolve "$RPC_HOST:443:$RPC_PROXY_IP" "$RPC_URL/unsafe_flush_mempool")
  [ "$code" = 403 ] || die "unsafe_flush_mempool answered $code, expected 403"
  code=$(curl --noproxy '*' -s -o /dev/null -w '%{http_code}' --cacert "$WORK/tls/ca.crt" --resolve "$RPC_HOST:443:$RPC_PROXY_IP" \
    -H 'Origin: https://evil.example' "$RPC_URL/status")
  [ "$code" = 403 ] || die "a foreign browser origin got $code, expected 403"
  ok "REST and gRPC answer over TLS; unsafe routes and foreign origins get 403"

  local codes
  codes=$(seq 1 400 | xargs -P 64 -I{} curl --noproxy '*' -s -o /dev/null -w '%{http_code}\n' --cacert "$WORK/tls/ca.crt" \
    --resolve "$RPC_HOST:443:$RPC_PROXY_IP" "$RPC_URL/health" | sort | uniq -c)
  grep -q ' 429$' <<<"$codes" || die "no 429 under a burst of 400 requests: $(tr '\n' ' ' <<<"$codes")"
  ok "rate limit: $(tr -s ' \n' ' ' <<<"$codes")"

  # monitoring: every target up
  local down
  wait_for 180 "Prometheus targets up" targets_up
  down=$(c_exec services-2 curl --noproxy '*' -fsS http://127.0.0.1:9090/api/v1/targets | jq -r '[.data.activeTargets[] | .labels.job] | group_by(.) | map("\(.[0])×\(length)") | join(" ")')
  ok "Prometheus targets up: $down"
  c_exec services-2 curl --noproxy '*' -fsS http://127.0.0.1:3000/api/health | jq -e '.database == "ok"' >/dev/null || die "Grafana health"
  ok "Grafana healthy (127.0.0.1:3000 on the monitoring host)"
}

# ---------------------------------------------------------------------------------------------
messages_with() { # messages_with <text>: Telegram mock messages that contain the text
  grep -c -- "$1" "$WORK/telegram/messages.jsonl" 2>/dev/null || true
}

step_alert() {
  log "alert: stop the degend of val-4 → the chain keeps going, Telegram gets DegenNodeDown within 2 min"
  local before t0 h1 h2 n
  before=$(messages_with DegenNodeDown)
  c_exec val-4 systemctl stop degend
  t0=$SECONDS
  h1=$(height)
  until [ "$(messages_with DegenNodeDown)" -gt "$before" ]; do
    [ $((SECONDS - t0)) -le 150 ] || die "no DegenNodeDown alert within 150 s"
    sleep 5
  done
  n=$((SECONDS - t0))
  h2=$(height)
  [ "$h2" -gt "$h1" ] || die "the chain stopped with one validator down"
  [ "$n" -le 120 ] || die "DegenNodeDown arrived after $n s (> 120 s)"
  ok "DegenNodeDown in Telegram after $n s; chain went on ($h1 → $h2) with 3 of 4 validators"
  tail -n 1 "$WORK/telegram/messages.jsonl" | jq -r .text | sed 's/^/      /'

  c_exec val-4 systemctl start degend
  wait_for 240 "val-4 catches up" synced val-4
  ok "val-4 back in sync"
}

# ---------------------------------------------------------------------------------------------
step_upgrade() {
  log "upgrade: ./upgrade.sh $ENV_NAME $UPGRADE_VERSION +150 --propose --vote"
  (cd "$ANSIBLE" && ./upgrade.sh "$ENV_NAME" "$UPGRADE_VERSION" +150 --name v0.2.0 --propose --vote)
  local plan_height
  plan_height=$(c_exec rpc-1 runuser -u degen -- /usr/local/bin/degend q upgrade plan --output json --home /home/degen/.degen | jq -r .plan.height)
  [ -n "$plan_height" ] && [ "$plan_height" != null ] || die "no upgrade plan on chain after the vote"
  log "plan at height $plan_height; waiting for the switch"
  wait_for 600 "height $((plan_height + 5))" height_at_least $((plan_height + 5))
  local name v
  for s in "${SERVERS[@]}"; do
    name=${s%%:*}
    case $name in services-*) continue ;; esac
    v=$(c_exec "$name" curl --noproxy '*' -fsS http://127.0.0.1:26657/abci_info | jq -r .result.response.version)
    [ "$v" = "$UPGRADE_VERSION" ] || die "$name runs $v after the upgrade"
  done
  ok "every node runs $UPGRADE_VERSION after height $plan_height"
  rpc /peers.json | jq -e --arg v "$UPGRADE_VERSION" '.binaries | map(.version) | index($v) != null' >/dev/null \
    || die "peers.json does not list $UPGRADE_VERSION"
  ok "peers.json lists the upgrade"
}

# ---------------------------------------------------------------------------------------------
step_join() {
  log "join: a fresh outside server runs curl … install.sh | bash -s -- --state-sync"
  docker rm -f join-1 >/dev/null 2>&1 || true
  docker run -d --name join-1 --hostname join-1 --network "$NET" --ip "$JOIN_IP" \
    --privileged --cgroupns=host -v /sys/fs/cgroup:/sys/fs/cgroup:rw --tmpfs /run --tmpfs /run/lock \
    --add-host "$RPC_HOST:$RPC_PROXY_IP" --add-host "$REST_HOST:$RPC_PROXY_IP" --add-host "$GRPC_HOST:$RPC_PROXY_IP" \
    --label degen-e2e=1 "$IMAGE" >/dev/null
  wait_for 60 "systemd in join-1" booted join-1
  local t0=$SECONDS
  c_exec join-1 bash -c "set -o pipefail; curl -fsSL $RPC_URL/install.sh | bash -s -- --moniker e2e-join-1 --network devnet --state-sync --force --wait 5"
  wait_for 600 "join-1 synced" synced join-1
  local synced_in=$((SECONDS - t0)) jh
  wait_for 60 "join-1 within 3 blocks of the network" near_tip join-1
  jh=$(node_height join-1)
  ok "join-1 synced by state sync in $((synced_in / 60)) min $((synced_in % 60)) s, now at height $jh with the network"
  local v
  v=$(c_exec join-1 curl --noproxy '*' -fsS http://127.0.0.1:26657/abci_info | jq -r .result.response.version)
  ok "join-1 runs $v under Cosmovisor ($(c_exec join-1 readlink /home/degen/.degen/cosmovisor/current))"
}

# ---------------------------------------------------------------------------------------------
expect_ports() { # expect_ports <ip> <ports…>: open TCP ports seen from outside == expected
  local ip=$1
  shift
  local want got
  want=$(printf '%s\n' "$@" | sort -n | tr '\n' ' ')
  got=$(c_exec join-1 sh -c "nmap -Pn -n -p- --min-rate 5000 -T4 $ip -oG - 2>/dev/null" |
    grep -o '[0-9]*/open' | cut -d/ -f1 | sort -n | tr '\n' ' ')
  [ "$got" = "$want" ] || die "$ip open ports: '$got', expected '$want'"
  ok "$ip: only ${want% } open"
}

step_scan() {
  log "scan: open TCP ports from an outside host (nmap -p-)"
  docker inspect join-1 >/dev/null 2>&1 || die "join-1 is not running (run the join step first)"
  c_exec join-1 sh -c 'command -v nmap >/dev/null || (apt-get update -qq && apt-get install -y -qq nmap >/dev/null)'
  local s name ip
  for s in "${SERVERS[@]}"; do
    IFS=: read -r name ip _ <<<"$s"
    case $name in
      val-*) expect_ports "$ip" 22 26656 ;;
      rpc-*) expect_ports "$ip" 22 80 443 26656 ;;
      seed-*) expect_ports "$ip" 22 26656 ;;
      services-*) expect_ports "$ip" 22 ;;
    esac
  done
}

# ---------------------------------------------------------------------------------------------
step_down() {
  log "down: containers, volumes, network, controller artifacts of $ENV_NAME"
  docker ps -aq --filter label=degen-e2e=1 | xargs -r docker rm -f >/dev/null
  docker volume ls -q --filter name=degen-e2e- | xargs -r docker volume rm >/dev/null
  docker network rm "$NET" >/dev/null 2>&1 || true
  rm -rf "$ANSIBLE/artifacts/$ENV_NAME" "$WORK/telegram"
  cat >"$ANSIBLE/inventory/$ENV_NAME/group_vars/all/upgrades.yml" <<'EOF'
---
# Upgrades of this network, maintained by ./upgrade.sh (P04). Each entry: name, version, height.
degend_upgrades: []
EOF
  ok "removed"
}

main() {
  [ $# -gt 0 ] || { sed -n '2,13p' "$0" | sed 's/^# \{0,1\}//'; exit 2; }
  local steps=("$@")
  [ "$1" != all ] || steps=(prepare up deploy check alert upgrade join scan)
  for s in "${steps[@]}"; do
    case $s in
      prepare | up | deploy | check | alert | upgrade | join | scan | down) "step_$s" ;;
      *) die "unknown step $s" ;;
    esac
  done
  log "done: ${steps[*]}"
}

main "$@"
