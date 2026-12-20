/**
 * Legacy amino JSON converters for every degen.*.v1 Msg (Keplr and Leap sign in
 * SIGN_MODE_LEGACY_AMINO_JSON). Generated from the proto schema (src/generated/schema.ts) and
 * pinned by chain/app/amino_golden_test.go: the converter must produce exactly what the chain's
 * x/tx aminojson encoder produces from the same protobuf bytes, or the signature is rejected.
 *
 * Rules of the encoder (checked by the golden fixture):
 *  - keys are proto field names (or `amino.field_name`); CosmJS sorts them when serializing;
 *  - default values are omitted unless the field has `(amino.dont_omitempty)`: then a cosmos.Int
 *    becomes "0", a missing message its zero value, an empty list `null`;
 *  - int64/uint64 are quoted, int32/uint32 and enums are numbers, bytes are base64;
 *  - Timestamp is RFC 3339 (RFC 3339 with trimmed nanos when nanos ≠ 0), Duration is quoted nanoseconds.
 */
import type { AminoConverter } from '@cosmjs/stargate';
import { fromBase64, toBase64 } from '../bytes.ts';
import { ValidationError } from '../errors.ts';
import { MESSAGE_FIELDS, MSG_SPECS } from '../generated/schema.ts';
import type { FieldSpec, MessageFields, MsgSpec } from '../schema-types.ts';

type Obj = Record<string, unknown>;

/**
 * cosmos.nft.v1beta1.MsgSend (x/nft, used by the wallet to transfer NFTs). Not in chain/proto, so
 * written by hand; it has no amino name, and the encoder then uses the type URL as `type`.
 */
const EXTRA_FIELDS: Record<string, MessageFields> = {
  'cosmos.nft.v1beta1.MsgSend': [
    { name: 'class_id', json: 'classId', kind: 'string' },
    { name: 'id', json: 'id', kind: 'string' },
    { name: 'sender', json: 'sender', kind: 'string', scalar: 'cosmos.AddressString' },
    { name: 'receiver', json: 'receiver', kind: 'string', scalar: 'cosmos.AddressString' },
  ],
};

/** Specs of the non-degen messages the SDK converts itself (no CosmJS converter exists). */
export const EXTRA_MSG_SPECS: Record<string, MsgSpec> = {
  '/cosmos.nft.v1beta1.MsgSend': {
    type: 'cosmos.nft.v1beta1.MsgSend',
    module: 'nft',
    aminoName: '/cosmos.nft.v1beta1.MsgSend',
    signer: 'sender',
  },
};

/** Every message spec the SDK knows (degen + extras), by type URL. */
export const ALL_MSG_SPECS: Record<string, MsgSpec> = { ...MSG_SPECS, ...EXTRA_MSG_SPECS };

function fieldsOf(type: string): MessageFields {
  const f = MESSAGE_FIELDS[type] ?? EXTRA_FIELDS[type];
  if (!f) throw new ValidationError(`no schema for ${type}`);
  return f;
}

const TIMESTAMP = 'google.protobuf.Timestamp';
const DURATION = 'google.protobuf.Duration';
const ZERO_TIME = '0001-01-01T00:00:00Z';
const NANOS_PER_SECOND = 1_000_000_000n;

// ---------- Timestamp / Duration ----------

interface TimestampLike {
  seconds?: string | number | bigint;
  nanos?: number;
}

/** Go `time.Format(RFC3339 | RFC3339Nano)` of a Timestamp in UTC. */
export function timestampToRfc3339(ts: TimestampLike | undefined): string {
  const seconds = BigInt(ts?.seconds ?? 0);
  const nanos = ts?.nanos ?? 0;
  if (!Number.isInteger(nanos) || nanos < 0 || nanos >= 1e9) {
    throw new ValidationError(`timestamp nanos ${nanos} out of range`);
  }
  const ms = Number(seconds) * 1000;
  if (!Number.isSafeInteger(ms) || Math.abs(ms) > 253402300799000) {
    throw new ValidationError(`timestamp ${seconds}s is out of the RFC 3339 range`);
  }
  const base = new Date(ms).toISOString().replace(/\.\d{3}Z$/, '');
  if (nanos === 0) return `${base}Z`;
  return `${base}.${String(nanos).padStart(9, '0').replace(/0+$/, '')}Z`;
}

const RFC3339_RE =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?(Z|[+-]\d{2}:\d{2})$/;

/** RFC 3339 string → Timestamp (`seconds` as a string, ts-proto forceLong=string). */
export function rfc3339ToTimestamp(s: string): { seconds: string; nanos: number } {
  const m = RFC3339_RE.exec(s);
  if (!m) throw new ValidationError(`bad RFC 3339 time "${s}"`);
  const [, y, mo, d, h, mi, se, frac = '', tz] = m;
  const date = new Date(0);
  date.setUTCFullYear(Number(y), Number(mo) - 1, Number(d));
  date.setUTCHours(Number(h), Number(mi), Number(se), 0);
  let seconds = BigInt(Math.floor(date.getTime() / 1000));
  if (tz && tz !== 'Z') {
    const sign = tz.startsWith('-') ? -1n : 1n;
    const [oh, om] = tz.slice(1).split(':').map(BigInt) as [bigint, bigint];
    seconds -= sign * (oh * 3600n + om * 60n);
  }
  return { seconds: seconds.toString(), nanos: frac ? Number(frac.padEnd(9, '0')) : 0 };
}

function durationToAmino(d: TimestampLike | undefined): string {
  return (BigInt(d?.seconds ?? 0) * NANOS_PER_SECOND + BigInt(d?.nanos ?? 0)).toString();
}

function aminoToDuration(s: unknown): { seconds: string; nanos: number } {
  const total = BigInt(String(s ?? '0'));
  return {
    seconds: (total / NANOS_PER_SECOND).toString(),
    nanos: Number(total % NANOS_PER_SECOND),
  };
}

// ---------- scalars ----------

/** Message type of a `message` field (the generated schema always sets it for that kind). */
function typeOf(f: FieldSpec): string {
  if (!f.type) throw new ValidationError(`field ${f.name} has no message type in the schema`);
  return f.type;
}

function isDefault(f: FieldSpec, v: unknown): boolean {
  if (v === undefined || v === null) return true;
  switch (f.kind) {
    case 'string':
      return v === '';
    case 'bool':
      return v === false;
    case 'bytes':
      return (v as Uint8Array).length === 0;
    case 'int64':
    case 'uint64':
      return BigInt(v as string) === 0n;
    default:
      return v === 0;
  }
}

function scalarToAmino(f: FieldSpec, v: unknown): unknown {
  switch (f.kind) {
    case 'string':
      if (f.scalar === 'cosmos.Int' && (v === '' || v === undefined || v === null)) return '0';
      return v ?? '';
    case 'bool':
      return v ?? false;
    case 'bytes':
      return toBase64((v as Uint8Array | undefined) ?? new Uint8Array());
    case 'int64':
    case 'uint64':
      return BigInt((v as string | number | bigint | undefined) ?? 0).toString();
    default:
      return Number(v ?? 0);
  }
}

function scalarFromAmino(f: FieldSpec, v: unknown): unknown {
  switch (f.kind) {
    case 'string':
      return v === undefined || v === null ? '' : String(v);
    case 'bool':
      return v === true;
    case 'bytes':
      return typeof v === 'string' && v !== '' ? fromBase64(v) : new Uint8Array();
    case 'int64':
    case 'uint64':
      return v === undefined || v === null ? '0' : BigInt(v as string).toString();
    default:
      return v === undefined || v === null ? 0 : Number(v);
  }
}

// ---------- messages ----------

function messageToAmino(type: string, v: unknown): unknown {
  // A missing Timestamp is Go's zero time.Time, a present one counts from the Unix epoch.
  if (type === TIMESTAMP)
    return v === undefined || v === null ? ZERO_TIME : timestampToRfc3339(v as TimestampLike);
  if (type === DURATION) return durationToAmino(v as TimestampLike | undefined);
  return toAminoValue(type, (v ?? {}) as Obj);
}

function messageFromAmino(type: string, v: unknown): unknown {
  if (type === TIMESTAMP) return rfc3339ToTimestamp(String(v));
  if (type === DURATION) return aminoToDuration(v);
  return fromAminoValue(type, (v ?? {}) as Obj);
}

/** ts-proto value (camelCase) → amino JSON value (snake_case) of a message type. */
export function toAminoValue(type: string, value: Obj): Obj {
  const out: Obj = {};
  for (const f of fieldsOf(type)) {
    const key = f.aminoName ?? f.name;
    const v = value[f.json];
    if (f.repeated) {
      const arr = (v as unknown[] | undefined) ?? [];
      if (arr.length === 0) {
        if (f.keep) out[key] = null;
        continue;
      }
      out[key] = arr.map((x) =>
        f.kind === 'message' ? messageToAmino(typeOf(f), x) : scalarToAmino(f, x),
      );
      continue;
    }
    if (f.kind === 'message') {
      if (v === undefined || v === null) {
        if (f.keep) out[key] = messageToAmino(typeOf(f), undefined);
        continue;
      }
      out[key] = messageToAmino(typeOf(f), v);
      continue;
    }
    if (isDefault(f, v) && !f.keep) continue;
    out[key] = scalarToAmino(f, v);
  }
  return out;
}

/** amino JSON value → ts-proto value (missing fields get their proto3 defaults). */
export function fromAminoValue(type: string, amino: Obj): Obj {
  const out: Obj = {};
  for (const f of fieldsOf(type)) {
    const v = amino[f.aminoName ?? f.name];
    if (f.repeated) {
      const arr = Array.isArray(v) ? v : [];
      out[f.json] = arr.map((x) =>
        f.kind === 'message' ? messageFromAmino(typeOf(f), x) : scalarFromAmino(f, x),
      );
      continue;
    }
    if (f.kind === 'message') {
      // A kept Timestamp at the zero time was absent in the protobuf message (see messageToAmino).
      const absent = v === undefined || (f.keep && f.type === TIMESTAMP && v === ZERO_TIME);
      out[f.json] = absent ? undefined : messageFromAmino(typeOf(f), v);
      continue;
    }
    out[f.json] = scalarFromAmino(f, v);
  }
  return out;
}

/** CosmJS AminoConverters for every degen Msg and the extras (x/nft MsgSend). */
export function createDegenAminoConverters(): Record<string, AminoConverter> {
  const out: Record<string, AminoConverter> = {};
  for (const [typeUrl, spec] of Object.entries(ALL_MSG_SPECS)) {
    out[typeUrl] = {
      aminoType: spec.aminoName,
      toAmino: (value: Obj) => toAminoValue(spec.type, value),
      fromAmino: (value: Obj) => fromAminoValue(spec.type, value),
    };
  }
  return out;
}
