/** Interfaces between the attester loops and the chains (fakes implement them in tests). */
import type { bridgeV1 } from '@degen/proto-ts';

/** A finalized deposit on an external chain, as the attester votes it on x/bridge. */
export interface ExternalDeposit {
  chain: string;
  /** EVM tx hash (0x + 64 lowercase hex) or Solana signature (base58). */
  originTxId: string;
  /** EVM: block-level log index. Solana: position among the program's deposit events in the transaction. */
  eventIndex: number;
  /** EIP-55 token (zero address for ETH) or base58 mint (`111…1` for SOL). */
  originAsset: string;
  amount: bigint;
  recipient: string;
  nonce: bigint;
}

/** What a release pays: the fields of an x/bridge Outbound the external contract checks. */
export interface ReleaseOrder {
  id: bigint;
  chain: string;
  /** Origin asset (token / mint) the withdrawal pays out. */
  asset: string;
  /** Destination address (EIP-55 or base58). */
  recipient: string;
  amount: bigint;
}

export interface ExternalChain {
  readonly id: string;
  readonly kind: 'evm' | 'solana';
  /** This attester's signer on the chain: EIP-55 address or base58 public key. */
  readonly signer: string | null;
  /**
   * Finalized deposits after `cursor` (EVM: last scanned block, Solana: last processed nonce; null = start), in
   * order, and the cursor to store once all of them are voted. `lag` is what is left to scan.
   */
  scan(cursor: string | null): Promise<{ deposits: ExternalDeposit[]; next: string; lag: number }>;
  /** Bytes x/bridge returns as `release_payload` for this order (EVM digest / Solana message). */
  releasePayload(o: ReleaseOrder): Uint8Array;
  /** This attester's release signature (EVM 65 bytes, Solana 64 bytes). */
  sign(payload: Uint8Array): Promise<Uint8Array>;
  isReleased(id: bigint): Promise<boolean>;
  /** Pays the order with `signatures` (signer → signature from x/bridge); returns the tx id. */
  release(
    o: ReleaseOrder,
    signatures: Array<{ signer: string; signature: Uint8Array }>,
  ): Promise<string>;
  /** Balance held for `asset` by the bridge (vault), in base units. */
  locked(asset: string): Promise<bigint>;
  /** Native balance of this instance's relayer wallet (base units); null without a relayer key. */
  gasBalance(): Promise<{ wallet: string; balance: bigint } | null>;
  paused(): Promise<boolean>;
  /** Guardian pause; throws when this attester has no guardian key for the chain. */
  pause(reason: string): Promise<string>;
}

/** Errors the loops treat as "try again later, keep the cursor". */
export class TransientError extends Error {
  override name = 'TransientError';
}

/** The Degen side. */
export interface DegenPort {
  /** Operator address of this attester. */
  readonly address: string;
  params(): Promise<bridgeV1.Params>;
  status(): Promise<bridgeV1.QueryStatusResponse>;
  inbound(
    chain: string,
    originTxId: string,
    eventIndex: number,
  ): Promise<bridgeV1.QueryInboundResponse | null>;
  outbound(id: bigint): Promise<bridgeV1.QueryOutboundResponse | null>;
  outboundsByStatus(chain: string, status: bridgeV1.OutboundStatus): Promise<bridgeV1.Outbound[]>;
  limits(ta: string): Promise<bridgeV1.QueryLimitsResponse | null>;
  /**
   * Submits a vote. Resolves 'submitted' or 'duplicate' (already voted / already minted); rejects with
   * TransientError while paused or on network errors, and with `RejectedError` when the chain refuses the payload.
   */
  submitInbound(d: ExternalDeposit): Promise<'submitted' | 'duplicate'>;
  submitOutboundSig(id: bigint, signature: Uint8Array): Promise<'submitted' | 'duplicate'>;
  /** Guardian MsgPause; throws without a guardian key. */
  pause(reason: string): Promise<string>;
  /** Native DEGEN balance of the operator account (pays vote and signature fees), base units. */
  gasBalance(): Promise<bigint>;
}

/** x/bridge refused the message for a reason other than a pause. */
export class RejectedError extends Error {
  override name = 'RejectedError';
  constructor(readonly reason: string) {
    super(reason);
  }
}
