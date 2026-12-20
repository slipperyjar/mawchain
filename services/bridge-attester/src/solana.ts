/**
 * Solana side through @solana/kit at the finalized commitment: deposits by receipt PDA (nonce by nonce, the
 * authoritative record), cross-checked against the `Deposited` event of the creating transaction; releases as one
 * transaction [ATA creation, Ed25519 signatures, release].
 */
import { solana as sol } from '@degen/bridge-kit';
import { ed25519 } from '@noble/curves/ed25519.js';
import {
  type Address,
  type KeyPairSigner,
  type Signature,
  address,
  appendTransactionMessageInstructions,
  createKeyPairSignerFromBytes,
  createSolanaRpc,
  createTransactionMessage,
  getAddressDecoder,
  getAddressEncoder,
  getBase64EncodedWireTransaction,
  getSignatureFromTransaction,
  pipe,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
  signTransactionMessageWithSigners,
  type Instruction,
} from '@solana/kit';
import type { ChainEndpoint } from './env.ts';
import type { ExternalChain, ExternalDeposit, ReleaseOrder } from './ports.ts';
import { successfulSignaturesAtSlot } from './solana-history.ts';

export interface SolanaKeys {
  domain: string;
  seed: Uint8Array | null;
  relayerSecret: Uint8Array | null;
  guardianSecret: Uint8Array | null;
  /** Deposits processed per scan. */
  batch: number;
}

const enc = getAddressEncoder();
const FINALIZED = { commitment: 'finalized' } as const;

function base64Bytes(data: unknown): Uint8Array | null {
  if (Array.isArray(data) && typeof data[0] === 'string')
    return new Uint8Array(Buffer.from(data[0], 'base64'));
  return null;
}

export async function createSolanaChain(
  c: ChainEndpoint,
  keys: SolanaKeys,
): Promise<ExternalChain> {
  const rpc = createSolanaRpc(c.rpc);
  const program = address(c.bridgeAddress);
  const configPda = await sol.findConfigPda(program);
  const signerPub = keys.seed ? ed25519.getPublicKey(keys.seed) : null;
  const signerAddr = signerPub ? getAddressDecoder().decode(signerPub) : null;
  const relayer: KeyPairSigner | null = keys.relayerSecret
    ? await createKeyPairSignerFromBytes(keys.relayerSecret)
    : null;
  const guardian: KeyPairSigner | null = keys.guardianSecret
    ? await createKeyPairSignerFromBytes(keys.guardianSecret)
    : null;

  async function accountData(
    a: Address,
    commitment: 'finalized' | 'confirmed' = 'finalized',
  ): Promise<Uint8Array | null> {
    const r = await rpc.getAccountInfo(a, { commitment, encoding: 'base64' }).send();
    return r.value ? base64Bytes(r.value.data) : null;
  }

  async function config(commitment: 'finalized' | 'confirmed' = 'finalized') {
    const d = await accountData(configPda, commitment);
    if (!d)
      throw new Error(`${c.id}: bridge config ${configPda} not found (program not initialized)`);
    return sol.decodeConfig(d);
  }

  /**
   * The successful transaction that emitted `Deposited` for `nonce`, and the event's index in it.
   * Only signatures of the receipt's own slot are read, however many later transactions reference
   * the receipt (P19 finding 002).
   */
  async function creatingTx(receipt: Address, nonce: bigint, slot: bigint) {
    const sigs = await successfulSignaturesAtSlot(async (before, limit) => {
      const page = await rpc
        .getSignaturesForAddress(receipt, {
          ...FINALIZED,
          limit,
          ...(before ? { before: before as Signature } : {}),
        })
        .send();
      return page.map((s) => ({ signature: s.signature, slot: s.slot, err: s.err }));
    }, slot);
    for (const signature of sigs) {
      const tx = await rpc
        .getTransaction(signature as Signature, {
          ...FINALIZED,
          encoding: 'json',
          maxSupportedTransactionVersion: 0,
        })
        .send();
      const logs = tx?.meta?.logMessages ?? [];
      const events = sol.parseDepositedEvents(logs, program);
      const i = events.findIndex((e) => e.nonce === nonce);
      const event = events[i];
      if (event) return { signature, eventIndex: i, event };
    }
    return null;
  }

  async function send(payer: KeyPairSigner, ixs: Instruction[]): Promise<Signature> {
    const { value: blockhash } = await rpc.getLatestBlockhash({ commitment: 'confirmed' }).send();
    const msg = pipe(
      createTransactionMessage({ version: 0 }),
      (m) => setTransactionMessageFeePayerSigner(payer, m),
      (m) => setTransactionMessageLifetimeUsingBlockhash(blockhash, m),
      (m) => appendTransactionMessageInstructions(ixs, m),
    );
    const tx = await signTransactionMessageWithSigners(msg);
    const sig = getSignatureFromTransaction(tx);
    await rpc
      .sendTransaction(getBase64EncodedWireTransaction(tx), {
        encoding: 'base64',
        preflightCommitment: 'confirmed',
      })
      .send();
    for (let i = 0; i < 120; i++) {
      const st = (await rpc.getSignatureStatuses([sig]).send()).value[0];
      if (st?.err) throw new Error(`${c.id}: transaction ${sig} failed: ${JSON.stringify(st.err)}`);
      if (st && (st.confirmationStatus === 'confirmed' || st.confirmationStatus === 'finalized'))
        return sig;
      await new Promise((r) => setTimeout(r, 500));
    }
    throw new Error(`${c.id}: transaction ${sig} not confirmed in 60 s`);
  }

  const releasePayload = (o: ReleaseOrder) =>
    sol.solanaReleaseMessage(keys.domain, {
      programId: program,
      outboundId: o.id,
      mint: address(o.asset),
      recipient: address(o.recipient),
      amount: o.amount,
    });

  return {
    id: c.id,
    kind: 'solana',
    signer: signerAddr,

    async scan(cursor) {
      const last = cursor === null ? 0n : BigInt(cursor);
      const head = (await config()).depositNonce;
      const deposits: ExternalDeposit[] = [];
      let n = last;
      while (n < head && deposits.length < keys.batch) {
        const nonce = n + 1n;
        const pda = await sol.findDepositPda(program, nonce);
        const data = await accountData(pda);
        if (!data) break; // not finalized on this node yet
        const receipt = sol.decodeDepositReceipt(data);
        const tx = await creatingTx(pda, nonce, receipt.slot);
        if (!tx) break; // transaction history not finalized yet
        const e = tx.event;
        if (
          e.mint !== receipt.mint ||
          e.amount !== receipt.amount ||
          e.recipient !== receipt.recipient
        ) {
          throw new Error(`${c.id}: deposit ${nonce} event differs from its receipt`);
        }
        deposits.push({
          chain: c.id,
          originTxId: tx.signature,
          eventIndex: tx.eventIndex,
          originAsset: receipt.mint,
          amount: receipt.amount,
          recipient: receipt.recipient,
          nonce,
        });
        n = nonce;
      }
      return { deposits, next: n.toString(), lag: Number(head - n) };
    },

    releasePayload,

    async sign(payload) {
      if (!keys.seed) throw new Error(`${c.id}: no ATTESTER_SOLANA_SEED`);
      return ed25519.sign(payload, keys.seed);
    },

    async isReleased(id) {
      return (await accountData(await sol.findReleasedPda(program, id), 'confirmed')) !== null;
    },

    async release(o, signatures) {
      if (!relayer) throw new Error(`${c.id}: no RELAYER_SOLANA_SECRET`);
      const cfg = await config('confirmed');
      const message = releasePayload(o);
      const chosen: sol.Ed25519Signature[] = [];
      for (const s of signatures) {
        if (chosen.length >= cfg.threshold) break;
        if (!cfg.attesters.includes(s.signer as Address)) continue;
        const publicKey = new Uint8Array(enc.encode(address(s.signer)));
        if (s.signature.length !== 64 || !ed25519.verify(s.signature, message, publicKey)) continue;
        if (chosen.some((x) => x.publicKey.every((b, i) => b === publicKey[i]))) continue;
        chosen.push({ publicKey, signature: s.signature });
      }
      const ixs = await sol.releaseInstructions(
        keys.domain,
        relayer,
        {
          programId: program,
          outboundId: o.id,
          mint: address(o.asset),
          recipient: address(o.recipient),
          amount: o.amount,
        },
        chosen,
      );
      return send(relayer, ixs);
    },

    async locked(asset) {
      const mint = address(asset);
      const vault = await sol.findVaultPda(program, mint);
      if (mint === sol.SOLANA_NATIVE) {
        const bal = (await rpc.getBalance(vault, FINALIZED).send()).value;
        const rent = await rpc.getMinimumBalanceForRentExemption(0n).send();
        return BigInt(bal) > BigInt(rent) ? BigInt(bal) - BigInt(rent) : 0n;
      }
      const d = await accountData(vault);
      if (!d || d.length < 72) return 0n;
      return new DataView(d.buffer, d.byteOffset).getBigUint64(64, true);
    },

    async paused() {
      return (await config('confirmed')).paused;
    },

    async gasBalance() {
      if (!relayer) return null;
      const balance = (await rpc.getBalance(relayer.address, { commitment: 'confirmed' }).send())
        .value;
      return { wallet: relayer.address, balance: BigInt(balance) };
    },

    async pause(reason) {
      if (!guardian) throw new Error(`${c.id}: no GUARDIAN_SOLANA_SECRET`);
      return send(guardian, [await sol.pauseIx(program, guardian, reason)]);
    },
  };
}
