/**
 * Attester env (P14). Keys come only from the server environment (never VITE_, never committed):
 *  - ATTESTER_MNEMONIC: the Degen operator account that votes and submits signatures (pays gas in DEGEN);
 *  - ATTESTER_EVM_KEY: secp256k1 key whose address is the attester's `evm_signer` (signs EVM releases);
 *  - ATTESTER_SOLANA_SEED: 32-byte ed25519 seed whose public key is the attester's `solana_signer`;
 *  - RELAYER_EVM_KEY / RELAYER_SOLANA_SECRET: hot wallets that pay gas for releases (role `relay`);
 *  - GUARDIAN_MNEMONIC / GUARDIAN_EVM_KEY / GUARDIAN_SOLANA_SECRET: only on the host that auto-pauses.
 * Network identity comes from @degen/config (`DEGEN_ENV`) and packages/config/bridge.json. A role whose key is
 * missing refuses to start: an attester that silently skips signing would look healthy and stall withdrawals.
 */
import {
  BRIDGE_RELEASE_DOMAIN,
  bridgeNetwork,
  endpoints,
  getEnv,
  type BridgeChain,
  type DegenEnv,
} from '@degen/config';

export interface EnvSource {
  [key: string]: string | undefined;
}

export const ROLES = ['watch', 'sign', 'relay', 'reconcile'] as const;
export type Role = (typeof ROLES)[number];

export interface ChainEndpoint extends BridgeChain {
  /** Bridge contract or program, required for every chain the attester serves. */
  bridgeAddress: string;
  /** EVM: block to scan from when no cursor is stored. */
  startBlock: bigint | null;
}

export interface GuardianKeys {
  mnemonic: string;
  evmKey: `0x${string}` | null;
  solanaSecret: Uint8Array | null;
}

export interface AttesterEnv {
  env: DegenEnv;
  chainId: string;
  domain: string;
  rpcUrl: string;
  restUrl: string;
  databaseUrl: string;
  metricsPort: number;
  logLevel: string;
  roles: Set<Role>;
  pollMs: number;
  reconcileMs: number;
  /** Fallback relayers wait this long before releasing a withdrawal owned by another attester. */
  relayGraceMs: number;
  evmLogRange: bigint;
  mnemonic: string;
  evmKey: `0x${string}` | null;
  solanaSeed: Uint8Array | null;
  relayerEvmKey: `0x${string}` | null;
  relayerSolanaSecret: Uint8Array | null;
  autoPause: boolean;
  guardian: GuardianKeys | null;
  chains: ChainEndpoint[];
}

const str = (src: EnvSource, key: string): string | undefined => {
  const v = src[key]?.trim();
  return v ? v : undefined;
};

const int = (src: EnvSource, key: string, def: number, min: number, max: number): number => {
  const v = str(src, key);
  if (v === undefined) return def;
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max)
    throw new Error(`${key} must be an integer in [${min}, ${max}], got "${v}"`);
  return n;
};

const bool = (src: EnvSource, key: string, def: boolean): boolean => {
  const v = str(src, key)?.toLowerCase();
  if (v === undefined) return def;
  if (['1', 'true', 'yes', 'on'].includes(v)) return true;
  if (['0', 'false', 'no', 'off'].includes(v)) return false;
  throw new Error(`${key} must be a boolean (1/0, true/false), got "${v}"`);
};

function evmKey(src: EnvSource, key: string): `0x${string}` | null {
  const v = str(src, key);
  if (v === undefined) return null;
  const h = v.startsWith('0x') ? v : `0x${v}`;
  if (!/^0x[0-9a-fA-F]{64}$/.test(h)) throw new Error(`${key} must be a 32-byte hex private key`);
  return h.toLowerCase() as `0x${string}`;
}

const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

function base58Decode(s: string): Uint8Array {
  let n = 0n;
  for (const c of s) {
    const i = B58.indexOf(c);
    if (i < 0) throw new Error('not base58');
    n = n * 58n + BigInt(i);
  }
  const bytes: number[] = [];
  while (n > 0n) {
    bytes.unshift(Number(n & 0xffn));
    n >>= 8n;
  }
  for (const c of s) {
    if (c !== '1') break;
    bytes.unshift(0);
  }
  return Uint8Array.from(bytes);
}

/** 32-byte ed25519 seed as hex. */
function seed(src: EnvSource, key: string): Uint8Array | null {
  const v = str(src, key);
  if (v === undefined) return null;
  const h = v.replace(/^0x/, '');
  if (!/^[0-9a-fA-F]{64}$/.test(h)) throw new Error(`${key} must be a 32-byte hex ed25519 seed`);
  return Uint8Array.from({ length: 32 }, (_, i) => parseInt(h.slice(i * 2, i * 2 + 2), 16));
}

/** Solana keypair: the 64-byte JSON array of solana-keygen, or base58 of the same 64 bytes. */
function solanaSecret(src: EnvSource, key: string): Uint8Array | null {
  const v = str(src, key);
  if (v === undefined) return null;
  let bytes: Uint8Array;
  try {
    bytes = v.startsWith('[') ? Uint8Array.from(JSON.parse(v) as number[]) : base58Decode(v);
  } catch {
    throw new Error(`${key} must be a solana-keygen JSON array or base58 secret key`);
  }
  if (bytes.length !== 64) throw new Error(`${key} must hold 64 bytes (secret key and public key)`);
  return bytes;
}

const envKey = (id: string) => id.toUpperCase().replace(/-/g, '_');

export function loadAttesterEnv(src: EnvSource = process.env): AttesterEnv {
  const env = getEnv();
  const ep = endpoints(env);
  const databaseUrl = str(src, 'DATABASE_URL');
  if (!databaseUrl) throw new Error('DATABASE_URL is required');
  const mnemonic = str(src, 'ATTESTER_MNEMONIC');
  if (!mnemonic)
    throw new Error('ATTESTER_MNEMONIC is required (the Degen operator account of this attester)');

  const roles = new Set<Role>();
  for (const r of (str(src, 'ATTESTER_ROLES') ?? ROLES.join(',')).split(/[,\s]+/).filter(Boolean)) {
    if (!(ROLES as readonly string[]).includes(r))
      throw new Error(`ATTESTER_ROLES: unknown role "${r}"`);
    roles.add(r as Role);
  }
  if (roles.size === 0) throw new Error('ATTESTER_ROLES must name at least one role');

  const net = bridgeNetwork(env);
  const only = str(src, 'ATTESTER_CHAINS')
    ?.split(/[,\s]+/)
    .filter(Boolean);
  const chains: ChainEndpoint[] = [];
  for (const c of net.chains) {
    if (only && !only.includes(c.id)) continue;
    const address = str(src, `BRIDGE_ADDRESS_${envKey(c.id)}`) ?? c.bridgeAddress;
    if (!address) {
      throw new Error(
        `${c.id} has no bridgeAddress in bridge.json (${env}); deploy it and set it there or BRIDGE_ADDRESS_${envKey(c.id)}`,
      );
    }
    const start = str(src, `BRIDGE_START_BLOCK_${envKey(c.id)}`);
    if (start !== undefined && !/^\d+$/.test(start))
      throw new Error(`BRIDGE_START_BLOCK_${envKey(c.id)} must be a block number`);
    chains.push({
      ...c,
      rpc: (str(src, `BRIDGE_RPC_${envKey(c.id)}`) ?? c.rpc).replace(/\/+$/, ''),
      ...(c.ws !== undefined ? { ws: str(src, `BRIDGE_WS_${envKey(c.id)}`) ?? c.ws } : {}),
      bridgeAddress: address,
      startBlock: start !== undefined ? BigInt(start) : env === 'local' ? 0n : null,
    });
  }
  if (only) {
    for (const id of only)
      if (!chains.some((c) => c.id === id))
        throw new Error(`ATTESTER_CHAINS: ${id} is not in bridge.json (${env})`);
  }

  const kinds = new Set(chains.map((c) => c.kind));
  const ek = evmKey(src, 'ATTESTER_EVM_KEY');
  const ss = seed(src, 'ATTESTER_SOLANA_SEED');
  const rek = evmKey(src, 'RELAYER_EVM_KEY');
  const rss = solanaSecret(src, 'RELAYER_SOLANA_SECRET');
  const missing: string[] = [];
  if (roles.has('sign')) {
    if (kinds.has('evm') && !ek) missing.push('ATTESTER_EVM_KEY');
    if (kinds.has('solana') && !ss) missing.push('ATTESTER_SOLANA_SEED');
  }
  if (roles.has('relay')) {
    if (kinds.has('evm') && !rek) missing.push('RELAYER_EVM_KEY');
    if (kinds.has('solana') && !rss) missing.push('RELAYER_SOLANA_SECRET');
  }
  const autoPause = bool(src, 'AUTO_PAUSE', false);
  let guardian: GuardianKeys | null = null;
  if (autoPause) {
    const gm = str(src, 'GUARDIAN_MNEMONIC');
    const gek = evmKey(src, 'GUARDIAN_EVM_KEY');
    const gss = solanaSecret(src, 'GUARDIAN_SOLANA_SECRET');
    if (!roles.has('reconcile')) throw new Error('AUTO_PAUSE needs the reconcile role');
    if (!gm) missing.push('GUARDIAN_MNEMONIC');
    if (kinds.has('evm') && !gek) missing.push('GUARDIAN_EVM_KEY');
    if (kinds.has('solana') && !gss) missing.push('GUARDIAN_SOLANA_SECRET');
    if (gm) guardian = { mnemonic: gm, evmKey: gek, solanaSecret: gss };
  }
  if (missing.length)
    throw new Error(`missing keys for the configured roles: ${missing.join(', ')}`);

  return {
    env,
    chainId: ep.chainId,
    domain: BRIDGE_RELEASE_DOMAIN,
    rpcUrl: (str(src, 'RPC_URL') ?? ep.rpc).replace(/\/+$/, ''),
    restUrl: (str(src, 'REST_URL') ?? ep.rest).replace(/\/+$/, ''),
    databaseUrl,
    metricsPort: int(src, 'METRICS_PORT', 9467, 0, 65535),
    logLevel: str(src, 'LOG_LEVEL') ?? 'info',
    roles,
    pollMs: int(src, 'POLL_MS', env === 'local' ? 1000 : 4000, 200, 600_000),
    reconcileMs: int(src, 'RECONCILE_MS', 300_000, 1000, 3_600_000),
    relayGraceMs: int(src, 'RELAY_GRACE_MS', env === 'local' ? 5000 : 60_000, 0, 3_600_000),
    evmLogRange: BigInt(int(src, 'EVM_LOG_RANGE', 2000, 1, 100_000)),
    mnemonic,
    evmKey: ek,
    solanaSeed: ss,
    relayerEvmKey: rek,
    relayerSolanaSecret: rss,
    autoPause,
    guardian,
    chains,
  };
}
