#!/usr/bin/env bash
# Fails when a test calls rapid.Check but is missing from PROPERTY_TESTS in chain-deep.sh, so a new
# property test cannot silently skip the 10,000-iteration run.
set -euo pipefail
root="$(cd "$(dirname "$0")/../.." && pwd)"
listed="$(grep -o "PROPERTY_TESTS='[^']*'" "$root/security/scripts/chain-deep.sh")"
missing=0
while IFS= read -r f; do
  while IFS= read -r name; do
    if ! grep -q "$name[|)]" <<<"$listed"; then
      echo "missing from chain-deep.sh: $name ($f)"
      missing=1
    fi
  done < <(awk '/^func Test/{split($2, a, "("); name=a[1]} /rapid\.Check\(/{print name}' "$f" | sort -u)
done < <(grep -rl 'rapid\.Check(' --include='*_test.go' "$root/chain")
[ "$missing" -eq 0 ] && echo "chain-deep.sh lists every rapid property test"
exit "$missing"
