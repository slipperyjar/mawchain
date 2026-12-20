/**
 * CosmJS Registry and AminoTypes for the chain: standard messages of the modules it runs, every
 * degen.*.v1 Msg, x/nft MsgSend. Also converts between EncodeObject and the proto3 JSON form the
 * wallet provider speaks (02 §5, `EncodeObjectJson`).
 */
import { Registry, type EncodeObject, type GeneratedType } from '@cosmjs/proto-signing';
import { AminoTypes, createDefaultAminoConverters } from '@cosmjs/stargate';
import type { EncodeObjectJson } from '@degen/types';
import { ValidationError } from '../errors.ts';
import { createDegenAminoConverters } from './amino.ts';
import { MSG_TYPES, lookupType } from './types.ts';

export * from './amino.ts';
export * from './types.ts';

/** A fresh Registry with every message type of the chain. */
export function createRegistry(): Registry {
  return new Registry([...MSG_TYPES].map(([url, t]) => [url, t as unknown as GeneratedType]));
}

/** AminoTypes for legacy amino signing (Keplr/Leap amino mode, Ledger). */
export function createAminoTypes(): AminoTypes {
  return new AminoTypes({ ...createDefaultAminoConverters(), ...createDegenAminoConverters() });
}

/** proto3 JSON (`EncodeObjectJson`, camelCase) → EncodeObject with a typed value. */
export function fromEncodeObjectJson(json: EncodeObjectJson): EncodeObject {
  const t = lookupType(json.typeUrl);
  if (!t) throw new ValidationError(`unknown message type ${json.typeUrl}`);
  return { typeUrl: json.typeUrl, value: t.fromJSON(json.value) };
}

/** EncodeObject → proto3 JSON for the wallet provider (`signAndBroadcast({ msgs })`). */
export function toEncodeObjectJson(obj: EncodeObject): EncodeObjectJson {
  const t = lookupType(obj.typeUrl);
  if (!t) throw new ValidationError(`unknown message type ${obj.typeUrl}`);
  return {
    typeUrl: obj.typeUrl,
    value: t.toJSON(t.fromPartial(obj.value)) as Record<string, unknown>,
  };
}

/** Protobuf bytes of an EncodeObject's value. */
export function encodeValue(obj: EncodeObject): Uint8Array {
  const t = lookupType(obj.typeUrl);
  if (!t) throw new ValidationError(`unknown message type ${obj.typeUrl}`);
  return t.encode(t.fromPartial(obj.value)).finish();
}
