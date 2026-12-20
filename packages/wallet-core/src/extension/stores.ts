/**
 * Extension storage: the vault and settings in `chrome.storage.local` (encrypted vault only), the
 * unlocked session in `chrome.storage.session` sealed with a non-extractable AES-GCM key kept in
 * the extension's IndexedDB (P08 §6: no plaintext key in `storage.session`), auto-lock on alarms.
 */
import type { Scheduler } from '../engine.ts';
import type { KeyValueStore, SessionStore } from '../storage.ts';

/** The slice of `chrome.storage.StorageArea` the wallet needs. */
export interface StorageAreaLike {
  get(key: string): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
  remove(key: string): Promise<void>;
}

export class ChromeStorageStore implements KeyValueStore {
  constructor(private readonly area: StorageAreaLike) {}

  async get<T>(key: string): Promise<T | undefined> {
    const r = await this.area.get(key);
    return r[key] as T | undefined;
  }

  async set<T>(key: string, value: T): Promise<void> {
    // Round-trip through JSON so only plain data is stored (same as the web store).
    await this.area.set({ [key]: JSON.parse(JSON.stringify(value)) as unknown });
  }

  async remove(key: string): Promise<void> {
    await this.area.remove(key);
  }
}

/** Holds the session wrapping key. `reset` makes every earlier blob undecryptable. */
export interface SessionKeyHolder {
  get(): Promise<CryptoKey>;
  reset(): Promise<void>;
}

const KEY_DB = 'degen-wallet-session';
const KEY_STORE = 'keys';
const KEY_ID = 'session';

function idb<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'));
  });
}

/** Non-extractable AES-256-GCM key stored as a CryptoKey object in IndexedDB. */
export class IndexedDbKeyHolder implements SessionKeyHolder {
  private db: Promise<IDBDatabase> | null = null;

  constructor(private readonly factory: IDBFactory = globalThis.indexedDB) {}

  private open(): Promise<IDBDatabase> {
    this.db ??= new Promise((resolve, reject) => {
      const req = this.factory.open(KEY_DB, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(KEY_STORE);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error('IndexedDB is not available'));
    });
    return this.db;
  }

  async get(): Promise<CryptoKey> {
    const db = await this.open();
    const existing = await idb(
      db.transaction(KEY_STORE, 'readonly').objectStore(KEY_STORE).get(KEY_ID),
    );
    if (existing) return existing as CryptoKey;
    const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, [
      'encrypt',
      'decrypt',
    ]);
    await idb(db.transaction(KEY_STORE, 'readwrite').objectStore(KEY_STORE).put(key, KEY_ID));
    return key;
  }

  async reset(): Promise<void> {
    const db = await this.open();
    await idb(db.transaction(KEY_STORE, 'readwrite').objectStore(KEY_STORE).delete(KEY_ID));
  }
}

/** In-memory key holder (tests; also what a page-only wallet would use). */
export class MemoryKeyHolder implements SessionKeyHolder {
  private key: CryptoKey | null = null;
  async get(): Promise<CryptoKey> {
    this.key ??= await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, [
      'encrypt',
      'decrypt',
    ]);
    return this.key;
  }
  async reset(): Promise<void> {
    this.key = null;
  }
}

const SESSION_KEY = 'degen-wallet:session';
const enc = new TextEncoder();

const b64 = (b: Uint8Array) => btoa(String.fromCharCode(...b));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

interface SealedSession {
  v: 1;
  iv: string;
  ct: string;
  autoLockAt: number;
}

export class SealedSessionStore implements SessionStore {
  constructor(
    private readonly area: StorageAreaLike,
    private readonly keys: SessionKeyHolder,
  ) {}

  async save(secrets: Uint8Array, meta: { autoLockAt: number }): Promise<void> {
    const key = await this.keys.get();
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = new Uint8Array(
      await crypto.subtle.encrypt(
        { name: 'AES-GCM', iv, additionalData: enc.encode(`${SESSION_KEY}:${meta.autoLockAt}`) },
        key,
        secrets as BufferSource,
      ),
    );
    const sealed: SealedSession = { v: 1, iv: b64(iv), ct: b64(ct), autoLockAt: meta.autoLockAt };
    await this.area.set({ [SESSION_KEY]: sealed });
  }

  async load(): Promise<{ secrets: Uint8Array; autoLockAt: number } | null> {
    const raw = (await this.area.get(SESSION_KEY))[SESSION_KEY] as SealedSession | undefined;
    if (!raw || raw.v !== 1 || typeof raw.iv !== 'string' || typeof raw.ct !== 'string')
      return null;
    try {
      const key = await this.keys.get();
      const pt = await crypto.subtle.decrypt(
        {
          name: 'AES-GCM',
          iv: unb64(raw.iv) as BufferSource,
          additionalData: enc.encode(`${SESSION_KEY}:${raw.autoLockAt}`),
        },
        key,
        unb64(raw.ct) as BufferSource,
      );
      return { secrets: new Uint8Array(pt), autoLockAt: raw.autoLockAt };
    } catch {
      await this.clear();
      return null;
    }
  }

  async clear(): Promise<void> {
    await this.area.remove(SESSION_KEY);
    await this.keys.reset();
  }
}

/** The slice of `chrome.alarms` the scheduler needs. */
export interface AlarmsLike {
  create(name: string, info: { when: number }): unknown;
  clear(name: string): unknown;
}

export const AUTO_LOCK_ALARM = 'degen-wallet:auto-lock';

/**
 * Auto-lock on `chrome.alarms` (survives the worker being stopped; the background calls
 * `engine.checkAutoLock()` on the alarm) plus an exact in-memory timer while the worker is awake.
 */
export class AlarmScheduler implements Scheduler {
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly alarms: AlarmsLike) {}

  schedule(at: number, cb: () => void): void {
    this.cancel();
    void this.alarms.create(AUTO_LOCK_ALARM, { when: at });
    this.timer = setTimeout(cb, Math.max(0, at - Date.now()));
  }

  cancel(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    void this.alarms.clear(AUTO_LOCK_ALARM);
  }
}
