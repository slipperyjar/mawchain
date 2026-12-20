# @degen/service-shared — code shared by the indexer and the API

Block **P06**. Private workspace package (not published) used by `services/indexer` and `services/api`, so both
compute everything the same way.

| Module                               | What                                                                                                      |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------- |
| `migrations/NNNN_*.sql`              | the Postgres schema (applied by the indexer on start, `migrate` command)                                  |
| `db.ts`                              | postgres.js connection (`numeric` stays a string, `int8` → number) and `migrate()` under an advisory lock |
| `redis.ts`                           | ioredis, key names, the Lua WS publisher (per-channel `seq` + ready frame), locks                         |
| `channels.ts`                        | WS channel names and validation (02 §4)                                                                   |
| `calc.ts`                            | money math in `BigInt`: prices, candles, PnL, curve trades (DEGEN side), ratios as decimal strings        |
| `dto.ts`, `schemas.ts`, `queries.ts` | DB rows → DTOs of `@degen/types` and their zod schemas (API response validation)                          |
| `coins.ts`, `modules.ts`, `rest.ts`  | denoms and module accounts, chain REST helpers with pagination                                            |
| `env.ts`                             | env of both services (names, defaults, validation, `missing` list for `/healthz`)                         |
| `log.ts`, `metrics.ts`               | pino logger, Prometheus registry and `/metrics` server                                                    |
| `testing.ts`                         | integration-test helpers: a database and Redis DB per suite                                               |
| `scripts/bundle.ts`                  | esbuild bundle of a service into `services/<svc>/dist/main.js` (used by the Dockerfiles)                  |

```bash
pnpm --filter @degen/service-shared test                      # calc, channels, dto, env
DATABASE_URL=postgres://… pnpm --filter @degen/service-shared migrate
```

Rules: money only as `BigInt` and integer strings, rounding in favour of the pool or protocol; prices and quote
values are decimal strings (02 §1.1–§1.2). Rules for postgres.js that bit us are in `DECISIONS.md` (P06).
