# Running the network on servers (P04): devnet and the public testnet

A document for the network operator. The result: 4 validators, 2 RPC nodes with TLS, a seed, 2 service servers, monitoring with
Telegram alerts, and a `peers.json` page + `install.sh` for external validators. Everything is done from one
"controller" computer with `./deploy.sh`.

This is a test network: "Testnet. Tokens have no value". The bridge is federated; there is no mainnet-grade security.

---

## 1. Buy servers

### 1.1 How many and which

| Role               | Count | CPU / RAM / disk              | What runs on it                                                                                      |
| ------------------ | ----- | ----------------------------- | ---------------------------------------------------------------------------------------------------- |
| Validator          | 4     | 4 vCPU, 8 GB, 150–200 GB NVMe | `degend` under Cosmovisor; only p2p 26656 and SSH are exposed                                        |
| RPC                | 2     | 4 vCPU, 8 GB, 150–200 GB NVMe | `degend` + nginx (TLS, rate limit) on `rpc.`, `rest.`, `grpc.`; RPC-2 takes snapshots for state sync |
| Seed               | 1     | 4 vCPU, 8 GB, 150 GB NVMe     | `degend` in `seed_mode`                                                                              |
| Services-1         | 1     | 4–8 vCPU, 16 GB, 200 GB NVMe  | Postgres, Redis, indexer + api (P06)                                                                 |
| Services-2         | 1     | 4–8 vCPU, 16 GB, 200 GB NVMe  | faucet, bridge-attester (P09, P14), Prometheus, Alertmanager, Grafana                                |
| Archive RPC (opt.) | 0–1   | 8 vCPU, 32 GB, 1 TB+          | RPC with `node_archive=true`                                                                         |

OS: **Ubuntu 24.04** (or 22.04), x86_64 or arm64. A public IPv4 on every server.

### 1.2 Where to buy

> ⚠️ **Read the host's AUP (Acceptable Use Policy) before buying.** Some hosts forbid
> blockchain nodes and mining in any form. **Hetzner** explicitly forbids crypto nodes and has already blocked
> validator servers en masse without warning, data included. Search the AUP for "blockchain", "crypto",
> "mining", "node". If there is no ban or there is an explicit permission, the host is fine. If in doubt, write to support
> and keep the answer.

- **At least 2–3 different providers and 2+ regions.** Spread validators so that one provider going down
  takes out no more than one validator of four (the network lives while 3 of 4 are up).
- Example layout: provider A: val-1, val-3, rpc-1, services-1; provider B: val-2, rpc-2, services-2;
  provider C: val-4, seed-1.
- When buying, add your public SSH key (`~/.ssh/id_ed25519.pub`). A root password is not needed.
- Write down for each server: name (val-1…), IP, provider, region.

---

## 2. Prepare the controller

The controller is your laptop or a CI runner with SSH access to the servers. Linux or macOS.

```bash
git clone <repo> && cd degen-chain
python3 -m venv .venv && . .venv/bin/activate
pip install -r infra/ansible/requirements.txt       # Ansible 15.1.0 (core 2.22.1) and linters
make -C chain release VERSION=v0.1.0                # degend binaries amd64 + arm64 → chain/build/release
```

You also need `ssh`, `jq`, and Go (the version from `chain/go.mod`) for building. Instead of building locally you can take
the binaries from a tag's GitHub Release (the "Release" workflow): `degend_source: url` and `degend_url_template` in the inventory.

---

## 3. Inventory

Files: `infra/ansible/inventory/devnet/` (for testnet copy the folder to `inventory/testnet/` and change
`degen_env: testnet`, `degen_network: testnet`).

1. **`hosts.ini`**: replace the documentation addresses `203.0.113.x` and `198.51.100.x` with your servers' IPs.
   One line is one server: `val-1 ansible_host=1.2.3.4 moniker=degen-val-1 provider=provider-a region=eu-central`.
2. **`group_vars/all/env.yml`**:
   - `degend_version`: the genesis binary version (`v0.1.0`);
   - `base_admin_ssh_keys`: your public SSH keys (without them Ansible refuses to turn off password login);
   - `nginx_tls_acme_email`: the email for Let's Encrypt;
   - `monitoring_telegram_chat_id`: the chat id for alerts (see §5);
   - `genesis_addresses`: the **public** addresses of the genesis accounts (`faucet`, `treasury-op`, `alice`, `bob`
     from `chain/scripts/genesis/allocations.json`). The mnemonics of these accounts are created offline and kept
     only in a secrets manager; they never reach the servers or the repository.
3. **Secrets: `group_vars/all/vault.yml`** (in `.gitignore`):
   ```bash
   cd infra/ansible
   cp inventory/devnet/group_vars/all/vault.example.yml inventory/devnet/group_vars/all/vault.yml
   $EDITOR inventory/devnet/group_vars/all/vault.yml   # fill in
   openssl rand -base64 32 > .vault-pass && chmod 600 .vault-pass   # vault password, in .gitignore
   ansible-vault encrypt inventory/devnet/group_vars/all/vault.yml
   ```
   Keep the vault password in a password manager. Without it the secrets cannot be decrypted. In CI pass it through
   `ANSIBLE_VAULT_PASSWORD_FILE`. Never paste secrets into chats or tickets: such a secret counts as
   compromised and is rotated.

---

## 4. DNS

You need A records (TTL 300) pointing at **both** RPC servers (round-robin):

| Name      | Devnet                                     | Testnet                             |
| --------- | ------------------------------------------ | ----------------------------------- |
| RPC       | `rpc.devnet.<domain>` → IP rpc-1, IP rpc-2 | `rpc.<domain>` → IP rpc-1, IP rpc-2 |
| REST      | `rest.devnet.<domain>` → both RPC          | `rest.<domain>` → both RPC          |
| gRPC      | `grpc.devnet.<domain>` → both RPC          | `grpc.<domain>` → both RPC          |
| API (P06) | `api.devnet.<domain>` → services-1         | `api.<domain>` → services-1         |

The domain and names come from `packages/config/chain.json` (`brand.domain`, `chains.*`); after changing the domain run
`pnpm codegen`. Check: `dig +short rpc.devnet.<domain>` shows both IPs.

Let's Encrypt issues certificates only once DNS already points at the servers. If DNS is not ready yet, the first
run can use `proxy_tls_mode: selfsigned`, then switch to `letsencrypt` and repeat
`./deploy.sh devnet --limit rpc`.

---

## 5. Telegram for alerts

1. In Telegram open @BotFather → `/newbot` → get the bot token.
2. Create a group for alerts and add the bot to it.
3. Find the group id: post any message in the group and open
   `https://api.telegram.org/bot<token>/getUpdates`; the `chat.id` field (a negative number for groups).
4. Token → `vault_telegram_bot_token` in `vault.yml`, id → `monitoring_telegram_chat_id` in `env.yml`.

The bot token is a secret: vault only.

---

## 6. Launch order

All commands run from `infra/ansible`.

```bash
# 1. First login to clean servers as root (or ubuntu at some providers):
#    creates the degenops admin with your keys; from then on Ansible logs in only as it, root and passwords are turned off.
#    Then the whole run: base, nodes, genesis ceremony, proxy, services, monitoring.
./deploy.sh devnet --bootstrap root

# Repeat runs (idempotent: change only what differs from the inventory):
./deploy.sh devnet
./deploy.sh devnet --limit rpc          # only some of the servers
```

What happens on the first run (`site.yml`):

1. **base** on all hosts: packages, admin, key-only SSH, ufw, fail2ban, unattended-upgrades, chrony, sysctl, swap off.
2. **degend** on nodes: the binary (sha256 checked against `SHA256SUMS`), Cosmovisor `v1.7.3`, the `degend` systemd unit.
3. **node_config**: `config.toml` and `app.toml` from the P01 templates per node role (validator, RPC, seed).
4. **genesis** (only if `artifacts/devnet/` has no `genesis.json` yet):
   - each validator creates an operator key (`file` keyring, password from vault) and
     `priv_validator_key.json`; **they never leave the machine**; the mnemonic sits in
     `/home/degen/.degen/operator-mnemonic.txt` (0400) until the backup;
   - the coordinator (seed) builds the pre-genesis from `allocations.json` (01 §4) with the addresses from `genesis_addresses`;
   - validators sign gentxs, the coordinator assembles genesis and validates it;
   - genesis is distributed to all nodes, the sha256 is checked on each, nodes start, the playbook waits for height 3.
5. **proxy** on RPC: nginx + TLS on `rpc.`, `rest.`, `grpc.`; limits of RPC 50 rps, REST and gRPC 30 rps per IP;
   the CometBFT RPC goes through `degend rpc-guard` (127.0.0.1:26670), which serves only the methods public clients
   need, for GET routes, POST JSON-RPC bodies and batches and WebSocket messages alike (consensus dumps, `net_info`,
   mempool listings, `broadcast_tx_commit` and every `unsafe_*`/`dial_*` route are refused); nginx closes the same
   routes by path too; browser origins are only the apps from `chain.json`. The guard runs from the newest release of
   the network; a release before v0.3.0 has no `rpc-guard`, and the play warns and proxies the RPC directly.
6. **state_sync_provider** + **publish**: `peers.json`, `genesis.json`, binaries and `install.sh` at
   `https://rpc.devnet.<domain>/`; a `peers.json` snapshot for the hub in `apps/hub/public/devnet/peers.json`
   (commit it).
7. **services**: docker, Postgres, Redis, cAdvisor, the P06/P09/P14 services from `services_apps`, Postgres backups.
8. **monitoring**: Prometheus, Alertmanager → Telegram, Grafana.

A new network on the same servers (wipes chain data, keys stay): `./genesis.sh devnet --reset`.

### 6.1 Right after launch

```bash
# validator key backup: encrypted on the server with the operator's age key, only the .age file reaches the controller
age-keygen -o ~/degen-operator-age.txt          # keep offline
ansible-playbook -i inventory/devnet backup-validator-keys.yml \
  -e backup_age_recipient=$(grep -o 'age1.*' ~/degen-operator-age.txt) -e backup_remove_mnemonic=true
```

Move the `artifacts/devnet/key-backups/*.age` files to offline media. After that the mnemonics are deleted
from the servers (`backup_remove_mnemonic=true`).

### 6.2 Check

```bash
curl -s https://rpc.devnet.<domain>/status | jq .result.sync_info      # height grows
curl -s https://rpc.devnet.<domain>/peers.json | jq '{chainId, genesis, seeds, persistentPeers}'
curl -s https://rest.devnet.<domain>/cosmos/base/tendermint/v1beta1/node_info | jq .default_node_info.network
nmap -Pn -p- <validator IP>                                            # only 22 and 26656 are open
ssh -L 3000:127.0.0.1:3000 degenops@<IP services-2>                    # Grafana: http://localhost:3000
```

Grafana login is `admin`, the password is `vault_grafana_admin_password`. Dashboard "Degen Chain · Network".

A rehearsal of all this without servers: `infra/test/e2e/run.sh all` (9 docker containers with systemd as VPSes,
see `infra/test/e2e/README.md`).

---

## 7. Day-to-day operations

| Task               | Command                                                                                                                                         |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| Add a server       | `./add-node.sh devnet <validator\|rpc\|seed\|services> <ip> [name] --user root [--state-sync]`                                                  |
| Network upgrade    | `./upgrade.sh devnet vX.Y.Z +20000 --propose --vote` → [runbook](runbooks/upgrade.md)                                                           |
| External validator | `curl -fsSL https://rpc.<domain>/install.sh \| sudo bash -s -- --moniker <name> --state-sync` → [RUN_A_VALIDATOR.md](public/RUN_A_VALIDATOR.md) |
| Something broke    | [runbooks/](runbooks/README.md)                                                                                                                 |

---

## 8. Error → cause

| Error                                                      | Cause                                                         | What to do                                                                                     |
| ---------------------------------------------------------- | ------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `UNREACHABLE! … Permission denied (publickey)`             | the key is not on the server or the user is wrong             | first run with `--bootstrap root` (or `ubuntu`); the key must be added when buying             |
| `UNREACHABLE!` after the first run with `--bootstrap root` | root login is already off (by design)                         | run without `--bootstrap`; Ansible logs in as `degenops`                                       |
| `base_admin_ssh_keys is empty`                             | your public key is not set                                    | `base_admin_ssh_keys` in `env.yml`                                                             |
| `Attempting to decrypt but no vault secrets found`         | no vault password                                             | the `infra/ansible/.vault-pass` file or `ANSIBLE_VAULT_PASSWORD_FILE`                          |
| `genesis_addresses has no address for: …`                  | the genesis account addresses are not filled in               | `genesis_addresses` in `env.yml`                                                               |
| `… is not a maw1… address`                                 | an address with a foreign prefix                              | the address must start with the prefix from `chain.json`                                       |
| `artifacts/<env>/genesis.json exists` in `./genesis.sh`    | the network already exists                                    | `./genesis.sh <env> --reset` for a new network, otherwise `./deploy.sh`                        |
| `sha256 mismatch` / `checksum` when staging the binary     | the file in `chain/build/release` does not match `SHA256SUMS` | rebuild with `make -C chain release VERSION=…`                                                 |
| `keys not found in the reference config`                   | a config key was renamed in a new SDK version                 | update `node_config` (the P01 templates are the source of truth)                               |
| certbot: `Timeout during connect`                          | port 80 is closed at the provider                             | open 80/443 in the host panel's firewall                                                       |
| certbot: `NXDOMAIN` / `no valid A records`                 | DNS is not ready                                              | §4, temporarily `proxy_tls_mode: selfsigned`                                                   |
| No blocks after genesis                                    | fewer than 3 validators online, a firewall between providers  | `journalctl -u degend`, `curl localhost:26657/net_info` → [chain-halt](runbooks/chain-halt.md) |
| `DegenNodeDown` right after deploy                         | Prometheus cannot reach `:26660`                              | ufw allows 26660 and 9100 only from the `[monitoring]` host IP: check the IP in the inventory  |
| Alerts do not reach Telegram                               | wrong token or chat id, the bot is not in the group           | `docker logs degen-monitoring-alertmanager-1` on services-2                                    |
| `docker: toomanyrequests` on services                      | the Docker Hub limit                                          | `docker_registry_mirrors` in the inventory, or log in                                          |
| The server was blocked by the host                         | an AUP violation (crypto nodes)                               | §1.2, migration: [validator-migration](runbooks/validator-migration.md)                        |

---

## 9. Security (non-negotiable)

- `priv_validator_key.json` is created on the validator machine and is never copied anywhere automatically. One key,
  one machine; otherwise double sign.
- Operator mnemonics (treasury, faucet, attesters) live only in vault or a secrets manager.
- Server secrets live only in `vault.yml` (encrypted) and env on the servers. `.env.example` has no values.
- Public node endpoints go only through the proxy. Node ports 26657, 1317, 9090 listen on 127.0.0.1.
- A key or token that ends up in a chat is rotated.
