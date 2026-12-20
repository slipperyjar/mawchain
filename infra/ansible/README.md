# infra/ansible — network deploy (P04)

Ansible for Degen Chain networks: write the server IPs into `inventory/<env>/hosts.ini`, run `./deploy.sh <env>`.
Step-by-step guide: [`../SETUP.md`](../SETUP.md). Testnet: tokens have no value.

## Requirements

Python 3.11+ on the controller, `pip install -r requirements.txt` (Ansible 15.1.0 / core 2.22.1 with
community.general, ansible.posix, community.docker). Servers: Ubuntu 22.04/24.04, SSH key access.

## Wrappers

| Command                                                                                       | What it does                                                                                                                              |
| --------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `./deploy.sh <env> [--bootstrap USER] [--build] [--limit HOSTS]`                              | full run of `site.yml`; `--bootstrap root` first creates the admin account on fresh servers; `--build` runs `make -C chain release` first |
| `./genesis.sh <env> [--reset \| --yes-reset CHAIN_ID]`                                        | create the network (fails if it exists); `--reset` wipes chain data (keys stay) and runs a new ceremony                                   |
| `./upgrade.sh <env> vX.Y.Z <height\|+N> [--name N] [--propose] [--vote]`                      | stage the binary in Cosmovisor on every node, check readiness, optionally propose and vote, record the upgrade, republish `peers.json`    |
| `./add-node.sh <env> <validator\|rpc\|seed\|services> <ip> [name] [--user U] [--state-sync]`  | append one inventory line and run the roles on that host (and the monitoring host)                                                        |
| `ansible-playbook -i inventory/<env> backup-validator-keys.yml -e backup_age_recipient=age1…` | encrypted backup of validator keys (age) to `artifacts/<env>/key-backups/`                                                                |

## Playbooks and roles

`site.yml`: controller checks → `base` + `node_exporter` (all) → `degend` + identity (nodes) → `node_config`
(rolling, one node at a time) → `genesis.yml` (only without `artifacts/<env>/genesis.json`) → `proxy`,
`state_sync_provider`, `publish` (rpc) → `services` → `monitoring`.

| Role                  | Hosts               | What                                                                                                                                             |
| --------------------- | ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `common`              | all                 | shared `degen_*` variables (ports, paths, Cosmovisor pin); chain identity comes from `group_vars/all/zz_chain.yml` (generated from `chain.json`) |
| `base`                | all                 | admin user, SSH key-only, ufw (default deny), fail2ban, unattended-upgrades, chrony, sysctl, swap off, journald cap                              |
| `node_exporter`       | all                 | node_exporter 1.13.1 (sha256-pinned), textfile collector                                                                                         |
| `degend`              | nodes               | `degend` binaries (local release, URL or image; sha256 against `SHA256SUMS`), Cosmovisor v1.7.3, systemd unit                                    |
| `node_config`         | nodes               | `config.toml` / `app.toml` from the P01 templates per role (validator, rpc, seed), peers, state sync, rolling restart                            |
| `genesis`             | nodes + coordinator | operator keys on the validators (never leave), pre-genesis from `allocations.json`, gentx, collect, sha256 check, start                          |
| `nginx_tls`           | rpc, services       | nginx, certificates: `letsencrypt` (HTTP-01 with a forwarding ring for round-robin DNS), `provided`, `selfsigned`                                |
| `proxy`               | rpc                 | `rpc.`, `rest.`, `grpc.` vhosts: TLS, per-IP rate limits, blocked routes, origin allowlist, WebSocket, mtail metrics                             |
| `state_sync_provider` | rpc                 | timer that adds the state-sync trust point to `peers.json`                                                                                       |
| `publish`             | rpc                 | `peers.json`, `genesis.json`, binaries, Cosmovisor, `install.sh` in the web root; hub snapshot in `apps/hub/public`                              |
| `docker`              | services            | docker.io + compose v2, log limits, registry mirrors                                                                                             |
| `services`            | services            | Postgres, Redis, cAdvisor, service images (P06, P09, P14) with env from the vault, Postgres backups (local + S3/R2)                              |
| `monitoring`          | monitoring          | Prometheus 3.16.0, Alertmanager 0.35.1 → Telegram, Grafana 13.3.3 with the dashboard                                                             |

## Inventory

`inventory/devnet/` — example devnet (documentation IPs). `inventory/e2e/` — the rehearsal network of
`infra/test/e2e`. Per inventory:

- `hosts.ini`: groups `[validators] [rpc] [seed] [services] [monitoring]`, host vars `moniker`, `provider`,
  `region`, `state_sync_provider`, `services_postgres`, `services_redis`, `node_state_sync`, `node_archive`;
- `group_vars/all/env.yml`: versions, admin keys, TLS mode, Telegram chat id, `genesis_addresses`;
- `group_vars/all/upgrades.yml`: maintained by `./upgrade.sh` (commit it);
- `group_vars/all/vault.yml`: secrets (ansible-vault, gitignored), template `vault.example.yml`.

Never hardcode network values: chain id, domain, denom, prefix and app origins come from
`packages/config/chain.json` through `pnpm codegen` (`group_vars/all/zz_chain.yml`).

## Controller artifacts (gitignored)

`artifacts/<env>/`: `genesis.json`, `pregenesis.json`, `gentx/`, `nodes.json`, `peers.json`, `key-backups/`.
`.cache/`: downloaded Cosmovisor and node_exporter archives (sha256-checked).

## Tests

```bash
pytest -q tests                       # filter plugin, peers.json schema, install.sh, compose, templates
ansible-lint                          # production profile (.ansible-lint)
ansible-playbook --syntax-check -i inventory/devnet site.yml
../test/e2e/run.sh all                # the real playbooks on 9 docker "VPS"
```
