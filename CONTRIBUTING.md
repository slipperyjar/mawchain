# Contributing

MAW Chain is a Cosmos SDK L1 and the apps around it: wallet, swap, bridge, trading terminal, screener, launchpad,
NFT market, explorer and faucet, names, hub and docs. One config, one SDK, one indexer and one design system tie
them together. This file is the short list of rules every change follows.

Everything in the repository is in English: code, comments, UI text, docs, commit messages, branch names, PR titles
and descriptions.

## Sources of truth

Read the relevant part before you change anything:

- [`docs/knowledge/00-overview.md`](docs/knowledge/00-overview.md): the ecosystem, architecture, stack, monorepo
  layout, ports, glossary and quality rules.
- [`docs/knowledge/01-chain-spec.md`](docs/knowledge/01-chain-spec.md): network parameters, addresses and token
  addresses, denominations, every module (messages, parameters, events) and errors.
- [`docs/knowledge/02-interfaces.md`](docs/knowledge/02-interfaces.md): DTOs, REST, WS, the wallet provider,
  ADR-036 sign-in, media, canonical links, test vectors.
- [`docs/knowledge/03-design-system.md`](docs/knowledge/03-design-system.md): tokens, fonts, components, copy and
  anti-patterns.
- [`docs/knowledge/04-roadmap.md`](docs/knowledge/04-roadmap.md): the dependency graph, milestones, block status and
  the freeze list.
- [`packages/config/chain.json`](packages/config/chain.json): the single source of network parameters.

If two sources disagree, raise it in the PR instead of picking one.

## How a change is made

1. **Work by block.** Each block (P00–P19, `waitlist`) has a row in `04-roadmap.md` §3 with its dependencies.
   Check that the blocks you depend on are done; if one is not, build against the contract in 02 and mark the mock
   `MOCK` in code and in the roadmap.
2. **Ship working code.** No TODOs, stubs, lorem ipsum or buttons that do nothing.
3. **Never hardcode network parameters.** Name, prefix, denom, chain ID, domains and ports come from `@degen/config`
   (in Go, from the generated `chain/app/params`). Public values change only in `chain.json`, followed by
   `pnpm codegen`.
4. **Changing a contract** (a module message or event, a DTO, an endpoint, a WS channel, the provider, a link)?
   Update 01 or 02, add a changelog row and list the affected blocks.
5. **Deliver a block as a set:** code and tests; a `README.md` (what it is, how to run it, env, routes); a `SETUP.md`
   when manual setup is needed; `.env.example` with empty values; updated `04-roadmap.md` and `DECISIONS.md` (format
   "**decision** — why"); a "what to check by hand" list in the PR.
6. **Pin versions.** When a block starts, check the current stable versions of its key dependencies and record them
   in `DECISIONS.md`.
7. **Mark what is unverified.** Anything not checked against a live network, an external API or a real device is
   marked `UNVERIFIED`.

## Security

- **User keys never leave the client** (the wallet or the trading wallet in the browser). The only exception is the
  optional P18 bot: testnet only and clearly labelled.
- **Server secrets live only in server env.** No `VITE_` variables for secrets; `.env.example` holds no real values.
- **The chain or the server decides amounts, rewards and fees.** The client sends only an intent.
- **Money is integer base units only** (`sdk.Int`, `BigInt`). No floats. Rounding always favours the pool or the
  protocol.
- **User text is untrusted:** token names and descriptions, comments, NFT metadata, name records. Escape it, strip
  control, bidi and zero-width characters, never use `dangerouslySetInnerHTML`.
- **The bridge is testnet-only and federated.** Do not promise mainnet-grade security.
- **A validator key never runs on two machines at once** (double signing).
- **A key that was ever pasted into a chat, an issue or a commit is rotated.**

Found a vulnerability? Do not open a public issue: see [SECURITY.md](SECURITY.md).

## Honesty

- Every app page carries the TESTNET strip ("Tokens have no value") and the footer "Testnet. Not financial advice."
  The pre-launch site is the one exception (03 §11.4).
- The main unit is the native coin. USD is shown only with a `SIM` badge.
- Campaign points have "no promised value".
- Third-party brands and logos are not used in the UI, the code or marketing.

## Design

Components come only from `@degen/ui`; raw colours live only in its token files. Mobile first: most traffic comes
from the X in-app browser.

## Branches

Work happens on `dev`. Every change reaches `main` through a pull request from `dev` to `main`, merged with
"Squash and merge". Keep `dev` after the merge and bring it up to date with `main` before the next change.

## Checks before a PR

```bash
pnpm codegen            # must leave no diff
pnpm lint && pnpm typecheck && pnpm test
make -C chain test      # when chain/ changed
pnpm vectors:check      # when an address, signing or hashing path changed
```

The PR description lists what changed, how to run and check it, what is mocked or `UNVERIFIED`, which contracts
changed and which blocks they affect.
