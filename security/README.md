# security/ — security checks and load tests

| Path                 | What it is                                                                        |
| -------------------- | --------------------------------------------------------------------------------- |
| [`load/`](load/)     | `@degen/security-load`: chain and API load generators, results in `load/results/` |
| `scripts/`           | repeatable checks (below)                                                         |
| `../infra/runbooks/` | incident runbooks                                                                 |

The threat model, review reports and findings are kept private until each issue is fixed (see
[SECURITY.md](../SECURITY.md)). The M2 review gave a go for the code and a no-go for the launch until the launch
checklist is done.

## Scripts

| Script                          | Checks                                                                                                                                                                          | Needs                               |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------- |
| `scripts/static-checks.sh`      | raw HTML sinks, `target=_blank` without `noopener noreferrer`, non-determinism in Go state machine code, the rapid property list                                                | the repository                      |
| `scripts/chain-deep.sh`         | property tests at `RAPID_CHECKS` (10,000) with the bridge property in `SHARDS` seed shards (`STAGES=props`), the DeFi simulation for `SIM_BLOCKS` (1,000) blocks (`STAGES=sim`) | Go                                  |
| `scripts/check-rapid-list.sh`   | every rapid property in `chain/` is listed in `chain-deep.sh`                                                                                                                   | the repository                      |
| `scripts/csp-smoke.mjs [app …]` | every app route under its generated `_headers` in Chromium: no CSP violations, the TESTNET strip and footer, framing refused (the screener embed allowed)                       | `pnpm build` (or the apps to check) |
| `scripts/bundle-secrets.mjs`    | key patterns and server env names in every built bundle                                                                                                                         | the same builds                     |
| `scripts/blank-links.mjs`       | `target=_blank` links in sources                                                                                                                                                | the repository                      |

## Workflow per milestone

1. Update the private threat model with the assets and trust boundaries of the new blocks.
2. Walk the review checklists; write each finding as a private security advisory (GitHub → Security → Advisories →
   New draft advisory).
3. Fix critical and high findings with a regression test; publish the advisory once the fix is live. Lower ones go
   to the roadmap backlog as plain work items, without exploit details.
4. Run the scripts and the load harness, and record the go/no-go in `DECISIONS.md`.
