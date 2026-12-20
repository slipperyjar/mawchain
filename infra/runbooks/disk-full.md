# Disk full

**Symptoms.** Alert `DegenDiskUsageHigh` (over 80% used for more than 5 minutes), `no space left on device` in the node log,
the node crashes and does not start.

## 1. What takes the space

```bash
df -h /
sudo du -xh --max-depth=1 /home/degen/.degen/data | sort -h | tail
sudo du -sh /var/log/journal /var/lib/docker 2>/dev/null
```

## 2. Quick fixes

| What is large                                              | Action                                                                                                                          |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `/var/log/journal`                                         | `sudo journalctl --vacuum-size=500M` (a 2 GB limit is already set in `journald.conf.d`)                                         |
| `data/application.db`, `data/blockstore.db` on a validator | pruning is already `custom` (keep-recent 1000). If it keeps growing, resync `degend` from scratch through state sync: see below |
| `data/snapshots` on RPC-2                                  | 2 snapshots are kept (`snapshot-keep-recent`). Do not delete them by hand while the node runs                                   |
| `data/tx_index.db` on RPC                                  | the transaction index. It cannot be turned off (the indexer and `q tx` need it): grow the disk                                  |
| `/var/lib/docker` on services                              | `sudo docker system prune -af --filter until=168h`, check the Postgres backups in `/var/backups/degen`                          |
| `cosmovisor/upgrades/*`                                    | old binaries are megabytes, leave them                                                                                          |

## 3. Resyncing a node through state sync (not a validator)

For RPC and seed: the data can be thrown away and a snapshot pulled in.

```bash
sudo systemctl stop degend
sudo -u degen degend comet unsafe-reset-all --home /home/degen/.degen --keep-addr-book
```

Then turn on state sync for this host (`node_state_sync=true` in `host_vars` or on the inventory line) and run
`./deploy.sh <env> --limit <host>`. After the sync remove the flag.

For a **validator** it is the same, but first save `data/priv_validator_state.json` and put it back after
the reset, otherwise the node may sign a height it has already signed → double sign.

## 4. Long term

- Grow the disk at the provider (most do it without a reinstall), then `sudo growpart` and `sudo resize2fs`.
- Requirements (P04): 150–200 GB NVMe for a validator, RPC and seed; an archive RPC needs 1 TB+.
