# infra — servers, network files and monitoring (P04)

Everything to run Degen Chain networks on real servers, plus the local stack of P00.
Testnet: tokens have no value.

| Folder                                | What                                                                                      | Start here                                               |
| ------------------------------------- | ----------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| [`ansible/`](ansible/README.md)       | Ansible roles and `./deploy.sh`, `./genesis.sh`, `./upgrade.sh`, `./add-node.sh`          | [`SETUP.md`](SETUP.md)                                   |
| [`public/`](public/README.md)         | `install.sh` for external validators, `docker-compose.validator.yml`, `peers.schema.json` | [`public/RUN_A_VALIDATOR.md`](public/RUN_A_VALIDATOR.md) |
| [`monitoring/`](monitoring/README.md) | Prometheus alert rules (+ unit tests), Alertmanager Telegram template, Grafana dashboard  | `monitoring/check.sh`                                    |
| [`runbooks/`](runbooks/README.md)     | what to do when the chain halts, upgrades, migrations, TLS, disk, indexer                 | —                                                        |
| [`test/e2e/`](test/e2e/README.md)     | rehearsal of the whole deploy on docker "VPS" containers                                  | `test/e2e/run.sh all`                                    |
| [`localnet/`](localnet/README.md)     | single-machine dev stack (P00)                                                            | `pnpm dev:stack`                                         |
| [`docker/`](docker/README.md)         | where the docker assets of the deploy live                                                | —                                                        |

## Topology (devnet)

```
            users / apps
                 │ HTTPS (rpc. rest. grpc. — DNS round-robin)
        ┌────────┴────────┐
     rpc-1             rpc-2            nginx: TLS, rate limit, origin allowlist; rpc-2 makes state-sync snapshots
        │                 │             peers.json, genesis.json, binaries, install.sh
  ┌─────┼─────┬───────────┼─────┐
val-1 val-2 val-3       val-4          public: p2p 26656 only; RPC/REST/gRPC on 127.0.0.1
                  │
               seed-1                   seed_mode, in peers.json
services-1: postgres, redis, indexer + api (P06)
services-2: faucet, bridge attesters (P09, P14), Prometheus, Alertmanager → Telegram, Grafana
```

## Commands

```bash
pip install -r infra/ansible/requirements.txt
cd infra/ansible
./deploy.sh devnet --bootstrap root      # first run on fresh servers (SETUP.md)
./deploy.sh devnet                       # any later run (idempotent)
./upgrade.sh devnet v0.2.0 +20000 --propose --vote
./add-node.sh devnet rpc 203.0.113.50 --user root

pytest -q infra/ansible/tests            # filters, schema, install.sh, templates
(cd infra/ansible && ansible-lint)       # production profile
infra/monitoring/check.sh                # promtool + amtool
infra/test/e2e/run.sh all                # full rehearsal (~20 min, needs docker)
```

## Env

`infra/.env.example` lists the controller-side variables (vault password file, e2e options). Server
secrets are in `ansible/inventory/<env>/group_vars/all/vault.yml` (ansible-vault, gitignored), see
`vault.example.yml`.

## Ports

| Port                          | Where                                   | Open to                              |
| ----------------------------- | --------------------------------------- | ------------------------------------ |
| 22                            | all                                     | everyone (SSH key only, fail2ban)    |
| 26656                         | validators, rpc, seed                   | everyone (p2p)                       |
| 80, 443                       | rpc                                     | everyone (ACME, TLS proxy)           |
| 26657, 1317, 9090             | nodes                                   | 127.0.0.1 only (behind nginx on rpc) |
| 26660, 9100, 3903, 8081, 9102 | nodes / all / rpc / services / services | monitoring host only                 |
| 9090, 9093, 3000              | monitoring host                         | 127.0.0.1 (SSH tunnel)               |
