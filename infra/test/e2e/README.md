# infra/test/e2e — deploy rehearsal on docker "VPS" (P04)

Runs the real playbooks of `infra/ansible` over SSH against 9 privileged Ubuntu 24.04 containers with systemd
and sshd — the devnet topology (4 validators, 2 RPC, seed, 2 service servers) — and checks the P04 Definition of
Done without buying servers. **Test only:** public test mnemonics, a throwaway TLS CA, a mock Telegram.

```bash
infra/test/e2e/run.sh all                       # prepare up deploy check alert upgrade join scan (~20 min)
infra/test/e2e/run.sh deploy check              # any steps, in order
infra/test/e2e/run.sh down                      # remove containers, volumes, network, e2e artifacts
```

| Step      | What it checks                                                                                                                                                                                                                                                                                                      |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `prepare` | builds `degend` v0.1.0 (`-tags pre_v0_2_0`, the "old" binary) and v0.2.0 into `.work/release`, SSH key, TLS CA + cert for `rpc./rest./grpc.devnet.<domain>`, genesis addresses from `chain/scripts/genesis/test-mnemonics.env`, test `vault.yml`                                                                    |
| `up`      | image, network `172.30.0.0/24`, servers, Telegram mock (`telegram-mock.py` on `.250:8080`)                                                                                                                                                                                                                          |
| `deploy`  | `./deploy.sh e2e --bootstrap root` (bootstrap is skipped on a repeated run)                                                                                                                                                                                                                                         |
| `check`   | blocks grow, genesis sha256 equal on every node, 4 validators, `peers.json` valid against the schema with validators hidden, published `install.sh` complete, REST and gRPC over TLS, 403 for `unsafe_*` / `dump_consensus_state` / foreign origins, 429 under a burst, every Prometheus target up, Grafana healthy |
| `alert`   | stops `degend` on val-4: the chain keeps producing blocks and `DegenNodeDown` reaches the mock Telegram within 120 s; val-4 catches up after restart                                                                                                                                                                |
| `upgrade` | `./upgrade.sh e2e v0.2.0 +150 --propose --vote`: every node runs v0.2.0 after the plan height, `peers.json` lists it                                                                                                                                                                                                |
| `join`    | a fresh container outside the inventory runs `curl https://rpc.…/install.sh \| bash -s -- --state-sync` and must catch up within 10 min                                                                                                                                                                             |
| `scan`    | `nmap -p-` from the outside container: validators and seed expose only 22 and 26656, RPC 22/80/443/26656, services 22                                                                                                                                                                                               |

Needs docker with privileged containers, Python with `infra/ansible/requirements.txt`, Go (chain build), openssl,
ssh-keygen, curl, jq. Behind a TLS-intercepting egress proxy pass its CA: `E2E_EXTRA_CA=/path/ca.pem`.

Differences from real servers (switch `degen_in_container: true` in `inventory/e2e`): shared kernel and clock,
so sysctl, swap and chrony are skipped; TLS is `provided` (no Let's Encrypt); Telegram is a mock; images come
through `mirror.gcr.io`. Real-network timings (state sync on a long chain, Let's Encrypt, Telegram) stay
**UNVERIFIED** until the devnet runs on VPS.
