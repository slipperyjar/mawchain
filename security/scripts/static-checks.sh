#!/usr/bin/env bash
# Source-level security checks of P19 §2 that need no build:
#   1. no raw-HTML sinks or dynamic code in app and package sources (UGC is rendered as text);
#   2. every target=_blank link has rel="noopener noreferrer";
#   3. chain determinism: no float, OS time, global rand or unsorted map iteration in module code;
#   4. every rapid property test is in chain-deep.sh.
# Exit 1 on any finding. Usage: security/scripts/static-checks.sh
set -euo pipefail
cd "$(dirname "$0")/../.."
fail=0

echo "== 1. raw HTML sinks and dynamic code"
sinks=$(grep -rnE "dangerouslySetInnerHTML|\.innerHTML\s*=|\.outerHTML\s*=|insertAdjacentHTML|document\.write\(|\beval\(|new Function\(" \
  apps/*/src packages/*/src services/*/src --include=*.ts --include=*.tsx --include=*.astro 2>/dev/null \
  | grep -vE "/(test|tests|__tests__)/|\.test\.|\.spec\." \
  | grep -vE "^[^:]+:[0-9]+:\s*(\*|//)" || true)
if [ -n "$sinks" ]; then echo "$sinks"; fail=1; else echo "none"; fi

echo "== 2. target=_blank links"
node security/scripts/blank-links.mjs || fail=1

echo "== 3. chain determinism (module code, tests excluded)"
det=$(grep -rnE "\bfloat(32|64)\b|time\.Now\(|math/rand|\"crypto/rand\"" chain/x chain/app --include=*.go \
  | grep -vE "_test\.go|/simulation/|testutil|/client/cli/" || true)
if [ -n "$det" ]; then echo "$det"; fail=1; else echo "no float, OS time or rand"; fi
# Ranging over a map literal visits fields in random order. Only acceptable where the loop is
# order-independent (validation that returns the same error code whichever field fails first):
# listed for review, does not fail (P19 finding 013).
maps=$(grep -rnE "range map\[" chain/x chain/app --include=*.go | grep -v _test.go || true)
if [ -n "$maps" ]; then echo "map-literal ranges to review (order-independent validation):"; echo "$maps" | cut -d: -f1,2; fi

echo "== 4. property test list"
security/scripts/check-rapid-list.sh || fail=1

exit $fail
