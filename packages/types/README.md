# @degen/types

DTOs of the Indexer API, WebSocket protocol types and the `window.degen` wallet provider interface.

The source of truth is `docs/knowledge/02-interfaces.md`; the files here are **verbatim** copies of its TypeScript
blocks:

| File              | 02 section | What                                                                                      |
| ----------------- | ---------- | ----------------------------------------------------------------------------------------- |
| `src/api.ts`      | §2         | DTOs (`Token`, `TokenStats`, `Trade`, `Pool`, `Portfolio`, NFT, names, explorer, social…) |
| `src/ws.ts`       | §4         | WS channels, per-channel payload (`WsData<C>`), client/server messages, `WS_LIMITS`       |
| `src/provider.ts` | §5         | `DegenProvider` (`window.degen`) and `EncodeObjectJson`                                   |

## Usage

```ts
import type { TokenWithStats, WsData, DegenProvider } from '@degen/types';
import { WS_LIMITS } from '@degen/types';
```

Amounts are integer strings in base units (`Amount`), decimals are strings (`Dec`): never convert them to `number`
for money math — use `BigInt` (02 §1.1–§1.2).

## Changing a contract

1. Edit the TS block in `docs/knowledge/02-interfaces.md` and add a row to §13 (with the affected blocks).
2. Copy the block here verbatim, bump the minor version in `package.json`, add a `CHANGELOG.md` entry.
3. `pnpm --filter @degen/types test` — the verbatim, export-snapshot and changelog tests must pass
   (update the export snapshot with `pnpm --filter @degen/types exec vitest run -u` when exports change on purpose).

## Scripts

| Command                                | What                                                       |
| -------------------------------------- | ---------------------------------------------------------- |
| `pnpm --filter @degen/types typecheck` | `tsc --noEmit`                                             |
| `pnpm --filter @degen/types test`      | verbatim check against 02, export snapshot, changelog sync |
