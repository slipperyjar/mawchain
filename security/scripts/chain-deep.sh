#!/usr/bin/env bash
# P19 §2 (chain modules): every rapid property test at 10,000+ iterations and the block simulation
# at 1,000+ blocks with every registered invariant checked after every block.
#
#   security/scripts/chain-deep.sh                 # defaults: 10000 checks, 1000 blocks, 4 shards
#   RAPID_CHECKS=20000 SIM_BLOCKS=2000 SHARDS=8 security/scripts/chain-deep.sh
#   STAGES=props security/scripts/chain-deep.sh    # only the property tests (props | sim | all)
#
# The x/bridge supply property drives a full keeper per check and is the slow one (minutes per
# thousand checks): it runs as SHARDS parallel processes with distinct seeds and
# RAPID_CHECKS/SHARDS checks each, so the total stays at RAPID_CHECKS distinct checks.
# Expect about an hour on 4 cores. Results go to stdout; the P19 report quotes them.
set -euo pipefail
cd "$(dirname "$0")/../../chain"

RAPID_CHECKS="${RAPID_CHECKS:-10000}"
SIM_BLOCKS="${SIM_BLOCKS:-1000}"
SHARDS="${SHARDS:-4}"
STAGES="${STAGES:-all}"

# Every test that calls rapid.Check (kept in step by security/scripts/check-rapid-list.sh).
PROPERTY_TESTS='^(TestPropertyLiquidityNoProfit|TestPropertySwapExactInKeepsK|TestPropertySwapExactOutIsConsistent|TestPropertySwapRoundTripNoProfit|TestSupplyInvariantProperty|TestPropertyBuyAccounting|TestPropertyBuySellNeverProfits|TestPropertyCompletionReachesFinalQuote|TestPropertyRandomSequencesStaySolvent|TestMulBpsProperties|TestMarketEscrowProperty|TestPriceKeyOrder|TestSettleSaleProperty)$'
FAST_PKGS=(./x/amm/types ./x/launchpad/types ./x/nftlaunch/types ./x/nftmarket/keeper ./x/nftmarket/types)
SLOW_PKG=./x/bridge/keeper
SLOW_TEST='^TestSupplyInvariantProperty$'

if [ "$STAGES" = all ] || [ "$STAGES" = props ]; then
  echo "== property tests: ${RAPID_CHECKS} checks each"
  # Flags after the packages: an unknown flag before them makes go test drop the package list.
  go test -count=1 -timeout 120m "${FAST_PKGS[@]}" -run "$PROPERTY_TESTS" -rapid.checks="$RAPID_CHECKS" -v \
    | grep --line-buffered -E '^(--- |ok|FAIL)|\[rapid\]'

  per=$(( (RAPID_CHECKS + SHARDS - 1) / SHARDS ))
  echo "== ${SLOW_TEST}: ${SHARDS} shards x ${per} checks (distinct seeds)"
  pids=()
  for i in $(seq 1 "$SHARDS"); do
    # rapid derives check k's seed as seed + k(k-1)/2: start shards 2^40 apart so they never meet.
    seed=$(( i * 1099511627776 ))
    go test -count=1 -timeout 180m "$SLOW_PKG" -run "$SLOW_TEST" -rapid.checks="$per" -rapid.seed="$seed" -v \
      | grep --line-buffered -E '^(--- |ok|FAIL)|\[rapid\]' | sed -u "s/^/[shard $i seed $seed] /" &
    pids+=($!)
  done
  status=0
  for p in "${pids[@]}"; do wait "$p" || status=1; done
  [ "$status" -eq 0 ] || { echo "property shards failed"; exit 1; }
fi

if [ "$STAGES" = all ] || [ "$STAGES" = sim ]; then
  echo "== block simulation: ${SIM_BLOCKS} blocks, invariants after every block"
  go test -count=1 -timeout 180m ./app -run '^TestDeFiSimulation$' -defi.blocks="$SIM_BLOCKS" -v \
    | grep --line-buffered -E '^(--- |ok|FAIL)|blocks,|invariant'
fi
