# contracts/solana-bridge — degen_bridge (Anchor)

Solana side of the federated testnet bridge (block **P14**). Solana devnet on the testnet,
`solana-test-validator` on the local stand. **Testnet only**: the attesters are a federated set we
run; do not send mainnet assets and do not read anything here as a mainnet security claim.

## What the program does

| Instruction                                            | Who                            | What                                                                                                 |
| ------------------------------------------------------ | ------------------------------ | ---------------------------------------------------------------------------------------------------- |
| `initialize`                                           | admin                          | config PDA: domain, Degen recipient prefix, guardian, attesters (1..16), threshold (majority)        |
| `register_token_asset` / `register_native_asset`       | admin                          | asset PDA with limits and its vault (a token account, or a lamport PDA for SOL)                      |
| `update_asset`, `set_attesters`, `set_guardian`        | admin                          | limits and enable flag, attester rotation, guardian                                                  |
| `propose_admin` / `accept_admin`                       | admin / new admin              | two-step admin handover                                                                              |
| `pause(reason)` / `unpause`                            | guardian (or admin) / guardian | stops deposits and releases                                                                          |
| `deposit(amount, recipient)` / `deposit_native(...)`   | anyone                         | locks into the vault, writes a `DepositReceipt` PDA (seed = the next nonce) and emits `Deposited`    |
| `release(outbound_id, amount)` / `release_native(...)` | any relayer                    | pays a withdrawal signed by `threshold` attesters; creates the `Released` PDA (seed = `outbound_id`) |

**Signatures.** The relayer puts one `Ed25519Program` instruction right before `release`; the
program reads it through the instructions sysvar and checks that every signature covers the exact
01 §12 Borsh message (`domain`, `program_id`, `outbound_id: u64`, `mint`, `recipient`, `amount: u64`),
comes from a current attester, and that no attester counts twice. The `Released` PDA makes a second
payout of the same id fail at account creation. A fixed daily bucket per asset caps releases.

PDAs: `config`, `asset` + mint, `vault` + mint, `deposit` + nonce (u64 LE), `released` +
outbound id (u64 LE). `packages/bridge-kit` (`solana.*`) builds the same addresses and instructions
for TypeScript.

## Build and test

The program builds in the official Anchor image, so no local Rust/Solana toolchain is needed:

```bash
docker run --rm -v "$PWD:/work" -w /work/contracts/solana-bridge solanafoundation/anchor:v0.32.1 \
  sh -c 'anchor build && cargo test --locked'          # from the repo root
pnpm --filter @degen/solana-bridge test:anchor          # program tests in LiteSVM against target/deploy/degen_bridge.so
```

- `cargo test`: the bech32 rules and the release message against `packages/config/vectors/bridge.json`,
  signature counting over Ed25519 instructions.
- LiteSVM (`tests/program.test.ts`): setup, deposits and receipts, limits, 2-of-3 releases of SOL
  and tokens (creating the recipient ATA), every signature failure, the daily window, attester
  rotation, pause, and a randomized vault-balance invariant.
- CI (`bridge-contracts` job) runs both and checks that `idl/degen_bridge.json` equals the build's
  `target/idl/degen_bridge.json`.

`.cargo/config.toml` resolves crates to versions the SBF toolchain's Cargo (1.84) supports.

## Program ids and keys

- **Local:** `HvMTjswZ5rN3hn6wNrQpTE3hhf75FoSxWMLfdWzvmkch` from `keys/local-program-keypair.json`.
  That keypair and `keys/local-usdc-mint-keypair.json` (the stand's test USDC mint) are **TEST
  ONLY**: they are public, exist so the stand has fixed addresses, and must never hold anything.
- **Devnet:** its own keypair, never committed. `declare_id!` and `Anchor.toml` carry the local id,
  so a devnet deploy rebuilds with the devnet id first; the procedure is in
  `services/bridge-attester/SETUP.md` (**UNVERIFIED** until done once with a real round trip).
