# Bridge: pause, gas, stuck transfers, attester rotation

The federated testnet bridge (P14): x/bridge on Degen, `DegenBridge` on Base Sepolia,
`degen_bridge` on Solana devnet, three attesters (threshold 2) on three servers. Setup and keys:
`services/bridge-attester/SETUP.md`. Testnet only: tokens have no value, but users' trust does.

Useful commands (any node, or `degend` with `--node https://rpc.<domain>:443`):

```bash
degend q bridge status                       # paused, withdrawals collecting signatures, queued deposits
degend q bridge params                       # attesters, threshold, guardian, chains, assets
degend q bridge limits <ta>                  # 24 h window, totals, wrapped supply
degend q bridge inbound <chain> <tx> <idx>   # votes of a deposit
degend q bridge outbound <id>                # a withdrawal, its signatures and the release payload
degend q bridge pending-outbound <chain>     # withdrawals still collecting signatures
cast call <bridge> "paused()(bool)" --rpc-url <base sepolia rpc>
cast call <bridge> "released(uint256)(bool)" <id> --rpc-url <base sepolia rpc>
```

Attester logs: `docker compose -f /opt/degen/services/compose.yml logs -f bridge-attester` on its
server. Metrics: Grafana or `curl -s 127.0.0.1:9467/metrics | grep degen_bridge`.

## 1. Pause and unpause

**Pause at once** when funds may be at risk: a `DegenBridgeReconcileMismatch` alert, an
`EventInboundConflict` (attesters saw different payloads), a leaked attester or guardian key, an
unexpected contract or program behaviour. Pausing is cheap; a wrong mint is not.

```bash
degend tx bridge pause "incident: <short reason>" --from guardian --keyring-backend file   # Degen: every Msg but Unpause stops
cast send <bridge> "pause(string)" "incident" --private-key <guardian or owner> --rpc-url <rpc>   # EVM
# Solana: pauseIx from @degen/bridge-kit with the guardian (or admin) keypair, e.g. the stand helper
#   solanaGuardian('pause') in infra/bridge-stand/scenarios/helpers.ts adapted to the devnet RPC
```

With `AUTO_PAUSE=true` the reconciling attester pauses all three sides itself (alert
`DegenBridgePaused` follows). The app shows a `--wait` banner while any side is paused.

**Unpause** only after the cause is understood and fixed, reconciliation is green on every asset
(`degen_bridge_reconcile_ok == 1`), and two operators agreed in the channel. Only the guardian
unpauses: `degend tx bridge unpause`, `cast send <bridge> "unpause()"`, `unpauseIx` on Solana.
Unpause Degen last, so nothing is minted against a still-broken side.

## 2. Gas top-ups

Alert `DegenBridgeGasLow` names the side and the wallet (`degen_bridge_gas_balance`).

| Side            | Wallet                    | How                                                                      |
| --------------- | ------------------------- | ------------------------------------------------------------------------ |
| `degen`         | attester operator `maw1…` | `degend tx bank send treasury-op <operator> 100000000udegen` (100 DEGEN) |
| `base-sepolia`  | relayer `0x…`             | Base Sepolia faucet (bridge.json `faucets`), or send from the ops wallet |
| `solana-devnet` | relayer pubkey            | `solana airdrop 2 <pubkey> -u devnet` or the devnet faucet               |

An empty relayer does not lose transfers: the other relayers take over after `RELAY_GRACE_MS`
and the failed one backs off. An empty operator stops that attester's votes and signatures; with
two of three still funded the bridge keeps working.

## 3. Stuck transfers

| Symptom                                                | Check                                                        | Action                                                                                                                        |
| ------------------------------------------------------ | ------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------- |
| Deposit stays at "Confirmations" or "Finality"         | external chain explorer; `degen_bridge_scan_lag`             | wait for 12 blocks / `finalized`; if the lag grows, the RPC is behind: set `BRIDGE_RPC_<ID>`                                  |
| Deposit attested 1/3 for minutes                       | `degend q bridge inbound …`; the silent attesters' logs      | an attester is down or unfunded (§2); two are enough                                                                          |
| Deposit `QUEUED`                                       | `degend q bridge limits <ta>`: `remaining`, `next_release`   | nothing: the EndBlocker mints it when the 24 h window frees up. Raise `daily_limit` by gov only if intended                   |
| Deposit never voted, log `deposit refused by x/bridge` | `bridge.inbound_rejections` in the attester DB, the `reason` | bad recipient or a disabled asset: fix params; parked deposits retry every reconcile period                                   |
| Withdrawal `REQUESTED`, `DegenBridgeSigningStuck`      | `degend q bridge outbound <id>`: signatures; signers' logs   | signers down or unfunded; `release payload … differs` means a signer's config (bridge address, chain id, program id) is wrong |
| Withdrawal `SIGNED`, `DegenBridgeReleaseStuck`         | relayer logs `release failed, backing off`; `released(id)`   | gas (§2), an RPC outage, or the external side is paused; releases resume by themselves                                        |

## 4. Attester rotation (new key, new operator, or a compromised key)

Rotate on every side, in this order, with the bridge **paused** if the old key may be compromised:

1. New keys for the attester (SETUP §2) on its server, not yet in the env.
2. Contracts: `cast send <bridge> "setAttesters(address[],uint256)" "[0x…,0x…,0x…]" 2 --private-key <owner>`
   and `setAttestersIx` (`@degen/bridge-kit`) with the Solana admin key. Old signatures stop
   counting at once; withdrawals already `SIGNED` with the old key need new signatures, which the
   attesters produce after step 3.
3. Degen: a gov proposal `MsgUpdateBridgeParams` with the new `{operator, evm_signer,
solana_signer}` in the same position (SETUP §5).
4. Swap the env on the server, restart the attester; it checks its signers against x/bridge params
   at start. Fund the new operator and relayers (§2).
5. Remove the old keys from the secrets store and note the rotation in the operators' channel.

A guardian rotation is the same with `setGuardian` (EVM owner), `set_guardian` (Solana admin) and
`guardian` in x/bridge params.

## 5. Errors → causes

| Error / log line                                            | Where                 | Cause                                                                   |
| ----------------------------------------------------------- | --------------------- | ----------------------------------------------------------------------- |
| `ErrBridgePaused` (bridge 2)                                | Degen tx, app         | the guardian or auto-pause paused x/bridge                              |
| `ErrLimitExceeded` (bridge 3)                               | `bridge-out`          | the withdrawal does not fit today's window or `max_per_tx`              |
| `ErrAmountTooSmall` (bridge 4)                              | `bridge-out`          | below the asset's `min_amount`                                          |
| `ErrNotAttester` (bridge 6)                                 | attester start, votes | the operator is not in x/bridge params (rotation half done)             |
| `ErrChainDisabled` / `ErrAssetDisabled` (bridge 8 / 10)     | votes, `bridge-out`   | disabled in params                                                      |
| `ErrInvalidDestAddress` (bridge 12)                         | `bridge-out`          | EVM address not EIP-55, or not a 32-byte base58 key for Solana          |
| `ErrAlreadyProcessed` / `ErrDuplicateVote` (bridge 14 / 15) | votes                 | a re-vote after a restart or rescan: harmless, counted as `duplicate`   |
| `EventInboundConflict`                                      | Degen events          | attesters disagree on a deposit's payload: pause, compare their RPCs    |
| `release payload from the chain differs from the local one` | signer log            | wrong `BRIDGE_ADDRESS_<ID>`, chain id or program id on that attester    |
| `signer … differs from x/bridge params`                     | attester start        | `ATTESTER_EVM_KEY` / `ATTESTER_SOLANA_SEED` do not match params         |
| `bridge config … not found (program not initialized)`       | Solana watcher        | `init` not run (SETUP §4), or the RPC is not at `finalized` yet         |
| `AmountOutOfRange`, `AssetNotEnabled`, `InvalidRecipient`   | EVM deposit (app)     | contract limits or a malformed Degen recipient                          |
| `NotEnoughSignatures`, `NotAttester`, `DuplicateSigner`     | EVM release           | signatures from a rotated set, or too few valid ones                    |
| `AlreadyReleased`                                           | EVM release           | another relayer paid first: counted as done                             |
| `DailyLimitExceeded`                                        | EVM or Solana release | the contract's daily release bucket is spent; releases resume next day  |
| `EnforcedPause` / `Paused` (6000)                           | EVM / Solana          | that side is paused                                                     |
| `MissingSignatures`, `WrongMessage`, `NotAttester` (Solana) | Solana release        | Ed25519 instruction missing, a payload mismatch, or an old attester set |
| `ConstraintSeeds` (2006) on a deposit                       | Solana deposit (app)  | another deposit took the nonce first: retry                             |
| `reconcile mismatch: wrapped supply exceeds the vault`      | reconciler log        | **incident**: §1, then compare mints and releases with the explorers    |
