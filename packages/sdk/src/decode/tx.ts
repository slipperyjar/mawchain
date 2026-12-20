/**
 * Raw tx bytes (`TxRaw`, as stored in a block) → hash, body and fee, messages still packed as `Any`
 * for `decodeMsg`. Scan (P09) decodes messages this way because protobuf bytes always round-trip,
 * including nested `Any` values the REST JSON form cannot carry. Strings are untrusted: the memo is
 * returned as is and must be cleaned before display (`cleanText`).
 */
import { sha256 } from '@noble/hashes/sha2.js';
import { AuthInfo, TxBody, TxRaw } from 'cosmjs-types/cosmos/tx/v1beta1/tx';
import { toHex } from '../bytes.ts';
import type { AnyLike } from './index.ts';

export interface RawTxView {
  /** Uppercase hex SHA-256 of the bytes: the CometBFT tx hash. */
  hash: string;
  messages: AnyLike[];
  memo: string;
  timeoutHeight: string;
  fee: {
    amount: Array<{ denom: string; amount: string }>;
    gasLimit: string;
    payer: string;
    granter: string;
  };
  signerCount: number;
}

/** Decodes `TxRaw` bytes. Throws on bytes that are not a Cosmos tx. */
export function decodeTxBytes(bytes: Uint8Array): RawTxView {
  const raw = TxRaw.decode(bytes);
  const body = TxBody.decode(raw.bodyBytes);
  const auth = AuthInfo.decode(raw.authInfoBytes);
  return {
    // same as txHashOf in tx.ts, kept local so this subpath stays free of the signing stack
    hash: toHex(sha256(bytes)).toUpperCase(),
    messages: body.messages.map((m) => ({ typeUrl: m.typeUrl, value: m.value })),
    memo: body.memo,
    timeoutHeight: body.timeoutHeight.toString(),
    fee: {
      amount: (auth.fee?.amount ?? []).map((c) => ({ denom: c.denom, amount: c.amount })),
      gasLimit: (auth.fee?.gasLimit ?? 0n).toString(),
      payer: auth.fee?.payer ?? '',
      granter: auth.fee?.granter ?? '',
    },
    signerCount: auth.signerInfos.length,
  };
}
