# A hot key leaked

A server key or mnemonic ended up in a chat, a log, a screenshot, a public repo or on a
compromised machine. Treat it as stolen: **rotate, do not argue about the odds.**

| Key                                                           | Env / place                            | Max loss                              | Section                                                              |
| ------------------------------------------------------------- | -------------------------------------- | ------------------------------------- | -------------------------------------------------------------------- |
| Faucet hot key                                                | `FAUCET_MNEMONIC` on the faucet server | the hot balance (bounded top-ups)     | §1                                                                   |
| Attester keys (operator, EVM signer, Solana signer, relayers) | attester servers                       | with 2 of 3: arbitrary mints/releases | §2                                                                   |
| Guardian / bridge owner                                       | hardware wallet or multisig            | pause abuse, attester set change      | §2                                                                   |
| Badge minter                                                  | `BADGE_MINTER_MNEMONIC` in Netlify     | fake badges                           | §3                                                                   |
| `treasury-op`                                                 | operations                             | campaign and liquidity reserves       | §4                                                                   |
| Telegram bot KEK (P18, when built)                            | bot server                             | every bot user's key                  | §5                                                                   |
| Validator consensus key                                       | validator server                       | double sign                           | [validator-migration.md](validator-migration.md), never run it twice |

## 1. Faucet hot key

1. Pause claims: set `FAUCET_PAUSED=true` and restart the faucet service (the app shows the paused
   state; claims queue nothing).
2. Move what is left to the reserve: `degend tx bank send faucet <reserve> <balance-fee>`.
3. Create a new key offline, put it into the vault and `FAUCET_MNEMONIC`, fund it with one bounded
   top-up (`services/faucet/SETUP.md` §2), unpause.
4. Watch the old address: anything that still moves from it is the thief; note the receiving
   addresses in the incident thread and hide their profiles if they spam ([spam-wave.md](spam-wave.md)).

## 2. Attester, relayer, guardian

Pause the bridge first ([bridge.md](bridge.md) §1), then rotate on every side in the order of
[bridge.md](bridge.md) §4. Unpause only after reconciliation is green on every asset.

## 3. Badge minter

A collection is admin-minted only by its creator, and the creator cannot change
(`apps/quests/SETUP.md` §5). New key → `badges:create` for the next season → move the old key's
gas out → replace `BADGE_MINTER_MNEMONIC` in Netlify. List badges the old key minted after the leak
time from `nftlaunch.EventAdminMinted` and announce them as void in the quests FAQ.

## 4. `treasury-op`

Move the reserves to a fresh key at once (a multisig if one is ready), then rotate the operations
tooling (`infra/ansible` vault). Announce nothing about amounts.

## 5. Bot KEK (P18)

Stop the bot, rotate the KEK, force every user to re-create or re-import their bot wallet; the old
encrypted keys must be considered readable.

## Always

- Rotate every **other** secret that was in the same place (the same `.env`, the same screenshot).
- Remove the leaked value from where it leaked (delete the message, purge the log, rewrite the
  commit only if it is not public; a public commit stays leaked).
- If a process failed, write the incident in a private security advisory (GitHub → Security → Advisories → New draft advisory).
