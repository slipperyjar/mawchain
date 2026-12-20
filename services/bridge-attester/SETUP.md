# Bridge setup: keys, contract deployments, params, attesters

What a person has to do by hand to bring the federated testnet bridge (P14) up on devnet or
testnet: generate the keys, deploy `DegenBridge` to Base Sepolia and `degen_bridge` to Solana
devnet, configure x/bridge, fund the gas wallets and start three attesters on three servers. The
local stand (`infra/bridge-stand`) needs none of it.

> Testnet bridge operated by a federated set of attesters. Do not send mainnet assets. Every step
> below that touches Base Sepolia or Solana devnet is **UNVERIFIED** until it has been done once
> and a real round trip (deposit → mint → withdrawal → release) has passed; record the date and
> the transactions in `docs/knowledge/04-roadmap.md` when it has.

Day-to-day operations (gas top-ups, pause, attester rotation, the error table):
[infra/runbooks/bridge.md](../../infra/runbooks/bridge.md).

## 1. Who holds which key

| Key                           | Where it lives                                                                           | Used for                                                                   |
| ----------------------------- | ---------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| attester _i_ Degen operator   | attester _i_ server env (`ATTESTER_MNEMONIC`)                                            | `MsgSubmitInbound`, `MsgSubmitOutboundSig`; holds a little DEGEN for fees  |
| attester _i_ EVM signer       | attester _i_ server env (`ATTESTER_EVM_KEY`)                                             | release signatures for `DegenBridge` (never holds funds)                   |
| attester _i_ Solana signer    | attester _i_ server env (`ATTESTER_SOLANA_SEED`)                                         | release signatures for `degen_bridge` (never holds funds)                  |
| attester _i_ relayer wallets  | attester _i_ server env (`RELAYER_*`)                                                    | pays release gas on Base Sepolia and Solana devnet (hot, small, topped up) |
| guardian (Degen, EVM, Solana) | **one** attester server (`GUARDIAN_*`, `AUTO_PAUSE=true`) and an operator's offline copy | pause on every side; only the guardian unpauses                            |
| EVM owner / Solana admin      | an operator's machine, offline between uses                                              | attester rotation, limits, guardian changes                                |
| gov                           | validators                                                                               | x/bridge params (`MsgUpdateBridgeParams`)                                  |

Rules: one attester per server and per operator; no server holds two attesters' keys; signer keys
never hold funds; the owner/admin keys never live on a server. A key that ever appeared in a chat,
a ticket or a log is compromised: rotate it (runbook §4).

## 2. Generate the keys (on each attester's own machine)

```bash
# Degen operator (shows the mnemonic once: it goes into ATTESTER_MNEMONIC)
degend keys add bridge-attester --keyring-backend file
degend keys show bridge-attester -a --keyring-backend file            # maw1… → x/bridge params "operator"

# EVM signer and EVM relayer (Foundry)
cast wallet new                                                       # signer: private key → ATTESTER_EVM_KEY, address → "evm_signer"
cast wallet new                                                       # relayer: private key → RELAYER_EVM_KEY

# Solana signer: the 32-byte seed in hex → ATTESTER_SOLANA_SEED, the public key → "solana_signer"
solana-keygen new --no-bip39-passphrase -o signer.json
solana-keygen pubkey signer.json
python3 -c 'import json; print(bytes(json.load(open("signer.json"))[:32]).hex())'

# Solana relayer: the whole JSON array → RELAYER_SOLANA_SECRET
solana-keygen new --no-bip39-passphrase -o relayer.json
```

Delete the key files after moving the values into the secrets store. The guardian keys are made
the same way once (Degen mnemonic, `cast wallet new`, `solana-keygen new`) and go to the one
auto-pausing attester plus an offline copy.

## 3. Deploy `DegenBridge` to Base Sepolia (UNVERIFIED)

1. Fund the deployer with Base Sepolia ETH (faucets are in `bridge.json`).
2. From `contracts/evm-bridge`:

   ```bash
   DEPLOYER_PRIVATE_KEY=0x… BRIDGE_ENV=testnet BRIDGE_CHAIN=base-sepolia \
   BRIDGE_GUARDIAN=0x<guardian EVM> BRIDGE_ATTESTERS=0x<signer1>,0x<signer2>,0x<signer3> \
   BRIDGE_THRESHOLD=2 BRIDGE_ADMIN=0x<owner> \
   forge script script/Deploy.s.sol --rpc-url https://sepolia.base.org --broadcast --slow
   ```

   With a `BRIDGE_ADMIN` other than the deployer, the owner then calls `acceptOwnership()`.
   Optional: `--verify --etherscan-api-key …` for Basescan.

3. Check the assets: `cast call <bridge> "assets(address)(bool,uint256,uint256,uint256)" <token>`
   for ETH (`0x000…0`) and test USDC (address from `bridge.json`, **UNVERIFIED**: confirm it is
   the current test USDC on Base Sepolia before deploying).
4. Write the address into `packages/config/bridge.json` → `networks.testnet.chains[base-sepolia].bridgeAddress`
   (and `devnet` if it shares the deployment), run `pnpm config:validate`, commit. Give attesters
   the deployment block as `BRIDGE_START_BLOCK_BASE_SEPOLIA`.

## 4. Deploy `degen_bridge` to Solana devnet (UNVERIFIED)

The committed `declare_id!` is the local stand's id, so devnet gets its own program keypair:

1. `solana-keygen new -o devnet-program.json` and `solana-keygen pubkey devnet-program.json`.
2. In `programs/degen-bridge/src/lib.rs` put `declare_id!` under features:
   `#[cfg(feature = "devnet")] declare_id!("<devnet id>");` and
   `#[cfg(not(feature = "devnet"))] declare_id!("HvMTjswZ5rN3hn6wNrQpTE3hhf75FoSxWMLfdWzvmkch");`,
   add `devnet = []` to `[features]` in `programs/degen-bridge/Cargo.toml` and `[programs.devnet]`
   to `Anchor.toml`. Commit this: the id is public.
3. Build in the Anchor image with the feature and deploy (≈4 SOL of devnet rent for the program):

   ```bash
   docker run --rm -v "$PWD:/work" -w /work/contracts/solana-bridge solanafoundation/anchor:v0.32.1 \
     anchor build -- --features devnet
   solana program deploy contracts/solana-bridge/target/deploy/degen_bridge.so \
     --program-id devnet-program.json -u devnet --keypair <admin keypair>
   ```

4. Write the id into `bridge.json` → `networks.testnet.chains[solana-devnet].bridgeAddress`, then
   initialize and register SOL and devnet USDC (mint from `bridge.json`, **UNVERIFIED**):

   ```bash
   BRIDGE_ENV=testnet ADMIN_KEYPAIR=<admin keypair> BRIDGE_GUARDIAN=<guardian pubkey> \
   BRIDGE_ATTESTERS=<signer1>,<signer2>,<signer3> BRIDGE_THRESHOLD=2 \
   pnpm --filter @degen/solana-bridge init
   ```

   The script is idempotent; it reports an existing config or asset and skips it.

5. Keep the upgrade authority on the admin's offline key, or make the program immutable once the
   testnet is stable (`solana program set-upgrade-authority --final`).

## 5. Configure x/bridge

The params JSON (proto field names) has the shape of `infra/bridge-stand/lib/params.ts`:
attesters `{operator, evm_signer, solana_signer}` in the same order as on the contracts, the
threshold, the guardian's Degen address, `paused`, the chains of `bridge.json` with
`bridge_address`, and the assets with their limits (`ta` empty: the module derives it).

- **Before genesis:** `degend genesis set-bridge-params params.json --home <genesis home>`.
- **On a running network:** a governance proposal with `MsgUpdateBridgeParams`
  (`authority` = the gov module account, `params` = the whole set; registered assets cannot be
  removed, only disabled). Submit and vote as in `infra/runbooks/upgrade.md`.

Check: `degend q bridge params` and `degend q bridge limits <ta>` for every asset.

## 6. Fund the gas wallets

| Wallet                          | Start with (TUNE) | Alert below (`DegenBridgeGasLow`) |
| ------------------------------- | ----------------- | --------------------------------- |
| each Degen operator             | 100 DEGEN         | 10 DEGEN                          |
| the guardian (Degen)            | 20 DEGEN          | —                                 |
| each EVM relayer (Base Sepolia) | 0.1 ETH           | 0.02 ETH                          |
| each Solana relayer (devnet)    | 2 SOL             | 0.5 SOL                           |
| the guardian (EVM and Solana)   | 0.02 ETH, 0.2 SOL | —                                 |

DEGEN comes from the treasury or the faucet reserve (`services/faucet/SETUP.md`); Base Sepolia ETH
and devnet SOL from the faucets in `bridge.json`.

## 7. Run the attesters (one per server)

Each attester host gets one entry in its inventory's `services_apps` (`infra/ansible`, role
`services`) and its secrets in `vault_services_env.bridge-attester`:

```yaml
services_postgres: true
services_apps:
  - name: bridge-attester
    image: ghcr.io/slipperyjar/degen-bridge-attester:vX.Y.Z
    metrics_port: 9467
    env: { DEGEN_ENV: testnet, LOG_LEVEL: info }
    vault_env: bridge-attester # DATABASE_URL, ATTESTER_*, RELAYER_*, (GUARDIAN_*, AUTO_PAUSE on one host)
```

Then `./deploy.sh <env> --tags services --limit <host>`. The service checks at start that its
signers match x/bridge params and refuses to run otherwise. Prometheus scrapes it as job
`bridge-attester`; the alerts are listed in the service README.

## 8. First round trip (closes the UNVERIFIED items)

1. Open the bridge app, connect a Degen wallet and an EVM wallet on Base Sepolia, deposit 0.01 ETH.
2. Watch `/tx/…`: confirmations (12), attested 2/3, minted. `degend q bridge inbound …` agrees.
3. Withdraw half to the same EVM address: signed 2/3, released; Basescan shows the `Released` event.
4. Repeat with SOL from a Wallet Standard wallet on devnet.
5. Stop one attester for the next deposit: the other two still mint and release.
6. Record the transactions in `04-roadmap.md` (P14 row) and drop the UNVERIFIED marks they cover.
