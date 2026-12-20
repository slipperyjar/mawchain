/**
 * Solana side of the app: wallet discovery over the Wallet Standard (any compatible wallet; the
 * picker shows the wallet's own name, cleaned, never a logo), deposits into the bridge program and
 * release checks. Transactions are built with @solana/kit against the RPC from config and the
 * wallet only signs (`solana:signTransaction`), so a wallet set to another cluster cannot send the
 * deposit elsewhere: the blockhash ties it to the configured network. Wallets without that feature
 * sign and send with the configured cluster id (`solana:signAndSendTransaction`).
 */
import { getWallets } from '@wallet-standard/app';
import type { IdentifierString, Wallet, WalletAccount } from '@wallet-standard/base';
import {
  address,
  appendTransactionMessageInstructions,
  createSolanaRpc,
  createTransactionMessage,
  getBase58Decoder,
  getBase64EncodedWireTransaction,
  getBase64Encoder,
  getSignatureFromTransaction,
  getTransactionDecoder,
  getTransactionEncoder,
  pipe,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
  signAndSendTransactionMessageWithSigners,
  signTransactionMessageWithSigners,
  type Address,
  type Rpc,
  type Signature,
  type SolanaRpcApi,
  type Transaction,
  type TransactionModifyingSigner,
  type TransactionSendingSigner,
} from '@solana/kit';
import type { BridgeChain } from '@degen/config';
import { cleanText } from '@degen/sdk/core';
import { solana as sol } from '@degen/bridge-kit';
import type { AssetInfo } from './networks.ts';

const CONNECT = 'standard:connect';
const DISCONNECT = 'standard:disconnect';
const EVENTS = 'standard:events';
const SIGN_TX = 'solana:signTransaction';
const SIGN_AND_SEND = 'solana:signAndSendTransaction';

interface ConnectFeature {
  connect(input?: { silent?: boolean }): Promise<{ accounts: readonly WalletAccount[] }>;
}
interface DisconnectFeature {
  disconnect(): Promise<void>;
}
interface EventsFeature {
  on(event: 'change', listener: (p: { accounts?: readonly WalletAccount[] }) => void): () => void;
}
interface SignTxFeature {
  signTransaction(
    ...inputs: Array<{ account: WalletAccount; transaction: Uint8Array; chain?: IdentifierString }>
  ): Promise<ReadonlyArray<{ signedTransaction: Uint8Array }>>;
}
interface SignAndSendFeature {
  signAndSendTransaction(
    ...inputs: Array<{ account: WalletAccount; transaction: Uint8Array; chain: IdentifierString }>
  ): Promise<ReadonlyArray<{ signature: Uint8Array }>>;
}

const feature = <T>(w: Wallet, name: string): T | null =>
  ((w.features as Record<string, unknown>)[name] as T | undefined) ?? null;

export interface SolanaWallet {
  /** stable within the page: the wallet's name */
  id: string;
  name: string;
  wallet: Wallet;
}

/** Wallet Standard cluster id of a configured Solana network (`solana-devnet` → `solana:devnet`). */
export function walletChain(c: BridgeChain): IdentifierString {
  const tail = c.id.replace(/^solana-/, '');
  const cluster = tail === 'local' ? 'localnet' : tail;
  return `solana:${cluster}` as IdentifierString;
}

/** Wallets that can connect and sign Solana transactions. */
export function isSolanaWallet(w: Wallet): boolean {
  return (
    w.chains.some((c) => c.startsWith('solana:')) &&
    feature(w, CONNECT) !== null &&
    (feature(w, SIGN_TX) !== null || feature(w, SIGN_AND_SEND) !== null)
  );
}

type Listener = () => void;

/** Wallet Standard discovery (registered and late-registering wallets). */
export class SolanaDiscovery {
  private wallets: SolanaWallet[] = [];
  private listeners = new Set<Listener>();
  private started = false;

  list = (): SolanaWallet[] => this.wallets;

  subscribe = (l: Listener): (() => void) => {
    this.start();
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  };

  start(): void {
    if (this.started) return;
    this.started = true;
    const api = getWallets();
    const refresh = () => {
      const seen = new Set<string>();
      this.wallets = api
        .get()
        .filter(isSolanaWallet)
        .map((w) => {
          const name = cleanText(w.name, 32) || 'Solana wallet';
          let id = name;
          for (let i = 2; seen.has(id); i++) id = `${name} ${i}`;
          seen.add(id);
          return { id, name: id, wallet: w };
        });
      for (const l of this.listeners) l();
    };
    api.on('register', refresh);
    api.on('unregister', refresh);
    refresh();
  }
}

export async function solanaConnect(
  w: SolanaWallet,
  silent = false,
): Promise<WalletAccount | null> {
  const c = feature<ConnectFeature>(w.wallet, CONNECT);
  if (!c) throw new Error('This wallet cannot connect');
  const { accounts } = await c.connect(silent ? { silent: true } : undefined);
  return accounts.find((a) => a.chains.some((x) => x.startsWith('solana:'))) ?? accounts[0] ?? null;
}

export async function solanaDisconnect(w: SolanaWallet): Promise<void> {
  await feature<DisconnectFeature>(w.wallet, DISCONNECT)?.disconnect();
}

/** Subscribes to account changes of a wallet (switch or disconnect inside the wallet). */
export function onSolanaChange(w: SolanaWallet, cb: () => void): () => void {
  return feature<EventsFeature>(w.wallet, EVENTS)?.on('change', cb) ?? (() => undefined);
}

const rpcs = new Map<string, Rpc<SolanaRpcApi>>();

export function solanaRpc(c: BridgeChain): Rpc<SolanaRpcApi> {
  let r = rpcs.get(c.id);
  if (!r) {
    r = createSolanaRpc(c.rpc);
    rpcs.set(c.id, r);
  }
  return r;
}

function programOf(c: BridgeChain): Address {
  if (!c.bridgeAddress) throw new Error(`The bridge program on ${c.name} is not deployed yet`);
  return address(c.bridgeAddress);
}

export async function solanaBalance(
  c: BridgeChain,
  asset: AssetInfo,
  owner: Address,
): Promise<bigint> {
  const rpc = solanaRpc(c);
  if (asset.native) return (await rpc.getBalance(owner, { commitment: 'confirmed' }).send()).value;
  const ata = await sol.findAta(owner, address(asset.address));
  const r = await rpc
    .getTokenAccountBalance(ata, { commitment: 'confirmed' })
    .send()
    .catch(() => null);
  return r ? BigInt(r.value.amount) : 0n;
}

const txEncoder = getTransactionEncoder();
const b64 = getBase64Encoder();
const fromBase64 = (s: string) => new Uint8Array(b64.encode(s));
const txDecoder = getTransactionDecoder();

/** A kit signer that hands the wire transaction to the wallet: sign only, or sign and send. */
function walletSigner(
  w: SolanaWallet,
  account: WalletAccount,
  c: BridgeChain,
): TransactionModifyingSigner | TransactionSendingSigner {
  const who = address(account.address);
  const signOnly = feature<SignTxFeature>(w.wallet, SIGN_TX);
  if (signOnly) {
    return {
      address: who,
      async modifyAndSignTransactions(txs) {
        const out = await signOnly.signTransaction(
          ...txs.map((t) => ({
            account,
            transaction: new Uint8Array(txEncoder.encode(t as Transaction)),
          })),
        );
        return out.map((o, i) => ({
          ...txDecoder.decode(o.signedTransaction),
          lifetimeConstraint: (txs[i] as { lifetimeConstraint?: unknown }).lifetimeConstraint,
        })) as unknown as Awaited<
          ReturnType<TransactionModifyingSigner['modifyAndSignTransactions']>
        >;
      },
    };
  }
  const send = feature<SignAndSendFeature>(w.wallet, SIGN_AND_SEND);
  if (!send) throw new Error('This wallet cannot sign Solana transactions');
  return {
    address: who,
    async signAndSendTransactions(txs) {
      const out = await send.signAndSendTransaction(
        ...txs.map((t) => ({
          account,
          transaction: new Uint8Array(txEncoder.encode(t as Transaction)),
          chain: walletChain(c),
        })),
      );
      return out.map((o) => o.signature) as unknown as Awaited<
        ReturnType<TransactionSendingSigner['signAndSendTransactions']>
      >;
    },
  };
}

export type SolanaDepositStage = 'signing' | 'sending' | 'confirming';

export interface SolanaDepositResult {
  /** base58 signature: the inbound origin_tx_id */
  signature: Signature;
  /** position among the program's Deposited events of the tx: the inbound event_index */
  eventIndex: number;
}

/**
 * Deposits into the bridge program. The receipt PDA depends on the next deposit nonce, so the
 * config is read right before building; if another deposit lands first, preflight fails with a
 * seeds error and the user simply sends again (`humanizeError`).
 */
export async function solanaDeposit(
  w: SolanaWallet,
  account: WalletAccount,
  c: BridgeChain,
  asset: AssetInfo,
  amount: bigint,
  recipient: string,
  onStage: (s: SolanaDepositStage) => void,
): Promise<SolanaDepositResult> {
  const rpc = solanaRpc(c);
  const program = programOf(c);
  const signer = walletSigner(w, account, c);
  const mint = asset.native ? sol.SOLANA_NATIVE : address(asset.address);
  const cfg = await rpc
    .getAccountInfo(await sol.findConfigPda(program), {
      encoding: 'base64',
      commitment: 'confirmed',
    })
    .send();
  if (!cfg.value) throw new Error(`The bridge program on ${c.name} is not initialized`);
  const config = sol.decodeConfig(fromBase64(cfg.value.data[0]));
  if (config.paused) throw new Error(`The bridge on ${c.name} is paused`);
  const ix = await sol.depositIx(program, signer, {
    mint,
    amount,
    recipient,
    nextNonce: config.depositNonce + 1n,
  });
  const { value: blockhash } = await rpc.getLatestBlockhash({ commitment: 'confirmed' }).send();
  const msg = pipe(
    createTransactionMessage({ version: 0 }),
    (m) => setTransactionMessageFeePayerSigner(signer, m),
    (m) => setTransactionMessageLifetimeUsingBlockhash(blockhash, m),
    (m) => appendTransactionMessageInstructions([ix], m),
  );
  onStage('signing');
  let sig: Signature;
  if ('modifyAndSignTransactions' in signer) {
    const tx = await signTransactionMessageWithSigners(msg);
    sig = getSignatureFromTransaction(tx);
    onStage('sending');
    await rpc
      .sendTransaction(getBase64EncodedWireTransaction(tx), {
        encoding: 'base64',
        preflightCommitment: 'confirmed',
      })
      .send();
  } else {
    const bytes = await signAndSendTransactionMessageWithSigners(msg);
    sig = getBase58Decoder().decode(bytes) as Signature;
  }
  onStage('confirming');
  const state = await waitConfirmed(c, sig, blockhash.lastValidBlockHeight);
  if (state === 'expired') throw new Error('The deposit expired before landing: send it again');
  if (state === 'failed') throw new Error('The deposit transaction failed');
  // One deposit instruction per transaction: its Deposited event is the first of the program.
  return { signature: sig, eventIndex: 0 };
}

async function waitConfirmed(
  c: BridgeChain,
  sig: Signature,
  lastValid: bigint,
): Promise<'ok' | 'failed' | 'expired'> {
  const rpc = solanaRpc(c);
  for (;;) {
    const st = (await rpc.getSignatureStatuses([sig]).send()).value[0];
    if (st?.err) return 'failed';
    if (st && (st.confirmationStatus === 'confirmed' || st.confirmationStatus === 'finalized'))
      return 'ok';
    const height = await rpc.getBlockHeight({ commitment: 'confirmed' }).send();
    if (height > lastValid) return 'expired';
    await new Promise((r) => setTimeout(r, 1_000));
  }
}

export interface SolanaDepositState {
  origin: 'unknown' | 'included' | 'failed';
  /** 0 processed, 1 confirmed, 2 finalized */
  confirmations: number;
}

export async function solanaDepositState(c: BridgeChain, sig: string): Promise<SolanaDepositState> {
  const st = (
    await solanaRpc(c)
      .getSignatureStatuses([sig as Signature], { searchTransactionHistory: true })
      .send()
  ).value[0];
  if (!st) return { origin: 'unknown', confirmations: 0 };
  if (st.err) return { origin: 'failed', confirmations: 0 };
  const level =
    st.confirmationStatus === 'finalized' ? 2 : st.confirmationStatus === 'confirmed' ? 1 : 0;
  return { origin: 'included', confirmations: level };
}

/** Whether the `Released` PDA of an outbound id exists (the program's replay guard). */
export async function solanaReleased(c: BridgeChain, outboundId: bigint): Promise<boolean> {
  const rpc = solanaRpc(c);
  const pda = await sol.findReleasedPda(programOf(c), outboundId);
  const r = await rpc.getAccountInfo(pda, { encoding: 'base64', commitment: 'confirmed' }).send();
  return r.value !== null;
}

/** The program's pause flag; null when it is not deployed in this environment. */
export async function solanaPaused(c: BridgeChain): Promise<boolean | null> {
  if (!c.bridgeAddress) return null;
  const rpc = solanaRpc(c);
  const r = await rpc
    .getAccountInfo(await sol.findConfigPda(programOf(c)), {
      encoding: 'base64',
      commitment: 'confirmed',
    })
    .send();
  if (!r.value) return null;
  return sol.decodeConfig(fromBase64(r.value.data[0])).paused;
}

/** Funds locked in the program's vault for an asset (native: lamports above the rent minimum). */
export async function solanaLocked(c: BridgeChain, asset: AssetInfo): Promise<bigint> {
  const rpc = solanaRpc(c);
  const mint = asset.native ? sol.SOLANA_NATIVE : address(asset.address);
  const vault = await sol.findVaultPda(programOf(c), mint);
  if (asset.native) {
    const bal = (await rpc.getBalance(vault, { commitment: 'confirmed' }).send()).value;
    const rent = await rpc.getMinimumBalanceForRentExemption(0n).send();
    return bal > rent ? bal - rent : 0n;
  }
  const r = await rpc
    .getTokenAccountBalance(vault, { commitment: 'confirmed' })
    .send()
    .catch(() => null);
  return r ? BigInt(r.value.amount) : 0n;
}
