#!/usr/bin/env bash
# Generates Go code for chain/proto/degen/** (gogoproto + grpc-gateway) and moves it next to the modules.
# Plugins are pinned as `tool` dependencies in chain/go.mod; buf comes from PATH or packages/proto-ts.
#
# Usage: scripts/protocgen.sh   (or `make proto-gen`)
set -euo pipefail

cd "$(dirname "$0")/.."
CHAIN_DIR=$PWD
MODULE=$(go list -m)

BUF=${BUF:-$(command -v buf || true)}
if [ -z "$BUF" ]; then
  BUF="$CHAIN_DIR/../packages/proto-ts/node_modules/.bin/buf"
fi
if [ ! -x "$BUF" ]; then
  echo "buf not found: run 'pnpm install' at the repo root or put buf on PATH" >&2
  exit 1
fi

TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT

(cd proto && "$BUF" generate --template buf.gen.gogo.yaml --path degen -o "$TMP")

# Output lands in $TMP/<go module path>/...; copy it into the module tree.
if [ ! -d "$TMP/$MODULE" ]; then
  echo "no generated files under $TMP/$MODULE" >&2
  exit 1
fi
cp -r "$TMP/$MODULE/." "$CHAIN_DIR/"
echo "generated: $(cd "$TMP/$MODULE" && find . -type f | sort | tr '\n' ' ')"
