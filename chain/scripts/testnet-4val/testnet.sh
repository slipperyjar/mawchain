#!/bin/sh
# 4-validator docker testnet (P01 §5). Needs docker with compose v2 and the image from
# `make -C chain docker` (IMAGE, default degend:local).
#
#   testnet.sh up        fresh genesis (if none yet) and start val0..val3 + rpc
#   testnet.sh setup     only generate keys, gentxs, genesis and configs (FORCE=1 regenerates)
#   testnet.sh status    block height of every running node
#   testnet.sh faults    stop 1 validator → chain continues; stop 2 → chain halts; recover
#   testnet.sh logs [n]  follow logs (all nodes or one)
#   testnet.sh down      stop everything and delete the volume (keys, genesis, data)
set -eu

DIR=$(cd "$(dirname "$0")" && pwd)
IMAGE=${IMAGE:-degend:local}
export IMAGE
COMPOSE="docker compose -f $DIR/docker-compose.yml"
VALIDATORS="val0 val1 val2 val3"

need_image() {
  if ! docker image inspect "$IMAGE" >/dev/null 2>&1; then
    echo "image $IMAGE not found: run 'make -C chain docker' first" >&2
    exit 1
  fi
}

# height <service>: latest block height reported by the node's own RPC, or -1 if unreachable.
height() {
  h=$($COMPOSE exec -T "$1" wget -q -O - http://127.0.0.1:26657/status 2>/dev/null |
    sed -n 's/.*"latest_block_height": *"\([0-9]*\)".*/\1/p' | head -n 1)
  echo "${h:--1}"
}

wait_height() { # wait_height <service> <min height> <timeout s>
  t=0
  while [ "$(height "$1")" -lt "$2" ]; do
    t=$((t + 1))
    if [ "$t" -gt "$3" ]; then return 1; fi
    sleep 1
  done
}

status() {
  for n in $VALIDATORS rpc; do printf '  %-5s height %s\n' "$n" "$(height "$n")"; done
}

up() {
  need_image
  $COMPOSE up -d
  echo "waiting for blocks…"
  if ! wait_height rpc 3 120; then
    echo "no blocks after 120 s; see '$0 logs'" >&2
    exit 1
  fi
  status
  echo "RPC http://127.0.0.1:${TESTNET_RPC_PORT:-36657}  REST http://127.0.0.1:${TESTNET_REST_PORT:-31317}  gRPC 127.0.0.1:${TESTNET_GRPC_PORT:-39090}"
}

faults() {
  need_image
  h=$(height rpc)
  if [ "$h" -lt 1 ]; then
    echo "testnet is not running: '$0 up' first" >&2
    exit 1
  fi
  echo "1) all 4 validators up at height $h"

  echo "2) stop val3: 3 of 4 equal validators = 75% > 2/3 of the voting power → blocks continue"
  $COMPOSE stop val3 >/dev/null 2>&1
  h=$(height rpc)
  if wait_height rpc $((h + 5)) 60; then
    echo "   OK: height $h → $(height rpc)"
  else
    echo "   FAIL: chain stalled with 3 of 4 validators" >&2
    exit 1
  fi

  echo "3) stop val2: 2 of 4 = 50% < 2/3 → no new blocks (expected halt, no data loss)"
  $COMPOSE stop val2 >/dev/null 2>&1
  sleep 3
  h=$(height rpc)
  sleep 15
  h2=$(height rpc)
  if [ "$h2" -le $((h + 1)) ]; then
    echo "   OK: height stayed at $h2 for 15 s"
  else
    echo "   FAIL: chain advanced $h → $h2 with half of the voting power" >&2
    exit 1
  fi

  echo "4) start val2: back to 75% → blocks resume"
  $COMPOSE start val2 >/dev/null 2>&1
  if wait_height rpc $((h2 + 5)) 120; then
    echo "   OK: height $h2 → $(height rpc)"
  else
    echo "   FAIL: chain did not resume" >&2
    exit 1
  fi

  echo "5) start val3: it catches up"
  $COMPOSE start val3 >/dev/null 2>&1
  target=$(height rpc)
  if wait_height val3 "$target" 120; then
    echo "   OK: val3 at $(height val3), rpc at $(height rpc)"
  else
    echo "   FAIL: val3 did not catch up" >&2
    exit 1
  fi
  echo "faults: all checks passed"
}

case "${1:-up}" in
  up) up ;;
  setup)
    need_image
    $COMPOSE run --rm setup
    ;;
  status) status ;;
  faults) faults ;;
  logs)
    shift
    $COMPOSE logs -f "$@"
    ;;
  down) $COMPOSE down -v ;;
  *)
    echo "usage: $0 [up|setup|status|faults|logs [node]|down]" >&2
    exit 2
    ;;
esac
