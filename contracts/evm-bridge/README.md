# contracts/evm-bridge — DegenBridge.sol

EVM side of the federated testnet bridge (block **P14**), a Foundry project. Base Sepolia on the
testnet, anvil on the local stand. **Testnet only**: the attesters are a federated set we run; do
not send mainnet assets and do not read anything here as a mainnet security claim.

## What the contract does

- `deposit(token, amount, recipient)` locks an ERC-20 (approve first; fee-on-transfer and rebasing
  tokens are refused with `UnsupportedToken`), `depositNative(recipient)` locks ETH. Both check the
  asset's `minAmount`/`maxPerTx`, a minimal shape of the Degen recipient (prefix from `chain.json`,
  bech32 charset and length; the attesters run the full check) and emit
  `Deposit(nonce, token, sender, recipient, amount)`.
- `release(outboundId, token, recipient, amount, signatures)` pays a withdrawal signed by at least
  `threshold` distinct attesters over the 01 §12 payload:
  `keccak256(abi.encode(domain, chainId, address(this), outboundId, token, recipient, amount))`,
  EIP-191 signed, 65-byte `r‖s‖v`, low-s only. Each `outboundId` pays once (`released[id]`), and a
  fixed daily bucket per asset caps the releases (`DailyLimitExceeded`). Anyone may relay.
- `pause(reason)` by the guardian (the attester auto-pause key) or the owner stops deposits and
  releases; only the guardian unpauses. `setAttesters`, `setAsset`, `setGuardian` belong to the
  owner (`Ownable2Step`).

Versions and the reasoning behind each choice: `DECISIONS.md`, section P14.

## Commands

```bash
pnpm i                                          # OpenZeppelin 5.6.1 from npm (no git submodules)
cd contracts/evm-bridge
forge build
forge test                                      # unit, fuzz (signatures, replays, limits) and invariants
FOUNDRY_PROFILE=ci forge test                   # 4096 fuzz runs, as in CI
pnpm --filter @degen/evm-bridge abi             # writes packages/bridge-kit/src/evm/abi.generated.ts
```

Offline machines: put solc 0.8.30 somewhere and run with `FOUNDRY_SOLC=/path/to/solc-0.8.30
FOUNDRY_OFFLINE=true`. CI checks that the committed ABI matches `forge inspect` output.

## Files

| File                               | What                                                                                          |
| ---------------------------------- | --------------------------------------------------------------------------------------------- |
| `src/DegenBridge.sol`              | the bridge                                                                                    |
| `src/TestToken.sol`                | TEST ONLY mintable ERC-20 for the local stand (`mint` is owner-only)                          |
| `script/Deploy.s.sol`              | deploys the bridge for one network of `bridge.json` and registers its assets (env below)      |
| `test/DegenBridge.t.sol`           | unit tests                                                                                    |
| `test/DegenBridge.fuzz.t.sol`      | fuzz: deposit range, recipient mutations, a release pays once, tampered fields, attester sets |
| `test/DegenBridge.invariant.t.sol` | invariants: vault = deposits − releases, no replay, the release window stays within its limit |
| `test/Vectors.t.sol`               | `packages/config/vectors/bridge.json` (the same payloads the Go module and the attesters use) |
| `test/utils/`                      | a minimal `Vm` interface and test base (no forge-std dependency)                              |
| `scripts/abi.mjs`                  | ABI → typed constant for viem                                                                 |

## Deploy

`script/Deploy.s.sol` reads `chain.json` (domain, recipient prefix) and `bridge.json` (assets and
limits of the network) and takes the rest from env:

| Env                    | What                                                                                  |
| ---------------------- | ------------------------------------------------------------------------------------- |
| `DEPLOYER_PRIVATE_KEY` | deployer; pays gas                                                                    |
| `BRIDGE_ENV`           | `local`, `devnet` or `testnet` (the `bridge.json` network set)                        |
| `BRIDGE_CHAIN`         | chain id in `bridge.json`, e.g. `base-sepolia`                                        |
| `BRIDGE_GUARDIAN`      | guardian EVM address (auto-pause key of the reconciling attester)                     |
| `BRIDGE_ATTESTERS`     | comma-separated attester EVM signers, in the order of x/bridge params                 |
| `BRIDGE_THRESHOLD`     | signatures required (2 of 3 on the testnet, TUNE)                                     |
| `BRIDGE_ADMIN`         | optional owner; defaults to the deployer, another owner must call `acceptOwnership()` |

Base Sepolia: the full procedure (keys, verification, writing the address back into `bridge.json`
and x/bridge params) is in `services/bridge-attester/SETUP.md`. The Base Sepolia deployment is
**UNVERIFIED** until it has been done once with a real round trip.
