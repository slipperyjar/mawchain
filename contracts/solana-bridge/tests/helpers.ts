import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ed25519 } from '@noble/curves/ed25519.js';
import {
  type Address,
  type Instruction,
  type KeyPairSigner,
  address,
  appendTransactionMessageInstructions,
  createKeyPairSignerFromBytes,
  createKeyPairSignerFromPrivateKeyBytes,
  createTransactionMessage,
  generateKeyPairSigner,
  getAddressEncoder,
  lamports,
  pipe,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
  signTransactionMessageWithSigners,
} from '@solana/kit';
import { FailedTransactionMetadata, LiteSVM, type TransactionMetadata } from 'litesvm';
import { BECH32, BRIDGE_RELEASE_DOMAIN } from '@degen/config';
import { solana as sol } from '@degen/bridge-kit';

const here = dirname(fileURLToPath(import.meta.url));
export const ROOT = join(here, '..');
const SO = join(ROOT, 'target/deploy/degen_bridge.so');

/** Program id of the local stand (keys/local-program-keypair.json, TEST ONLY). */
export const PROGRAM: Address = await (async () => {
  const kp = JSON.parse(
    readFileSync(join(ROOT, 'keys/local-program-keypair.json'), 'utf8'),
  ) as number[];
  return (await createKeyPairSignerFromBytes(Uint8Array.from(kp))).address;
})();

export const DOMAIN = BRIDGE_RELEASE_DOMAIN;
export const PREFIX = BECH32.accAddr;
/** "valid account" of packages/config/vectors/bridge.json. */
export const RECIPIENT = 'maw1vewsdxxmeraett7ztsaym88jsrv85kzm09u76l';
export const USDC_DECIMALS = 6;

const enc = getAddressEncoder();
export const pubBytes = (a: Address) => new Uint8Array(enc.encode(a));

/** TEST ONLY attester: a deterministic ed25519 seed and its signer. */
export interface Attester {
  seed: Uint8Array;
  signer: KeyPairSigner;
}

export async function attester(n: number): Promise<Attester> {
  const seed = new Uint8Array(32).fill(n);
  return { seed, signer: await createKeyPairSignerFromPrivateKeyBytes(seed) };
}

export function signRelease(a: Attester, message: Uint8Array): sol.Ed25519Signature {
  return { publicKey: pubBytes(a.signer.address), signature: ed25519.sign(message, a.seed) };
}

export interface Stand {
  svm: LiteSVM;
  admin: KeyPairSigner;
  guardian: KeyPairSigner;
  user: KeyPairSigner;
  relayer: KeyPairSigner;
  attesters: Attester[];
  usdc: Address;
}

export const LIMITS = {
  sol: {
    enabled: true,
    minAmount: 10_000_000n,
    maxPerTx: 50_000_000_000n,
    dailyLimit: 100_000_000_000n,
  },
  usdc: {
    enabled: true,
    minAmount: 1_000_000n,
    maxPerTx: 10_000_000_000n,
    dailyLimit: 20_000_000_000n,
  },
};

/** A LiteSVM with the program, a config (3 attesters, threshold 2), SOL and a 6-decimals token registered. */
export async function stand(): Promise<Stand> {
  if (!existsSync(SO))
    throw new Error(`${SO} is missing: run \`anchor build\` in contracts/solana-bridge first`);
  const svm = new LiteSVM();
  svm.addProgramFromFile(PROGRAM, SO);
  const [admin, guardian, user, relayer] = await Promise.all([
    generateKeyPairSigner(),
    generateKeyPairSigner(),
    generateKeyPairSigner(),
    generateKeyPairSigner(),
  ]);
  for (const k of [admin, guardian, user, relayer])
    svm.airdrop(k.address, lamports(1_000_000_000_000n));
  const attesters = await Promise.all([1, 2, 3].map(attester));
  const usdc = (await generateKeyPairSigner()).address;
  setMint(svm, usdc, USDC_DECIMALS, admin.address);
  setTokenAccount(
    svm,
    await sol.findAta(user.address, usdc),
    usdc,
    user.address,
    1_000_000_000_000n,
  );

  const s: Stand = { svm, admin, guardian, user, relayer, attesters, usdc };
  ok(
    await send(s, admin, [
      await sol.initializeIx(PROGRAM, admin, {
        domain: DOMAIN,
        recipientPrefix: PREFIX,
        guardian: guardian.address,
        attesters: attesters.map((a) => a.signer.address),
        threshold: 2,
      }),
      await sol.registerAssetIx(PROGRAM, admin, sol.SOLANA_NATIVE, LIMITS.sol),
      await sol.registerAssetIx(PROGRAM, admin, usdc, LIMITS.usdc),
    ]),
  );
  return s;
}

export type SendResult = TransactionMetadata | FailedTransactionMetadata;

export async function send(
  s: Stand,
  payer: KeyPairSigner,
  ixs: Instruction[],
): Promise<SendResult> {
  const msg = pipe(
    createTransactionMessage({ version: 0 }),
    (m) => setTransactionMessageFeePayerSigner(payer, m),
    (m) =>
      setTransactionMessageLifetimeUsingBlockhash(
        { blockhash: s.svm.latestBlockhash(), lastValidBlockHeight: 0n },
        m,
      ),
    (m) => appendTransactionMessageInstructions(ixs, m),
  );
  const tx = await signTransactionMessageWithSigners(msg);
  const res = s.svm.sendTransaction(tx);
  s.svm.expireBlockhash();
  return res;
}

export function ok(r: SendResult): TransactionMetadata {
  if (r instanceof FailedTransactionMetadata)
    throw new Error(`transaction failed: ${r.toString()}\n${r.meta().logs().join('\n')}`);
  return r;
}

/** Asserts the transaction failed and returns its logs (Anchor prints `Error Code: <Name>`). */
export function failed(r: SendResult): string {
  if (!(r instanceof FailedTransactionMetadata))
    throw new Error(`expected a failure, got success:\n${r.logs().join('\n')}`);
  return `${r.toString()}\n${r.meta().logs().join('\n')}`;
}

export function account(s: Stand, a: Address): Uint8Array {
  const acc = s.svm.getAccount(a);
  if (!acc.exists) throw new Error(`account ${a} does not exist`);
  return new Uint8Array(acc.data);
}

export const exists = (s: Stand, a: Address) => s.svm.getAccount(a).exists;
export const balance = (s: Stand, a: Address) => s.svm.getBalance(a) ?? 0n;

// SPL layouts (spl-token state): Mint 82 bytes, Account 165 bytes.
const TOKEN_PROGRAM = address('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA');

export function setMint(svm: LiteSVM, mint: Address, decimals: number, authority: Address): void {
  const d = new Uint8Array(82);
  const v = new DataView(d.buffer);
  v.setUint32(0, 1, true);
  d.set(pubBytes(authority), 4);
  v.setBigUint64(36, 0n, true);
  d[44] = decimals;
  d[45] = 1;
  svm.setAccount({
    address: mint,
    data: d,
    executable: false,
    lamports: lamports(svm.minimumBalanceForRentExemption(82n)),
    programAddress: TOKEN_PROGRAM,
    space: 82n,
  });
}

export function setTokenAccount(
  svm: LiteSVM,
  at: Address,
  mint: Address,
  owner: Address,
  amount: bigint,
): void {
  const d = new Uint8Array(165);
  d.set(pubBytes(mint), 0);
  d.set(pubBytes(owner), 32);
  new DataView(d.buffer).setBigUint64(64, amount, true);
  d[108] = 1;
  svm.setAccount({
    address: at,
    data: d,
    executable: false,
    lamports: lamports(svm.minimumBalanceForRentExemption(165n)),
    programAddress: TOKEN_PROGRAM,
    space: 165n,
  });
}

export function tokenAmount(s: Stand, at: Address): bigint {
  return new DataView(account(s, at).buffer).getBigUint64(64, true);
}

export async function nextNonce(s: Stand): Promise<bigint> {
  return sol.decodeConfig(account(s, await sol.findConfigPda(PROGRAM))).depositNonce + 1n;
}

export async function deposit(
  s: Stand,
  mint: Address,
  amount: bigint,
  recipient = RECIPIENT,
): Promise<SendResult> {
  return send(s, s.user, [
    await sol.depositIx(PROGRAM, s.user, {
      mint,
      amount,
      recipient,
      nextNonce: await nextNonce(s),
    }),
  ]);
}

export async function release(
  s: Stand,
  r: Omit<sol.SolanaRelease, 'programId'>,
  signers: Attester[] = s.attesters.slice(0, 2),
  opts: { signAs?: Omit<sol.SolanaRelease, 'programId'> } = {},
): Promise<SendResult> {
  const full = { programId: PROGRAM, ...r };
  const signed = sol.solanaReleaseMessage(DOMAIN, { programId: PROGRAM, ...(opts.signAs ?? r) });
  const sigs = signers.map((a) => signRelease(a, signed));
  const ixs = await sol.releaseInstructions(DOMAIN, s.relayer, full, sigs);
  if (opts.signAs) {
    // Keep the instruction's own message consistent with its signatures (a tampered payload, not a bad signature).
    const verify = sol.ed25519Instruction(sigs, signed);
    ixs[ixs.length - 2] = verify;
  }
  return send(s, s.relayer, ixs);
}
