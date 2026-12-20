# @degen/proto-ts — Protobuf TS types

TypeScript types and binary/JSON codecs for the `degen.<module>.<version>` protobufs, generated from
`chain/proto` by `buf` + `ts-proto` (P01 §4). Consumed by `@degen/sdk` (P05) and the indexer (P06).

## Usage

```ts
import { tokenV1 } from '@degen/proto-ts';
// or a single package
import { MsgCreateToken, typeUrls, eventTypes } from '@degen/proto-ts/degen/token/v1';

const msg = MsgCreateToken.fromPartial({
  creator,
  salt,
  symbol: 'PEPE',
  name: 'Pepe',
  decimals: 6,
  initialSupply: '1000000',
});
const any = { typeUrl: typeUrls.MsgCreateToken, value: MsgCreateToken.encode(msg).finish() };
```

- Integers: `int64`/`uint64` and `sdk.Int` fields are **strings** (`forceLong=string`), never `number`.
- Timestamps stay `{ seconds: string; nanos: number }` (`useDate=false`).
- Enums are TS enums; `toJSON` gives the proto names (`ORIGIN_STANDARD`).
- Each package index also exports `PROTOBUF_PACKAGE`, `typeUrls` (Msg service requests) and `eventTypes`
  (ABCI event types of the typed events, as emitted by the chain).

## Generate

```bash
pnpm codegen:proto      # or `pnpm codegen` (chain.json + proto), or `make -C chain proto-ts`
```

`scripts/generate.ts` runs `buf generate --template chain/proto/buf.gen.ts.yaml` for every
`chain/proto/degen/<module>/<version>` directory (depinject `module/v1` configs are skipped), then writes the
package indexes and `src/index.ts`. Everything under `src/generated/` and `src/index.ts` is generated: do not edit.
Generation is offline: `buf` and `protoc-gen-ts_proto` come from `node_modules`, third-party protos are vendored in
`chain/proto/third_party` (see `chain/scripts/proto-vendor.sh`).

CI runs `pnpm codegen` and fails on any diff, so commit the regenerated files with the proto change.

## Tests

`pnpm --filter @degen/proto-ts test`: codec round trips, string integers, and a golden encoding of
`MsgCreateToken` shared with the Go test `chain/x/token/types/wire_test.go`, so the Go and TS codecs cannot drift.

## Env

None.
