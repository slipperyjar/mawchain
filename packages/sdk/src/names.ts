/**
 * Names (01 §9): validation bit-for-bit with chain/x/names/types/validation.go, a resolver with an
 * LRU cache (60 s, misses 10 s) and `parseRecipient` for every address field (02 §8: "anon.degen"
 * resolves through the SDK, the UI always shows the final address next to it).
 */
import { BECH32, CHAIN } from '@degen/config';
import type { Address } from '@degen/types';
import { addressKind, assertAddress, normalizeAddress } from './address.ts';
import { fromEmojiAddress, looksLikeEmojiAddress } from './emoji.ts';
import { ValidationError } from './errors.ts';

export const MIN_NAME_LENGTH = 3;
export const MAX_NAME_LENGTH = 20;
/** Implied top-level domain, never stored on chain: ".degen". */
export const TLD = `.${CHAIN.codename}`;
const NAME_RE = /^[a-z0-9](?:[a-z0-9-]{1,18})[a-z0-9]$/;

/** Throws ValidationError unless `name` (without TLD) is a valid name. */
export function validateName(name: string): void {
  if (!NAME_RE.test(name)) {
    throw new ValidationError(
      `"${name}" must be ${MIN_NAME_LENGTH}–${MAX_NAME_LENGTH} characters of a-z, 0-9 and inner hyphens`,
    );
  }
  if (name.length >= 4 && name.slice(2, 4) === '--') {
    throw new ValidationError(`"${name}": hyphens at positions 3–4 are reserved`);
  }
}

export function isValidName(name: string): boolean {
  try {
    validateName(name);
    return true;
  } catch {
    return false;
  }
}

/** "Anon.DEGEN " → "anon"; null when the input is not a valid name. */
export function normalizeName(input: string): string | null {
  let s = input.trim().toLowerCase();
  if (s.endsWith(TLD)) s = s.slice(0, -TLD.length);
  return isValidName(s) ? s : null;
}

/** "anon" → "anon.degen". */
export function formatName(name: string): string {
  return name.endsWith(TLD) ? name : `${name}${TLD}`;
}

/** Whether a typed value should be treated as a name rather than an address. */
export function looksLikeName(input: string): boolean {
  const s = input.trim().toLowerCase();
  return s.endsWith(TLD) || (!s.startsWith(`${BECH32.accAddr}1`) && normalizeName(s) !== null);
}

/** Where names come from: the indexer API, the chain REST, or both (see `fallbackResolver`). */
export interface NameResolver {
  /** Address of an ACTIVE name, or null (unknown, expired or in grace). */
  resolve(name: string): Promise<Address | null>;
  /** Primary name of an address (without TLD), or null. */
  reverse(address: Address): Promise<string | null>;
}

/** Tries `primary`, and `secondary` when the primary throws (e.g. the indexer is down). */
export function fallbackResolver(primary: NameResolver, secondary: NameResolver): NameResolver {
  return {
    resolve: (name) => primary.resolve(name).catch(() => secondary.resolve(name)),
    reverse: (address) => primary.reverse(address).catch(() => secondary.reverse(address)),
  };
}

export interface NameServiceOptions {
  /** Cache lifetime of a hit. Default 60 s (P05). */
  ttlMs?: number;
  /** Cache lifetime of a miss (null). Default 10 s, so a fresh registration shows up quickly. */
  negativeTtlMs?: number;
  /** LRU size. Default 500 entries per direction. */
  maxEntries?: number;
  now?: () => number;
}

class Lru<V> {
  private readonly map = new Map<string, { value: V; expires: number }>();
  constructor(private readonly max: number) {}
  get(key: string, now: number): { value: V } | undefined {
    const e = this.map.get(key);
    if (!e) return undefined;
    this.map.delete(key);
    if (e.expires <= now) return undefined;
    this.map.set(key, e);
    return { value: e.value };
  }
  set(key: string, value: V, expires: number): void {
    this.map.delete(key);
    this.map.set(key, { value, expires });
    while (this.map.size > this.max) {
      const oldest = this.map.keys().next();
      if (oldest.done) break;
      this.map.delete(oldest.value);
    }
  }
  delete(key: string): void {
    this.map.delete(key);
  }
  clear(): void {
    this.map.clear();
  }
}

/** Cached name resolution with in-flight de-duplication. */
export class NameService {
  private readonly forward: Lru<Address | null>;
  private readonly backward: Lru<string | null>;
  private readonly inflight = new Map<string, Promise<string | null>>();
  private readonly ttl: number;
  private readonly negativeTtl: number;
  private readonly now: () => number;

  constructor(
    private readonly source: NameResolver,
    opts: NameServiceOptions = {},
  ) {
    this.ttl = opts.ttlMs ?? 60_000;
    this.negativeTtl = opts.negativeTtlMs ?? 10_000;
    this.now = opts.now ?? Date.now;
    this.forward = new Lru(opts.maxEntries ?? 500);
    this.backward = new Lru(opts.maxEntries ?? 500);
  }

  /** "anon.degen" or "anon" → address; null for unknown, expired or invalid names. */
  async resolve(input: string): Promise<Address | null> {
    const name = normalizeName(input);
    if (!name) return null;
    return this.cached(`f:${name}`, this.forward, () => this.source.resolve(name));
  }

  /** Address → primary name without TLD (use `formatName` to display). */
  async reverse(address: Address): Promise<string | null> {
    if (addressKind(address) !== 'account') return null;
    return this.cached(`r:${address}`, this.backward, () => this.source.reverse(address));
  }

  /** Drops cached entries, e.g. after the user registered or transferred a name. */
  invalidate(nameOrAddress?: string): void {
    if (nameOrAddress === undefined) {
      this.forward.clear();
      this.backward.clear();
      return;
    }
    const name = normalizeName(nameOrAddress);
    if (name) this.forward.delete(`f:${name}`);
    this.backward.delete(`r:${nameOrAddress}`);
  }

  private async cached<V extends string | null>(
    key: string,
    lru: Lru<V>,
    load: () => Promise<V>,
  ): Promise<V> {
    const hit = lru.get(key, this.now());
    if (hit) return hit.value;
    const pending = this.inflight.get(key) as Promise<V> | undefined;
    if (pending) return pending;
    const p = load()
      .then((value) => {
        lru.set(key, value, this.now() + (value === null ? this.negativeTtl : this.ttl));
        return value;
      })
      .finally(() => this.inflight.delete(key));
    this.inflight.set(key, p);
    return p;
  }
}

export type Recipient =
  | { kind: 'address'; input: string; address: Address }
  | { kind: 'emoji'; input: string; address: Address }
  | { kind: 'name'; input: string; name: string; address: Address };

/**
 * Parses what a user typed into an address field: a wallet address, an emoji address (02 §8.1),
 * or a name resolved through `names`. Token addresses (TA) are refused with "That is a token
 * address. Send to a wallet".
 */
export async function parseRecipient(input: string, names?: NameService): Promise<Recipient> {
  const raw = input.trim();
  if (!raw) throw new ValidationError('Enter an address or a name');
  if (looksLikeEmojiAddress(raw)) {
    return { kind: 'emoji', input: raw, address: fromEmojiAddress(raw) };
  }
  if (looksLikeName(raw)) {
    const name = normalizeName(raw);
    if (!name) throw new ValidationError(`"${raw}" is not a valid name`);
    if (!names) throw new ValidationError('Name resolution is not available here');
    const address = await names.resolve(name);
    if (!address) throw new ValidationError(`${formatName(name)} is not registered or has expired`);
    return { kind: 'name', input: raw, name, address };
  }
  const address = normalizeAddress(raw);
  assertAddress(address, 'account');
  return { kind: 'address', input: raw, address };
}
