/**
 * RPC block + block_results → ParsedBlock: tx hashes, signer, fee, memo and messages decoded from
 * the tx bytes; events with their position (event_index) and message index.
 */
import { sha256 } from '@noble/hashes/sha2.js';
import { decodeTxRaw } from '@cosmjs/proto-signing';
import { PubKey } from 'cosmjs-types/cosmos/crypto/secp256k1/keys';
import { DENOM } from '@degen/config';
import { pubkeyToAddress } from '@degen/sdk/address';
import { attrsOf, type Attrs } from '@degen/service-shared';
import type { RpcBlock, RpcBlockResults, RpcEvent } from './rpc.ts';

export interface Ev {
  type: string;
  attrs: Attrs;
  /** position in the tx (or in finalize_block_events) */
  index: number;
  /** msg_index attribute: null for ante (fee) events and block events */
  msgIndex: number | null;
}

export interface ParsedMsg {
  typeUrl: string;
  value: Uint8Array;
}

export interface ParsedTx {
  hash: string;
  idx: number;
  code: number;
  codespace: string;
  log: string;
  gasUsed: number;
  gasWanted: number;
  memo: string;
  /** native denom part of the fee */
  fee: bigint;
  signer: string;
  msgs: ParsedMsg[];
  events: Ev[];
}

export interface ParsedBlock {
  height: number;
  hash: string;
  time: Date;
  chainId: string;
  proposer: string;
  txs: ParsedTx[];
  finalize: Ev[];
  /** consensus addresses (upper hex) that signed the previous block */
  signers: string[];
  gasUsed: number;
  gasWanted: number;
}

const toHex = (b: Uint8Array) => Buffer.from(b).toString('hex').toUpperCase();

export function parseEvents(list: RpcEvent[] | null | undefined): Ev[] {
  return (list ?? []).map((e, index) => {
    const attrs = attrsOf(e.attributes);
    const mi = attrs.msg_index;
    return {
      type: e.type,
      attrs,
      index,
      msgIndex: mi !== undefined && /^\d+$/.test(mi) ? Number(mi) : null,
    };
  });
}

function signerOf(
  bytes: Uint8Array,
  events: Ev[],
): { signer: string; memo: string; fee: bigint; msgs: ParsedMsg[] } {
  let memo = '';
  let fee = 0n;
  let msgs: ParsedMsg[] = [];
  let signer = '';
  try {
    const tx = decodeTxRaw(bytes);
    memo = tx.body.memo ?? '';
    msgs = tx.body.messages.map((m) => ({ typeUrl: m.typeUrl, value: m.value }));
    for (const c of tx.authInfo.fee?.amount ?? [])
      if (c.denom === DENOM.base) fee += BigInt(c.amount);
    const pk = tx.authInfo.signerInfos[0]?.publicKey;
    if (pk && pk.typeUrl === '/cosmos.crypto.secp256k1.PubKey')
      signer = pubkeyToAddress(PubKey.decode(pk.value).key);
  } catch {
    /* not decodable: fall back to events */
  }
  if (!signer) {
    const t = events.find((e) => e.type === 'tx' && e.attrs.fee_payer);
    const m = events.find((e) => e.type === 'message' && e.attrs.sender);
    signer = t?.attrs.fee_payer ?? m?.attrs.sender ?? '';
  }
  return { signer, memo, fee, msgs };
}

export function parseBlock(b: RpcBlock, r: RpcBlockResults): ParsedBlock {
  const height = Number(b.block.header.height);
  if (Number(r.height) !== height)
    throw new Error(`block_results height ${r.height} != block ${height}`);
  const rawTxs = b.block.data.txs ?? [];
  const results = r.txs_results ?? [];
  if (rawTxs.length !== results.length)
    throw new Error(`block ${height}: ${rawTxs.length} txs but ${results.length} results`);
  let gasUsed = 0;
  let gasWanted = 0;
  const txs = rawTxs.map((b64, idx): ParsedTx => {
    const bytes = Buffer.from(b64, 'base64');
    const res = results[idx];
    if (!res) throw new Error(`block ${height}: missing result ${idx}`);
    const events = parseEvents(res.events);
    const { signer, memo, fee, msgs } = signerOf(bytes, events);
    const gu = Number(res.gas_used ?? 0);
    const gw = Number(res.gas_wanted ?? 0);
    gasUsed += gu;
    gasWanted += gw;
    return {
      hash: toHex(sha256(bytes)),
      idx,
      code: res.code ?? 0,
      codespace: res.codespace ?? '',
      log: res.log ?? '',
      gasUsed: gu,
      gasWanted: gw,
      memo,
      fee,
      signer,
      msgs,
      events,
    };
  });
  return {
    height,
    hash: b.block_id.hash.toUpperCase(),
    time: new Date(b.block.header.time),
    chainId: b.block.header.chain_id,
    proposer: b.block.header.proposer_address.toUpperCase(),
    txs,
    finalize: parseEvents(r.finalize_block_events),
    signers: (b.block.last_commit?.signatures ?? [])
      .filter((s) => s.block_id_flag === 2 && s.validator_address)
      .map((s) => s.validator_address.toUpperCase()),
    gasUsed,
    gasWanted,
  };
}
