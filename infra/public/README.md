# infra/public — files for external validators (P04)

Published by the `publish` role on every RPC proxy at `https://rpc.<network domain>/`:

| URL                                             | Source                                       | Notes                                         |
| ----------------------------------------------- | -------------------------------------------- | --------------------------------------------- |
| `/install.sh`                                   | `install.sh` + `network.env`                 | network defaults embedded at publish time     |
| `/peers.json`                                   | `publish` role + refresh timer               | contract 02 §12.3, schema `peers.schema.json` |
| `/genesis.json`                                 | `infra/ansible/artifacts/<env>/genesis.json` | sha256 in `peers.json`                        |
| `/bin/degend-<version>-linux-<arch>`            | release binaries                             | sha256 in `peers.json`                        |
| `/bin/cosmovisor-<version>-linux-<arch>.tar.gz` | upstream release (sha256-pinned)             |                                               |

## Files

- `install.sh` — one-command node: OS/CPU/RAM/disk checks, sha256-checked binaries, `degend init`, genesis,
  seeds and peers, state sync, systemd + Cosmovisor or docker compose, next steps. `--help` lists the flags.
  Never downloads or receives keys.
- `docker-compose.validator.yml` — the docker variant (identical to the copy `install.sh --docker` writes; a
  test keeps them equal).
- `network.env` — generated from `chain.json` by `pnpm codegen` (chain ids, RPC, hub and faucet URLs).
- `peers.schema.json` — JSON Schema of `peers.json`.
- `RUN_A_VALIDATOR.md` — text of the hub page "Run a validator" (P16): requirements, install,
  `create-validator`, monitoring, double-sign warning, offline key backup.

## Run

```bash
curl -fsSL https://rpc.<domain>/install.sh | sudo bash -s -- --moniker my-node --state-sync [--docker]
# from a checkout (reads network.env next to the script):
sudo infra/public/install.sh --moniker my-node --network devnet --state-sync
```

Tested end to end by `infra/test/e2e/run.sh join` (fresh container, state sync from the rehearsal network).
