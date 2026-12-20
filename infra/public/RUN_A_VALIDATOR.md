# Run a validator

> Source text of the hub docs page "Run a validator" (P16). Testnet: tokens have no value.
> Placeholders: `<rpc>` is the network RPC host (`rpc.<domain>` for the testnet, `rpc.devnet.<domain>` for the
> devnet), `<chain-id>` and gas prices come from `https://<rpc>/peers.json` and the network page.

Anyone can run a node and become a validator of the testnet. The installer sets up a full node in a few minutes
with state sync. After that you fund an operator key from the faucet and send `create-validator`.

## 1. Requirements

|           | Minimum                                |
| --------- | -------------------------------------- |
| CPU / RAM | 4 vCPU, 8 GB                           |
| Disk      | 150–200 GB NVMe SSD                    |
| OS        | Ubuntu 22.04 or 24.04, x86_64 or arm64 |
| Network   | public IPv4, inbound TCP 26656 open    |

Before you buy a server, read your hosting provider's acceptable use policy. Some providers ban blockchain nodes
and have shut down validator servers without notice.

## 2. Install the node

One command, as root or with sudo:

```bash
curl -fsSL https://<rpc>/install.sh | sudo bash -s -- --moniker "my-node" --state-sync
```

| Flag                          | Meaning                                                            |
| ----------------------------- | ------------------------------------------------------------------ |
| `--moniker NAME`              | public node name: letters, digits, space, `.`, `-`, `_` (required) |
| `--network devnet\|testnet`   | network (default: testnet)                                         |
| `--state-sync`                | start from a recent snapshot: minutes instead of hours             |
| `--docker`                    | run with docker compose instead of systemd + Cosmovisor            |
| `--external-address IP:26656` | address announced to peers (default: detected by peers)            |
| `--force`                     | continue on a machine below the minimum                            |

What it does: checks the machine, downloads `degend` and Cosmovisor from the network and checks their sha256,
creates the node (`degend init`), downloads the genesis and checks its sha256, sets seeds, peers and state sync
from `peers.json`, and starts the `degend` service. RPC stays on `127.0.0.1`; only p2p (26656) is public.
**No key is downloaded: every key of your validator is created on your machine.**

Check the sync:

```bash
curl -s localhost:26657/status | jq .result.sync_info      # wait for "catching_up": false
journalctl -fu degend                                      # logs (docker: docker compose -f /opt/degen-node/docker-compose.validator.yml logs -f)
```

### Docker instead of systemd

```bash
curl -fsSL https://<rpc>/install.sh | sudo bash -s -- --moniker "my-node" --state-sync --docker
```

The node runs from `/opt/degen-node` (`docker-compose.validator.yml` and `.env`). In docker mode there is no
Cosmovisor: at an upgrade height set `DEGEND_IMAGE` in `/opt/degen-node/.env` to the new version and run
`docker compose -f /opt/degen-node/docker-compose.validator.yml up -d`.

## 3. Become a validator

All commands on the node machine, as the node user (`sudo -u degen` in systemd mode).

1. **Operator key.** Create it and write the mnemonic down offline (paper or a password manager, never a chat):
   ```bash
   sudo -u degen degend keys add operator --keyring-backend file --home /home/degen/.degen
   ```
2. **Test DEGEN.** Get them for the operator address from the faucet of the network. They have no value.
3. **validator.json:**
   ```bash
   sudo -u degen degend comet show-validator --home /home/degen/.degen     # consensus pubkey
   ```
   ```json
   {
     "pubkey": { "@type": "/cosmos.crypto.ed25519.PubKey", "key": "<key from show-validator>" },
     "amount": "100000000udegen",
     "moniker": "my-node",
     "identity": "",
     "website": "",
     "security": "",
     "details": "",
     "commission-rate": "0.10",
     "commission-max-rate": "0.20",
     "commission-max-change-rate": "0.01",
     "min-self-delegation": "1"
   }
   ```
   `amount` is in base units: 1 DEGEN = 1 000 000 `udegen`. The active set holds the 50 validators with the
   most stake.
4. **Send it:**
   ```bash
   sudo -u degen degend tx staking create-validator validator.json \
     --from operator --keyring-backend file --home /home/degen/.degen \
     --chain-id <chain-id> --gas auto --gas-adjustment 1.5 --gas-prices <min gas price>
   ```
5. **Check:** your moniker appears in the explorer validator list, and
   `curl -s localhost:26657/status | jq .result.validator_info.voting_power` is above 0.

## 4. Keep it running

- **Uptime.** A validator that signs less than half of the last 10 000 blocks is jailed for 10 minutes and
  loses a small part of its stake. Unjail: `degend tx slashing unjail --from operator …`.
- **Upgrades** are announced on the network page with a version and a height. The installer's Cosmovisor
  switches binaries by itself once the new binary is in
  `/home/degen/.degen/cosmovisor/upgrades/<name>/bin/degend`; download it from the URL in `peers.json` and check
  its sha256 before the height.
- **Monitoring.** CometBFT metrics: set `instrumentation.prometheus = true` in `config.toml` and scrape
  `:26660` from your own Prometheus (keep the port closed to the internet). Watch the height, missed blocks
  and peers.
- **Firewall.** Open only 26656 and SSH. Keep RPC (26657) on localhost.

## 5. Double signing: never run one key twice

> ⚠️ **Never run the same `priv_validator_key.json` on two machines at the same time** — not for a backup
> node, not "for a minute" during a move. Both nodes sign the same block, the network sees a double sign,
> slashes 5% of the stake and **tombstones the validator forever**.

- Back up `/home/degen/.degen/config/priv_validator_key.json` **offline** (encrypted USB, password manager).
  Never paste it into a chat or a ticket; a key that was shared is compromised.
- To move to a new server: stop and disable the old node, make sure it no longer signs (your address
  disappears from `last_commit.signatures`), copy the key and `data/priv_validator_state.json`, then start the
  new node.
- If the old server is unreachable, do not start the key elsewhere until the old server is destroyed.

Testnet. Not financial advice.
