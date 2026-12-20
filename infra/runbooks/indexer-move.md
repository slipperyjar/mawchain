# Moving the indexer to another server

The indexer and API (P06) live on `services-1` together with Postgres and Redis. Redis is a cache without persistence;
it is not moved. Postgres is moved with a dump, or started from scratch and reindexed from genesis.

## Option A: with a dump (minutes of downtime)

1. Add a new server: `./add-node.sh <env> services <new-ip> services-3 --user root`, with
   `services_postgres=true services_redis=true` on the inventory line and the same `services_apps` as the old one.
   The old one keeps running for now.
2. Stop writes on the old one: `ssh degenops@<old> 'cd /opt/degen/services && sudo docker compose stop indexer api'`.
3. Dump and move:
   ```bash
   ssh degenops@<old> "sudo docker compose -f /opt/degen/services/compose.yml exec -T postgres pg_dump -U degen -Fc degen" > degen.dump
   scp degen.dump degenops@<new>:/tmp/
   ssh degenops@<new> "sudo docker compose -f /opt/degen/services/compose.yml exec -T postgres pg_restore -U degen -d degen --clean --if-exists < /tmp/degen.dump"
   ```
4. Start the indexer and API on the new one: `./deploy.sh <env> --limit services-3`.
5. Point the DNS of `api.<domain>` at the new IP (lower the TTL to 60 s in advance).
6. Make sure `degen_indexer_lag_blocks` < 10 (the `DegenIndexerLag` alert has cleared), then remove the old server from
   the inventory and run `./deploy.sh <env>` (this updates monitoring).

## Option B: reindex from scratch

If no dump is available: steps 1, 4, 5 without the dump. The indexer reads blocks from genesis through an RPC with a tx index
(an RPC node, not a validator). The time depends on the indexer speed (P06); the lag is visible on the dashboard.

## Backups

A daily `pg_dump` to `/var/backups/degen` (7 days) and, if `services_backup_s3_bucket` is set, a copy in S3/R2.
Restore works like step 3, from the backup file.
