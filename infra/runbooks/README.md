# infra/runbooks — what to do when something breaks

Short instructions for the on-call operator. This is a test network: "Testnet. Tokens have no value". All commands run
from `infra/ansible` on the controller unless stated otherwise. `<env>` is `devnet` or `testnet`.

| Situation                                                                | Runbook                                            | Telegram alert                               |
| ------------------------------------------------------------------------ | -------------------------------------------------- | -------------------------------------------- |
| Blocks stop, no 2/3 of the votes                                         | [chain-halt.md](chain-halt.md)                     | `DegenChainHalted`, `DegenValidatorsMissing` |
| Planned upgrade through governance                                       | [upgrade.md](upgrade.md)                           | —                                            |
| The upgrade did not help, a restart from export is needed (testnet only) | [emergency-export.md](emergency-export.md)         | `DegenChainHalted`                           |
| Moving a validator to another server without double sign                 | [validator-migration.md](validator-migration.md)   | `DegenHostDown`, `DegenNodeDown`             |
| TLS certificates are expiring or broken                                  | [tls.md](tls.md)                                   | `DegenRpc5xx`, client complaints             |
| Disk full                                                                | [disk-full.md](disk-full.md)                       | `DegenDiskUsageHigh`                         |
| Moving the indexer to another server                                     | [indexer-move.md](indexer-move.md)                 | `DegenIndexerLag`, `DegenServiceDown`        |
| Bridge: pause, gas top-ups, stuck transfers, attester rotation           | [bridge.md](bridge.md)                             | `DegenBridge*`                               |
| Bridge reconciliation mismatch or a suspected attester compromise        | [bridge.md](bridge.md) §1 (pause) → §4 (rotate)    | `DegenBridgeReconcileMismatch`               |
| A bug must be fixed before a normal upgrade can run                      | [emergency-upgrade.md](emergency-upgrade.md)       | —                                            |
| A chain module is being exploited                                        | [module-vulnerability.md](module-vulnerability.md) | invariant errors, users' reports             |
| A hot key leaked (faucet, attester, badges, treasury-op, bot)            | [hot-key-leak.md](hot-key-leak.md)                 | —                                            |
| DDoS on the RPC or the API                                               | [ddos.md](ddos.md)                                 | `DegenRpc5xx`, `DegenServiceDown`            |
| Spam wave of tokens, comments, names or NFTs                             | [spam-wave.md](spam-wave.md)                       | user reports                                 |
| Personal data or secrets leaked                                          | [data-leak.md](data-leak.md)                       | —                                            |

## General rules

- **One key, one machine.** `priv_validator_key.json` never runs on two servers at once:
  that is a double sign; the validator gets slashed and is tombstoned forever.
- **A key that ends up in a chat, ticket or screenshot counts as compromised.** It gets rotated.
- Before any restart of the whole network, agree in the operators' channel who does what and in which order.
- Useful commands on a node (as the `degenops` user):
  ```bash
  sudo systemctl status degend            # the node service (Cosmovisor → degend)
  sudo journalctl -fu degend              # log
  curl -s localhost:26657/status | jq .result.sync_info
  curl -s localhost:26657/net_info | jq '.result.n_peers'
  sudo -u degen degend status --home /home/degen/.degen
  ```
- Grafana: `ssh -L 3000:127.0.0.1:3000 degenops@<monitoring-ip>` → http://localhost:3000 (dashboard "Degen Chain · Network").
