# infra/monitoring — alerts and dashboards (P04)

Deployed by the `monitoring` role (Prometheus 3.16.0, Alertmanager 0.35.1, Grafana 13.3.3 in docker on the
`[monitoring]` host, listening on 127.0.0.1). Grafana: `ssh -L 3000:127.0.0.1:3000 degenops@<monitoring-ip>`.

| File                                    | What                                                                                                                    |
| --------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `prometheus/rules/degen.rules.yml`      | 13 alerts (below)                                                                                                       |
| `prometheus/tests/degen.rules.test.yml` | promtool unit tests: one scenario per alert + a healthy network that stays silent                                       |
| `alertmanager/telegram.tmpl`            | Telegram message (plain text, firing/resolved, testnet footer)                                                          |
| `grafana/dashboards/degen-network.json` | dashboard "Degen Chain · Network": height, block time, missed blocks, peers, mempool, disk, CPU, indexer lag, proxy 5xx |
| `check.sh`                              | promtool check + test, amtool check-config of the rendered `alertmanager.yml`, template render                          |

Scrape jobs (rendered from the inventory): `cometbft` (:26660 on nodes), `node` (:9100 everywhere), `proxy`
(mtail :3903 on rpc), `cadvisor` (:8081 on services), one job per service with `metrics_port`
(`indexer`, `api`, `faucet`, `bridge-attester`, contract 02 §12.2). Every target carries `instance` (inventory
host), `role`, `moniker`, `provider`.

## Alerts

| Alert                        | Condition                                                                          | Severity |
| ---------------------------- | ---------------------------------------------------------------------------------- | -------- |
| `DegenChainHalted`           | height did not grow for 60 s on any node                                           | critical |
| `DegenNodeHeightStalled`     | one node stuck for 2 min while the chain moves (pending 1 min)                     | warning  |
| `DegenNodeDown`              | CometBFT metrics unreachable for 1 min                                             | critical |
| `DegenValidatorMissedBlocks` | a validator missed more than 50% of the blocks of the last 2 min (≈100–150 blocks) | critical |
| `DegenValidatorsMissing`     | validators missing from the last commit for 2 min                                  | warning  |
| `DegenLowPeers`              | fewer than 3 peers for 5 min (seed excluded)                                       | warning  |
| `DegenHostDown`              | node_exporter unreachable for 2 min                                                | critical |
| `DegenDiskUsageHigh`         | a filesystem above 80% for 5 min                                                   | warning  |
| `DegenRpc5xx`                | more than 1% 5xx on a proxy vhost for 5 min                                        | warning  |
| `DegenIndexerLag`            | indexer more than 10 blocks behind for 2 min                                       | warning  |
| `DegenBridgePaused`          | bridge paused for 1 min                                                            | warning  |
| `DegenFaucetBalanceLow`      | faucet below its threshold for 5 min                                               | warning  |
| `DegenFaucetQueueBacklog`    | more than 500 queued faucet claims for 5 min                                       | warning  |
| `DegenFaucetSendErrors`      | any failed faucet batch send within 10 min                                         | warning  |
| `DegenServiceDown`           | a service `/metrics` unreachable for 2 min                                         | critical |

Inhibitions: a halted chain mutes per-node symptoms; a dead host mutes its node and services.

```bash
infra/monitoring/check.sh             # uses promtool/amtool from PATH or the pinned docker images
```
