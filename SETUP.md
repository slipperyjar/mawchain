# SETUP — manual environment setup (P00)

What you need to install once on your machine to work with the Degen Chain monorepo.

## 1. Tools

| What             | Version                         | How to install                                                                         |
| ---------------- | ------------------------------- | -------------------------------------------------------------------------------------- |
| Node.js          | 22 LTS                          | `nvm install 22 && nvm use` (the root has an `.nvmrc`)                                 |
| pnpm             | 12.26.0 (from `packageManager`) | `corepack enable`: corepack picks the right version by itself                          |
| Docker + compose | compose v2.24+                  | Docker Desktop (macOS/Windows) or Docker Engine + `docker-compose-plugin` (Linux)      |
| Go               | 1.26.11+                        | https://go.dev/dl/ (the chain and `pnpm go:params-check`); details in `chain/SETUP.md` |
| Git              | any recent                      |                                                                                        |

Check:

```bash
node -v            # v22.x
pnpm -v            # 12.26.0
docker compose version
go version
```

## 2. First run

```bash
pnpm i
pnpm codegen                 # nothing should change: generated files are already in the repo
pnpm lint && pnpm typecheck && pnpm test
pnpm dev:stack               # starts degend, postgres and redis, waits until healthy, prints a URL table
pnpm e2e                     # e2e against the running localnet
pnpm dev:stack:down          # stop (data is kept)
```

`pnpm dev:stack:reset` deletes the volumes: the indexer database and (after P01) the chain state with genesis are created anew.

## 3. Local overrides (optional)

If port 5432 or 6379 is already taken (for example by a local Postgres), copy `infra/localnet/.env.example` to
`infra/localnet/.env` and set `LOCALNET_PG_PORT` / `LOCALNET_REDIS_PORT`. Empty values mean "default".

P00 needs no secrets. `.env` is never committed: `.gitignore` allows only `.env.example`.

## 4. Rebrand

The public name, prefix, denom, ticker and domain change only like this:

```bash
pnpm rename --name "Trench Net" --prefix trench --denom utrench --display TRENCH --domain trench.xyz
pnpm test
```

The script edits `packages/config/chain.json`, regenerates files and prints the freeze list (04-roadmap §4). Chain ID and
`coinType` are edited in `chain.json` by hand, then `pnpm codegen`. A trial rebrand is reverted with `git checkout -- .`.

## 5. GitHub

Repository: public `slipperyjar/mawchain`, default branch `main`. Security reports arrive through GitHub's
private vulnerability reporting: turn it on in Settings → Code security → Private vulnerability reporting.

1. CI (`.github/workflows/ci.yml`) runs by itself on push to `main` and on every PR. It needs no secrets.
2. E2E (`.github/workflows/e2e.yml`) is started by hand: Actions → E2E → Run workflow; the `profiles` field can be
   `chain data`, `chain` or `none` (empty means auto-detect).
3. For commits to count toward your account, the commit author is `slipperyjar`
   `<210299795+slipperyjar@users.noreply.github.com>`. For your own local commits:
   `git config user.name slipperyjar && git config user.email 210299795+slipperyjar@users.noreply.github.com`.

## 6. Error → cause

| Error                                                                      | Cause and what to do                                                                                                                                               |
| -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `Exec format error (os error 8)` on `pnpm typecheck` / `pnpm test` (turbo) | pnpm 12 was installed by "self-switching" from pnpm 10 and stayed a sh script without a shebang. Install pnpm through `corepack enable` or `npm i -g pnpm@12.26.0` |
| `ERR_PNPM_IGNORED_BUILDS`                                                  | a new dependency has an install script. Review the package and add it to `allowBuilds` in `pnpm-workspace.yaml` (`pnpm approve-builds <pkg>`)                      |
| pnpm added `minimumReleaseAgeExclude` to `pnpm-workspace.yaml`             | the package version is less than a day old. Remove the exclusions and install the previous version                                                                 |
| `codegen drift` / `Working tree is dirty after codegen` in CI              | `chain.json` was changed without `pnpm codegen`, or a generated file was edited by hand. Run `pnpm codegen` and commit                                             |
| `chain.json is invalid: …`                                                 | a value fails the schema or the rules (`pnpm config:validate` shows which one)                                                                                     |
| `Bind for 127.0.0.1:5432 failed: port is already allocated`                | the port is taken. Set `LOCALNET_PG_PORT` in `infra/localnet/.env`                                                                                                 |
| `env_file … required` / `unknown field "path"` from compose                | docker compose is older than v2.24. Update Docker                                                                                                                  |
| `Docker with the compose plugin is required`                               | Docker is not installed or not running                                                                                                                             |
| `not healthy after 180s: postgres`                                         | the first run pulls images longer than usual. Retry or raise `LOCALNET_WAIT_TIMEOUT`                                                                               |
| `go is not installed` in `pnpm go:params-check`                            | install Go (section 1)                                                                                                                                             |
| `vectors:check failed: … is missing but Pxx is marked ✅`                  | the generator block is marked done but the vector file is missing. Generate the vector in that block                                                               |

## Servers (P04)

Deploying devnet and testnet on VPSes, DNS, vault, Telegram alerts and the "error → cause" table are in
[infra/SETUP.md](infra/SETUP.md). What to do on failures: [infra/runbooks/](infra/runbooks/README.md).
