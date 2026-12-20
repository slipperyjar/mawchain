/**
 * TxManager: sign, broadcast and confirm transactions fast and in order.
 *
 * - account number and sequence are cached and incremented locally, so several trades can be
 *   sent back to back without waiting for blocks; sign + broadcast run one at a time;
 * - "account sequence mismatch" (sdk code 32) re-reads the account and retries once;
 * - gas comes from the per-message cache (seeded with the P02 ceilings) or simulate × 1.3;
 * - broadcast is BROADCAST_MODE_SYNC, inclusion is awaited on the indexer WS channel `tx:{hash}`
 *   (02 §4) with polling of `/cosmos/tx/v1beta1/txs/{hash}` as the fallback;
 * - the memo carries the app tag `degen:app=<id>;v=1` (02 §1.6) when the manager has an `appId`.
 */
import type { OfflineSigner } from '@cosmjs/proto-signing';
import { SigningStargateClient } from '@cosmjs/stargate';
import type { AppId } from '@degen/types';
import { sha256 } from '@noble/hashes/sha2.js';
import { encodePubkey } from '@cosmjs/proto-signing';
import { encodeSecp256k1Pubkey } from '@cosmjs/amino';
import { AuthInfo, Fee, Tx, TxBody, TxRaw } from 'cosmjs-types/cosmos/tx/v1beta1/tx';
import { SignMode } from 'cosmjs-types/cosmos/tx/signing/v1beta1/signing';
import { toHex } from './bytes.ts';
import type { DegenClient, IndexedTxResult } from './client.ts';
import { TimeoutError, TxError, DegenError } from './errors.ts';
import { GasCache, feeForGas, gasKeyOf } from './gas.ts';
import { buildMemo } from './memo.ts';
import { createAminoTypes, createRegistry } from './registry/index.ts';
import type { EncodeObject, StdFee } from './types.ts';

/** Waits for `tx:{hash}` on the indexer socket; resolves null when the socket is unavailable. */
export interface TxWatcher {
  waitTx(
    hash: string,
    timeoutMs: number,
    signal?: AbortSignal,
  ): Promise<{ height: number; code: number } | null>;
}

export interface TxManagerOptions {
  client: DegenClient;
  signer: OfflineSigner;
  /** Signer address; default: the first account of the signer. */
  address?: string;
  /** App tag of every memo (02 §1.6). */
  appId?: AppId;
  /** Indexer WS for fast confirmation (DegenSocket implements it). */
  watcher?: TxWatcher;
  /** Default 60 s. */
  inclusionTimeoutMs?: number;
  /** Polling interval of the REST fallback. Default 1 s. */
  pollIntervalMs?: number;
  gasCache?: GasCache;
}

export interface SendOptions {
  /** User text after the app tag (` | `). */
  memo?: string;
  /** Extra memo pairs, e.g. `{ boost: ta }` (P12) or `{ ref: code }` (P18). */
  memoExtras?: Record<string, string>;
  /** Explicit fee; default from the gas cache / simulate. */
  fee?: StdFee;
  /** Gas hint appended to the cache key, e.g. "graduation" when the router expects the curve to complete. */
  gasHint?: string;
  /** Default true. With false, `send` resolves right after CheckTx (status "pending"). */
  waitForInclusion?: boolean;
  signal?: AbortSignal;
  /** Progress callback: signing → broadcasting → pending (→ the promise settles). */
  onStatus?: (status: 'signing' | 'broadcasting' | 'pending', txHash?: string) => void;
}

export interface TxResult {
  txHash: string;
  /** null when `waitForInclusion: false` */
  height: number | null;
  code: number;
  rawLog: string;
  gasWanted: number;
  gasUsed: number | null;
  sequence: string;
}

const SDK = 'sdk';
const CODE_SEQUENCE_MISMATCH = 32;
const CODE_OUT_OF_GAS = 11;

/** Uppercase hex sha256 of the tx bytes: the tx hash CometBFT reports. */
export function txHashOf(txBytes: Uint8Array): string {
  return toHex(sha256(txBytes)).toUpperCase();
}

export class TxManager {
  readonly client: DegenClient;
  readonly gas: GasCache;
  private readonly signer: OfflineSigner;
  private readonly appId: AppId | undefined;
  private readonly watcher: TxWatcher | undefined;
  private readonly inclusionTimeoutMs: number;
  private readonly pollIntervalMs: number;
  private readonly registry = createRegistry();
  private signing: Promise<SigningStargateClient> | null = null;
  private addressValue: string | undefined;
  private pubkey: Uint8Array | null = null;
  private account: { accountNumber: number; sequence: number } | null = null;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(opts: TxManagerOptions) {
    this.client = opts.client;
    this.signer = opts.signer;
    this.addressValue = opts.address;
    this.appId = opts.appId;
    this.watcher = opts.watcher;
    this.inclusionTimeoutMs = opts.inclusionTimeoutMs ?? 60_000;
    this.pollIntervalMs = opts.pollIntervalMs ?? 1_000;
    this.gas = opts.gasCache ?? new GasCache();
  }

  /** The signer address. */
  async address(): Promise<string> {
    return (await this.signerAccount()).address;
  }

  /** Forgets the cached sequence (e.g. after the user sent a tx from another app). */
  resetSequence(): void {
    this.account = null;
  }

  /** Builds the memo of a tx of this manager. */
  memo(user?: string, extras?: Record<string, string>): string {
    if (!this.appId) return user ?? '';
    return buildMemo({ app: this.appId, extras, user });
  }

  /** Gas limit for msgs: cache hit, or simulate × 1.3 (then cached). */
  async estimateGas(msgs: readonly EncodeObject[], memo = '', hint?: string): Promise<number> {
    const key = gasKeyOf(msgs, hint);
    const cached = this.gas.get(key);
    if (cached !== undefined) return cached;
    return this.simulateAndLearn(msgs, memo, key);
  }

  /** Signs, broadcasts and (by default) waits for inclusion. Throws TxError on any chain failure. */
  async send(msgs: readonly EncodeObject[], opts: SendOptions = {}): Promise<TxResult> {
    if (msgs.length === 0) throw new DegenError('NO_MESSAGES', 'nothing to send');
    const memo = this.memo(opts.memo, opts.memoExtras);
    const key = gasKeyOf(msgs, opts.gasHint);
    const broadcast = await this.exclusive(() => this.signAndBroadcast(msgs, memo, key, opts));
    if (opts.waitForInclusion === false) {
      return { ...broadcast, height: null, code: 0, rawLog: '', gasUsed: null };
    }
    const included = await this.waitForTx(broadcast.txHash, { signal: opts.signal });
    if (included.code === 0) {
      this.gas.learn(key, included.gasUsed);
    } else if (included.codespace === SDK && included.code === CODE_OUT_OF_GAS) {
      this.gas.forget(key);
    }
    if (included.code !== 0) {
      throw new TxError({
        codespace: included.codespace,
        code: included.code,
        rawLog: included.rawLog,
        txHash: included.hash,
      });
    }
    return {
      txHash: included.hash,
      height: included.height,
      code: 0,
      rawLog: included.rawLog,
      gasWanted: included.gasWanted,
      gasUsed: included.gasUsed,
      sequence: broadcast.sequence,
    };
  }

  /** Waits until a tx is in a block (WS first, REST polling as the fallback). */
  waitForTx(
    hash: string,
    opts: { timeoutMs?: number; signal?: AbortSignal } = {},
  ): Promise<IndexedTxResult> {
    return waitForTx(this.client, hash, {
      watcher: this.watcher,
      timeoutMs: opts.timeoutMs ?? this.inclusionTimeoutMs,
      pollIntervalMs: this.pollIntervalMs,
      signal: opts.signal,
    });
  }

  // ---------------------------------------------------------------- internals

  private exclusive<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn);
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async signerAccount(): Promise<{ address: string; pubkey: Uint8Array }> {
    if (this.addressValue && this.pubkey)
      return { address: this.addressValue, pubkey: this.pubkey };
    const accounts = await this.signer.getAccounts();
    const acc = this.addressValue
      ? accounts.find((x) => x.address === this.addressValue)
      : accounts[0];
    if (!acc) throw new DegenError('NO_ACCOUNT', 'the signer has no such account');
    this.addressValue = acc.address;
    this.pubkey = acc.pubkey;
    return { address: acc.address, pubkey: acc.pubkey };
  }

  private signingClient(): Promise<SigningStargateClient> {
    this.signing ??= SigningStargateClient.offline(this.signer, {
      registry: this.registry,
      aminoTypes: createAminoTypes(),
    });
    return this.signing;
  }

  private async loadAccount(): Promise<{ accountNumber: number; sequence: number }> {
    if (this.account) return this.account;
    const address = await this.address();
    const acc = await this.client.getAccount(address);
    if (!acc) {
      throw new DegenError(
        'ACCOUNT_NOT_FOUND',
        'This address has no funds yet. Get test tokens from the faucet first',
      );
    }
    this.account = { accountNumber: Number(acc.accountNumber), sequence: Number(acc.sequence) };
    return this.account;
  }

  private async simulateAndLearn(
    msgs: readonly EncodeObject[],
    memo: string,
    key: string,
  ): Promise<number> {
    try {
      return await this.simulateOnce(msgs, memo, key);
    } catch (e) {
      // Another app or device used the account: re-read the sequence and try once more.
      if (!(e instanceof TxError) || e.codespace !== SDK || e.txCode !== CODE_SEQUENCE_MISMATCH)
        throw e;
      this.account = null;
      return this.simulateOnce(msgs, memo, key);
    }
  }

  private async simulateOnce(
    msgs: readonly EncodeObject[],
    memo: string,
    key: string,
  ): Promise<number> {
    const { pubkey } = await this.signerAccount();
    const { sequence } = await this.loadAccount();
    const tx = Tx.fromPartial({
      body: TxBody.fromPartial({ messages: msgs.map((m) => this.registry.encodeAsAny(m)), memo }),
      authInfo: AuthInfo.fromPartial({
        // A non-zero fee makes simulate pay for the fee transfer too (~16k gas the ante handler
        // skips for an empty fee); the amount itself does not change the gas.
        fee: Fee.fromPartial({
          amount: [{ denom: this.client.network.gasPrice.denom, amount: '1' }],
        }),
        signerInfos: [
          {
            publicKey: encodePubkey(encodeSecp256k1Pubkey(pubkey)),
            sequence: BigInt(sequence),
            modeInfo: { single: { mode: SignMode.SIGN_MODE_UNSPECIFIED } },
          },
        ],
      }),
      signatures: [new Uint8Array()],
    });
    const modules = msgs.map((m) => m.typeUrl.split('.')[1] ?? '');
    const { gasUsed } = await this.client.simulate(Tx.encode(tx).finish(), modules);
    return this.gas.learn(key, gasUsed);
  }

  private async signAndBroadcast(
    msgs: readonly EncodeObject[],
    memo: string,
    key: string,
    opts: SendOptions,
  ): Promise<{ txHash: string; gasWanted: number; sequence: string }> {
    opts.signal?.throwIfAborted();
    for (let attempt = 0; ; attempt++) {
      const account = await this.loadAccount();
      const fee = opts.fee ?? feeForGas(await this.estimateGas(msgs, memo, opts.gasHint));
      opts.onStatus?.('signing');
      const client = await this.signingClient();
      const { address } = await this.signerAccount();
      const raw = await client.sign(address, [...msgs], fee, memo, {
        accountNumber: BigInt(account.accountNumber),
        sequence: account.sequence,
        chainId: this.client.network.chainId,
      });
      const txBytes = TxRaw.encode(raw).finish();
      const txHash = txHashOf(txBytes);
      opts.onStatus?.('broadcasting', txHash);
      let res;
      try {
        res = await this.client.broadcastSync(txBytes);
      } catch (e) {
        // Unknown whether the node got it: re-read the sequence before the next tx.
        this.account = null;
        throw e;
      }
      if (res.code === 0) {
        account.sequence += 1;
        opts.onStatus?.('pending', res.txHash);
        return {
          txHash: res.txHash || txHash,
          gasWanted: Number(fee.gas),
          sequence: String(account.sequence - 1),
        };
      }
      if (res.codespace === SDK && res.code === CODE_SEQUENCE_MISMATCH && attempt === 0) {
        this.account = null;
        const expected = /expected (\d+)/.exec(res.rawLog);
        if (expected) {
          const fresh = await this.loadAccount();
          fresh.sequence = Math.max(fresh.sequence, Number(expected[1]));
        }
        continue;
      }
      if (res.codespace === SDK && res.code === CODE_OUT_OF_GAS) this.gas.forget(key);
      throw new TxError({
        codespace: res.codespace,
        code: res.code,
        rawLog: res.rawLog,
        txHash: res.txHash || txHash,
      });
    }
  }
}

function delay(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const t = setTimeout(resolve, ms);
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(t);
        reject(signal.reason);
      },
      { once: true },
    );
  });
}

export interface WaitOptions {
  watcher?: TxWatcher;
  /** Default 60 s. */
  timeoutMs?: number;
  /** Default 1 s, growing to 3 s. */
  pollIntervalMs?: number;
  signal?: AbortSignal;
}

/** Waits until a tx is in a block: the WS event when a watcher is given, REST polling always. */
export async function waitForTx(
  client: DegenClient,
  hash: string,
  opts: WaitOptions = {},
): Promise<IndexedTxResult> {
  const timeoutMs = opts.timeoutMs ?? 60_000;
  const ctrl = new AbortController();
  const outer = opts.signal;
  const onAbort = () => ctrl.abort(outer?.reason);
  if (outer?.aborted) throw outer.reason;
  outer?.addEventListener('abort', onAbort, { once: true });
  const deadline = Date.now() + timeoutMs;
  try {
    const poll = pollTx(client, hash, deadline, opts.pollIntervalMs ?? 1_000, ctrl.signal);
    if (!opts.watcher) return await poll;
    const ws = opts.watcher.waitTx(hash, timeoutMs, ctrl.signal).then(async (hit) => {
      if (!hit) return poll;
      // The WS event has height and code only; fetch the full result (gas, raw log).
      for (let i = 0; i < 5; i++) {
        const tx = await client.getTx(hash).catch(() => null);
        if (tx) return tx;
        await delay(300, ctrl.signal);
      }
      return poll;
    });
    return await Promise.race([ws, poll]);
  } finally {
    ctrl.abort();
    outer?.removeEventListener('abort', onAbort);
  }
}

async function pollTx(
  client: DegenClient,
  hash: string,
  deadline: number,
  interval: number,
  signal: AbortSignal,
): Promise<IndexedTxResult> {
  const started = Date.now();
  let wait = interval;
  while (Date.now() < deadline) {
    signal.throwIfAborted();
    const tx = await client.getTx(hash).catch(() => null);
    if (tx) return tx;
    await delay(Math.min(wait, Math.max(0, deadline - Date.now())), signal);
    wait = Math.min(wait * 1.5, 3_000);
  }
  throw new TimeoutError(
    'TX_TIMEOUT',
    `tx ${hash} was not included within ${Math.round((Date.now() - started) / 1000)} s`,
  );
}
