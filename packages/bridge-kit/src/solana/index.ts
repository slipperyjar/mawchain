/**
 * Solana side of the bridge: program ids, PDAs, instruction builders, account and event decoders and the Ed25519
 * release payload (01 §12). Discriminators match contracts/solana-bridge/idl/degen_bridge.json (checked in tests).
 */
import {
  AccountRole,
  type Address,
  type Instruction,
  type TransactionSigner,
  address,
  getAddressEncoder,
  getBase64Encoder,
  getProgramDerivedAddress,
} from '@solana/kit';
import { BorshReader, BorshWriter } from './borsh.ts';

export { BorshReader, BorshWriter };

export const SYSTEM_PROGRAM = address('11111111111111111111111111111111');
export const TOKEN_PROGRAM = address('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA');
export const ASSOCIATED_TOKEN_PROGRAM = address('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL');
export const ED25519_PROGRAM = address('Ed25519SigVerify111111111111111111111111111');
export const INSTRUCTIONS_SYSVAR = address('Sysvar1nstructions1111111111111111111111111');
/** Native SOL travels as the all-zero key (the same string as the system program id). */
export const SOLANA_NATIVE = address('11111111111111111111111111111111');

const enc = getAddressEncoder();
const utf8 = new TextEncoder();
const bytesOf = (a: Address) => new Uint8Array(enc.encode(a));

const d = (...b: number[]) => Uint8Array.from(b);
/** Anchor discriminators: sha256("global:<ix>")[..8], sha256("account:<Name>")[..8], sha256("event:<Name>")[..8]. */
export const DISCRIMINATORS = {
  ix: {
    initialize: d(175, 175, 109, 31, 13, 152, 155, 237),
    registerTokenAsset: d(219, 106, 192, 126, 4, 11, 173, 123),
    registerNativeAsset: d(58, 57, 173, 197, 105, 242, 204, 191),
    updateAsset: d(56, 126, 238, 138, 192, 118, 228, 172),
    setAttesters: d(128, 0, 241, 150, 15, 95, 22, 40),
    setGuardian: d(147, 243, 50, 121, 154, 164, 50, 30),
    proposeAdmin: d(121, 214, 199, 212, 87, 39, 117, 234),
    acceptAdmin: d(112, 42, 45, 90, 116, 181, 13, 170),
    pause: d(211, 22, 221, 251, 74, 121, 193, 47),
    unpause: d(169, 144, 4, 38, 10, 141, 188, 255),
    deposit: d(242, 35, 198, 137, 82, 225, 242, 182),
    depositNative: d(13, 158, 13, 223, 95, 213, 28, 6),
    release: d(253, 249, 15, 206, 28, 127, 193, 241),
    releaseNative: d(140, 16, 10, 50, 169, 242, 249, 219),
  },
  account: {
    Config: d(155, 12, 170, 224, 30, 250, 204, 130),
    Asset: d(234, 180, 241, 252, 139, 224, 160, 8),
    DepositReceipt: d(64, 175, 24, 183, 138, 109, 70, 78),
    Released: d(200, 119, 122, 5, 75, 119, 141, 241),
  },
  event: {
    Deposited: d(111, 141, 26, 45, 161, 35, 100, 57),
    ReleasedEvent: d(253, 2, 177, 45, 90, 207, 166, 0),
    PausedEvent: d(43, 14, 250, 236, 116, 42, 177, 89),
    UnpausedEvent: d(150, 198, 191, 67, 103, 86, 160, 55),
  },
} as const;

/** Program error codes (Anchor custom errors start at 6000), in the order of `BridgeError`. */
export const PROGRAM_ERRORS = [
  'Paused',
  'NotPaused',
  'NotGuardian',
  'NotAdmin',
  'NotPendingAdmin',
  'InvalidDomain',
  'InvalidPrefix',
  'InvalidAttesterSet',
  'InvalidLimits',
  'AssetDisabled',
  'AmountOutOfRange',
  'InvalidRecipient',
  'ReasonTooLong',
  'InvalidAmount',
  'DailyLimitExceeded',
  'MissingSignatures',
  'MalformedSignatures',
  'WrongMessage',
  'NotAttester',
  'DuplicateSigner',
  'NotEnoughSignatures',
  'Overflow',
] as const;
export type ProgramError = (typeof PROGRAM_ERRORS)[number];

/** Name of a program error from its custom code, or null. */
export function programErrorName(code: number): ProgramError | null {
  return PROGRAM_ERRORS[code - 6000] ?? null;
}

// ------------------------------------------------------------------------------------------------ PDAs

const u64le = (x: bigint) => new BorshWriter().u64(x).bytes();

async function pda(program: Address, seeds: Uint8Array[]): Promise<Address> {
  const [a] = await getProgramDerivedAddress({ programAddress: program, seeds });
  return a;
}

export const findConfigPda = (program: Address) => pda(program, [utf8.encode('config')]);
export const findAssetPda = (program: Address, mint: Address) =>
  pda(program, [utf8.encode('asset'), bytesOf(mint)]);
export const findVaultPda = (program: Address, mint: Address) =>
  pda(program, [utf8.encode('vault'), bytesOf(mint)]);
export const findDepositPda = (program: Address, nonce: bigint) =>
  pda(program, [utf8.encode('deposit'), u64le(nonce)]);
export const findReleasedPda = (program: Address, outboundId: bigint) =>
  pda(program, [utf8.encode('released'), u64le(outboundId)]);
/** Associated token account of `owner` for a classic SPL `mint`. */
export const findAta = (owner: Address, mint: Address) =>
  pda(ASSOCIATED_TOKEN_PROGRAM, [bytesOf(owner), bytesOf(TOKEN_PROGRAM), bytesOf(mint)]);

// ------------------------------------------------------------------------------------------------ release payload

export interface SolanaRelease {
  programId: Address;
  outboundId: bigint;
  mint: Address;
  recipient: Address;
  amount: bigint;
}

/** Borsh `{ domain, program_id, outbound_id, mint, recipient, amount }`: the bytes each attester signs (ed25519). */
export function solanaReleaseMessage(domain: string, r: SolanaRelease): Uint8Array {
  return new BorshWriter()
    .string(domain)
    .pubkey(r.programId)
    .u64(r.outboundId)
    .pubkey(r.mint)
    .pubkey(r.recipient)
    .u64(r.amount)
    .bytes();
}

export interface Ed25519Signature {
  publicKey: Uint8Array;
  signature: Uint8Array;
}

/**
 * One Ed25519 program instruction carrying every signature over one shared message, all offsets inside this
 * instruction (index u16::MAX): the layout `release` introspects. Put it right before the release instruction.
 */
export function ed25519Instruction(
  sigs: readonly Ed25519Signature[],
  message: Uint8Array,
): Instruction {
  const n = sigs.length;
  if (n === 0 || n > 16) throw new RangeError('ed25519: 1..16 signatures');
  const header = 2 + n * 14;
  const msgOff = header + n * 96;
  const total = msgOff + message.length;
  if (total > 0xffff) throw new RangeError('ed25519: instruction too large');
  const data = new Uint8Array(total);
  const v = new DataView(data.buffer);
  data[0] = n;
  sigs.forEach((s, i) => {
    if (s.publicKey.length !== 32 || s.signature.length !== 64)
      throw new RangeError('ed25519: bad key/signature');
    const pk = header + i * 96;
    const sig = pk + 32;
    const o = 2 + i * 14;
    for (const [k, x] of [sig, 0xffff, pk, 0xffff, msgOff, message.length, 0xffff].entries()) {
      v.setUint16(o + k * 2, x, true);
    }
    data.set(s.publicKey, pk);
    data.set(s.signature, sig);
  });
  data.set(message, msgOff);
  return { programAddress: ED25519_PROGRAM, data };
}

// ------------------------------------------------------------------------------------------------ instructions

type Signer = Address | TransactionSigner;
const signerAddress = (s: Signer): Address => (typeof s === 'string' ? s : s.address);
const ro = (a: Address) => ({ address: a, role: AccountRole.READONLY });
const w = (a: Address) => ({ address: a, role: AccountRole.WRITABLE });
const sig = (s: Signer, writable: boolean) =>
  typeof s === 'string'
    ? { address: s, role: writable ? AccountRole.WRITABLE_SIGNER : AccountRole.READONLY_SIGNER }
    : {
        address: s.address,
        role: writable ? AccountRole.WRITABLE_SIGNER : AccountRole.READONLY_SIGNER,
        signer: s,
      };

const data = (disc: Uint8Array, body: (wr: BorshWriter) => void = () => undefined) => {
  const wr = new BorshWriter().raw(disc);
  body(wr);
  return wr.bytes();
};

export interface InitializeArgs {
  domain: string;
  recipientPrefix: string;
  guardian: Address;
  attesters: readonly Address[];
  threshold: number;
}

export async function initializeIx(
  program: Address,
  admin: Signer,
  a: InitializeArgs,
): Promise<Instruction> {
  return {
    programAddress: program,
    accounts: [w(await findConfigPda(program)), sig(admin, true), ro(SYSTEM_PROGRAM)],
    data: data(DISCRIMINATORS.ix.initialize, (x) =>
      x
        .string(a.domain)
        .string(a.recipientPrefix)
        .pubkey(a.guardian)
        .vec(a.attesters, (k) => void x.pubkey(k))
        .u8(a.threshold),
    ),
  };
}

export interface AssetLimits {
  enabled: boolean;
  minAmount: bigint;
  maxPerTx: bigint;
  dailyLimit: bigint;
}

const limits = (l: AssetLimits) => (x: BorshWriter) =>
  void x.bool(l.enabled).u64(l.minAmount).u64(l.maxPerTx).u64(l.dailyLimit);

export async function registerAssetIx(
  program: Address,
  admin: Signer,
  mint: Address,
  l: AssetLimits,
): Promise<Instruction> {
  const config = await findConfigPda(program);
  const asset = await findAssetPda(program, mint);
  const vault = await findVaultPda(program, mint);
  if (mint === SOLANA_NATIVE) {
    return {
      programAddress: program,
      accounts: [ro(config), sig(admin, true), w(asset), w(vault), ro(SYSTEM_PROGRAM)],
      data: data(DISCRIMINATORS.ix.registerNativeAsset, limits(l)),
    };
  }
  return {
    programAddress: program,
    accounts: [
      ro(config),
      sig(admin, true),
      ro(mint),
      w(asset),
      w(vault),
      ro(TOKEN_PROGRAM),
      ro(SYSTEM_PROGRAM),
    ],
    data: data(DISCRIMINATORS.ix.registerTokenAsset, limits(l)),
  };
}

export async function updateAssetIx(
  program: Address,
  admin: Signer,
  mint: Address,
  l: AssetLimits,
): Promise<Instruction> {
  return {
    programAddress: program,
    accounts: [
      ro(await findConfigPda(program)),
      sig(admin, false),
      w(await findAssetPda(program, mint)),
    ],
    data: data(DISCRIMINATORS.ix.updateAsset, limits(l)),
  };
}

export async function setAttestersIx(
  program: Address,
  admin: Signer,
  attesters: readonly Address[],
  threshold: number,
): Promise<Instruction> {
  return {
    programAddress: program,
    accounts: [w(await findConfigPda(program)), sig(admin, false)],
    data: data(DISCRIMINATORS.ix.setAttesters, (x) =>
      x.vec(attesters, (k) => void x.pubkey(k)).u8(threshold),
    ),
  };
}

export async function pauseIx(
  program: Address,
  signer: Signer,
  reason: string,
): Promise<Instruction> {
  return {
    programAddress: program,
    accounts: [w(await findConfigPda(program)), sig(signer, false)],
    data: data(DISCRIMINATORS.ix.pause, (x) => void x.string(reason)),
  };
}

export async function unpauseIx(program: Address, guardian: Signer): Promise<Instruction> {
  return {
    programAddress: program,
    accounts: [w(await findConfigPda(program)), sig(guardian, false)],
    data: data(DISCRIMINATORS.ix.unpause),
  };
}

/**
 * Deposit instruction for `mint` (SPL) or `SOLANA_NATIVE`. `nextNonce` is `config.depositNonce + 1`: the receipt PDA
 * depends on it, so read the config right before sending (a concurrent deposit makes the transaction fail, retry).
 */
export async function depositIx(
  program: Address,
  depositor: Signer,
  p: { mint: Address; amount: bigint; recipient: string; nextNonce: bigint },
): Promise<Instruction> {
  const config = await findConfigPda(program);
  const asset = await findAssetPda(program, p.mint);
  const vault = await findVaultPda(program, p.mint);
  const receipt = await findDepositPda(program, p.nextNonce);
  const body = (x: BorshWriter) => void x.u64(p.amount).string(p.recipient);
  if (p.mint === SOLANA_NATIVE) {
    return {
      programAddress: program,
      accounts: [
        w(config),
        ro(asset),
        w(vault),
        sig(depositor, true),
        w(receipt),
        ro(SYSTEM_PROGRAM),
      ],
      data: data(DISCRIMINATORS.ix.depositNative, body),
    };
  }
  const from = await findAta(signerAddress(depositor), p.mint);
  return {
    programAddress: program,
    accounts: [
      w(config),
      ro(asset),
      ro(p.mint),
      w(vault),
      w(from),
      sig(depositor, true),
      w(receipt),
      ro(TOKEN_PROGRAM),
      ro(SYSTEM_PROGRAM),
    ],
    data: data(DISCRIMINATORS.ix.deposit, body),
  };
}

/** Creates `owner`'s associated token account if it is missing (idempotent). */
export async function createAtaIdempotentIx(
  payer: Signer,
  owner: Address,
  mint: Address,
): Promise<Instruction> {
  return {
    programAddress: ASSOCIATED_TOKEN_PROGRAM,
    accounts: [
      sig(payer, true),
      w(await findAta(owner, mint)),
      ro(owner),
      ro(mint),
      ro(SYSTEM_PROGRAM),
      ro(TOKEN_PROGRAM),
    ],
    data: Uint8Array.of(1),
  };
}

/**
 * The instructions of a release transaction: (ATA creation for SPL), the Ed25519 signature check, then `release`.
 * `payer` relays and pays the `Released` PDA rent.
 */
export async function releaseInstructions(
  domain: string,
  payer: Signer,
  r: SolanaRelease,
  signatures: readonly Ed25519Signature[],
): Promise<Instruction[]> {
  const program = r.programId;
  const message = solanaReleaseMessage(domain, r);
  const config = await findConfigPda(program);
  const asset = await findAssetPda(program, r.mint);
  const vault = await findVaultPda(program, r.mint);
  const released = await findReleasedPda(program, r.outboundId);
  const body = (x: BorshWriter) => void x.u64(r.outboundId).u64(r.amount);
  const verify = ed25519Instruction(signatures, message);
  if (r.mint === SOLANA_NATIVE) {
    return [
      verify,
      {
        programAddress: program,
        accounts: [
          ro(config),
          w(asset),
          w(vault),
          w(r.recipient),
          w(released),
          sig(payer, true),
          ro(INSTRUCTIONS_SYSVAR),
          ro(SYSTEM_PROGRAM),
        ],
        data: data(DISCRIMINATORS.ix.releaseNative, body),
      },
    ];
  }
  return [
    await createAtaIdempotentIx(payer, r.recipient, r.mint),
    verify,
    {
      programAddress: program,
      accounts: [
        ro(config),
        w(asset),
        ro(r.mint),
        w(vault),
        ro(r.recipient),
        w(await findAta(r.recipient, r.mint)),
        w(released),
        sig(payer, true),
        ro(INSTRUCTIONS_SYSVAR),
        ro(TOKEN_PROGRAM),
        ro(SYSTEM_PROGRAM),
      ],
      data: data(DISCRIMINATORS.ix.release, body),
    },
  ];
}

// ------------------------------------------------------------------------------------------------ accounts

function checkDisc(b: Uint8Array, disc: Uint8Array, name: string): BorshReader {
  if (b.length < 8 || !disc.every((x, i) => b[i] === x))
    throw new TypeError(`not a ${name} account`);
  return new BorshReader(b.subarray(8));
}

export interface BridgeConfigAccount {
  admin: Address;
  pendingAdmin: Address | null;
  guardian: Address;
  paused: boolean;
  threshold: number;
  depositNonce: bigint;
  bump: number;
  domain: string;
  recipientPrefix: string;
  attesters: Address[];
}

export function decodeConfig(b: Uint8Array): BridgeConfigAccount {
  const r = checkDisc(b, DISCRIMINATORS.account.Config, 'Config');
  return {
    admin: r.pubkey(),
    pendingAdmin: r.option(() => r.pubkey()),
    guardian: r.pubkey(),
    paused: r.bool(),
    threshold: r.u8(),
    depositNonce: r.u64(),
    bump: r.u8(),
    domain: r.string(),
    recipientPrefix: r.string(),
    attesters: r.vec(() => r.pubkey()),
  };
}

export interface BridgeAssetAccount {
  mint: Address;
  decimals: number;
  enabled: boolean;
  minAmount: bigint;
  maxPerTx: bigint;
  dailyLimit: bigint;
  windowStart: bigint;
  windowUsed: bigint;
}

export function decodeAsset(b: Uint8Array): BridgeAssetAccount {
  const r = checkDisc(b, DISCRIMINATORS.account.Asset, 'Asset');
  return {
    mint: r.pubkey(),
    decimals: r.u8(),
    enabled: r.bool(),
    minAmount: r.u64(),
    maxPerTx: r.u64(),
    dailyLimit: r.u64(),
    windowStart: r.i64(),
    windowUsed: r.u64(),
  };
}

export interface DepositReceiptAccount {
  nonce: bigint;
  mint: Address;
  depositor: Address;
  amount: bigint;
  slot: bigint;
  recipient: string;
}

export function decodeDepositReceipt(b: Uint8Array): DepositReceiptAccount {
  const r = checkDisc(b, DISCRIMINATORS.account.DepositReceipt, 'DepositReceipt');
  const nonce = r.u64();
  const mint = r.pubkey();
  const depositor = r.pubkey();
  const amount = r.u64();
  const slot = r.u64();
  r.u8();
  return { nonce, mint, depositor, amount, slot, recipient: r.string() };
}

export interface ReleasedAccount {
  outboundId: bigint;
  mint: Address;
  recipient: Address;
  amount: bigint;
  slot: bigint;
}

export function decodeReleased(b: Uint8Array): ReleasedAccount {
  const r = checkDisc(b, DISCRIMINATORS.account.Released, 'Released');
  return {
    outboundId: r.u64(),
    mint: r.pubkey(),
    recipient: r.pubkey(),
    amount: r.u64(),
    slot: r.u64(),
  };
}

// ------------------------------------------------------------------------------------------------ events

export interface DepositedEvent {
  nonce: bigint;
  mint: Address;
  depositor: Address;
  recipient: string;
  amount: bigint;
}

const b64 = getBase64Encoder();

/**
 * `Deposited` events emitted by `program` in a transaction's log, in order. Log lines are attributed through the
 * invoke/success stack, so another program printing `Program data:` cannot inject an event. The index in the returned
 * array is the deposit's event_index for x/bridge.
 */
export function parseDepositedEvents(logs: readonly string[], program: Address): DepositedEvent[] {
  const stack: string[] = [];
  const out: DepositedEvent[] = [];
  for (const line of logs) {
    const inv = /^Program (\w+) invoke \[\d+\]$/.exec(line);
    if (inv) {
      stack.push(inv[1] ?? '');
      continue;
    }
    if (/^Program \w+ (success|failed)/.test(line)) {
      stack.pop();
      continue;
    }
    if (stack.at(-1) !== program || !line.startsWith('Program data: ')) continue;
    let raw: Uint8Array;
    try {
      raw = new Uint8Array(b64.encode(line.slice('Program data: '.length)));
    } catch {
      continue;
    }
    const disc = DISCRIMINATORS.event.Deposited;
    if (raw.length < 8 || !disc.every((x, i) => raw[i] === x)) continue;
    const r = new BorshReader(raw.subarray(8));
    out.push({
      nonce: r.u64(),
      mint: r.pubkey(),
      depositor: r.pubkey(),
      recipient: r.string(),
      amount: r.u64(),
    });
  }
  return out;
}
