/**
 * Storage the wallet persists to. Only encrypted secrets and non-secret metadata ever reach it:
 * the extension implements it over `chrome.storage.local`, the web wallet over IndexedDB, tests in
 * memory. Values must be JSON-serializable.
 */
export interface KeyValueStore {
  get<T>(key: string): Promise<T | undefined>;
  set<T>(key: string, value: T): Promise<void>;
  remove(key: string): Promise<void>;
}

/** In-memory store (tests, and the web wallet when IndexedDB is unavailable). */
export class MemoryStore implements KeyValueStore {
  private readonly map = new Map<string, string>();

  async get<T>(key: string): Promise<T | undefined> {
    const v = this.map.get(key);
    return v === undefined ? undefined : (JSON.parse(v) as T);
  }

  async set<T>(key: string, value: T): Promise<void> {
    this.map.set(key, JSON.stringify(value));
  }

  async remove(key: string): Promise<void> {
    this.map.delete(key);
  }

  /** Raw serialized values (tests check that no secret is stored in clear). */
  dump(): string {
    return [...this.map.values()].join('\n');
  }
}

/**
 * Keeps the unlocked session across restarts of the extension service worker (MV3 stops idle
 * workers). Implementations store an opaque blob that is useless without a key held elsewhere;
 * the web wallet has none: a reload locks it.
 */
export interface SessionStore {
  save(secrets: Uint8Array, meta: { autoLockAt: number }): Promise<void>;
  load(): Promise<{ secrets: Uint8Array; autoLockAt: number } | null>;
  clear(): Promise<void>;
}
