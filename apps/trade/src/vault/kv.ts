/**
 * Storage of the trading-wallet vault: IndexedDB in the browser, a memory map in tests. Only the
 * encrypted envelopes and non-secret metadata (labels, addresses) are ever written.
 */
export interface KeyValueStore {
  get<T>(key: string): Promise<T | undefined>;
  set<T>(key: string, value: T): Promise<void>;
  remove(key: string): Promise<void>;
}

const STORE = 'kv';

function promisify<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'));
  });
}

/** One object store `kv` in the database `name`; values are JSON strings. */
export class IndexedDbStore implements KeyValueStore {
  private readonly db: Promise<IDBDatabase>;

  constructor(name: string, factory: IDBFactory | undefined = globalThis.indexedDB) {
    this.db = new Promise((resolve, reject) => {
      if (!factory) {
        reject(new Error('This browser has no IndexedDB: trading wallets need it'));
        return;
      }
      const req = factory.open(name, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error('IndexedDB is not available'));
    });
    // a rejected open is reported by the first call, not as an unhandled rejection
    this.db.catch(() => undefined);
  }

  private async tx(mode: IDBTransactionMode): Promise<IDBObjectStore> {
    return (await this.db).transaction(STORE, mode).objectStore(STORE);
  }

  async get<T>(key: string): Promise<T | undefined> {
    const v = await promisify((await this.tx('readonly')).get(key));
    return v === undefined ? undefined : (JSON.parse(String(v)) as T);
  }

  async set<T>(key: string, value: T): Promise<void> {
    await promisify((await this.tx('readwrite')).put(JSON.stringify(value), key));
  }

  async remove(key: string): Promise<void> {
    await promisify((await this.tx('readwrite')).delete(key));
  }
}

/** In-memory store (tests, and browsers where IndexedDB is blocked: nothing survives a reload). */
export class MemoryStore implements KeyValueStore {
  readonly data = new Map<string, string>();

  async get<T>(key: string): Promise<T | undefined> {
    const v = this.data.get(key);
    return v === undefined ? undefined : (JSON.parse(v) as T);
  }

  async set<T>(key: string, value: T): Promise<void> {
    this.data.set(key, JSON.stringify(value));
  }

  async remove(key: string): Promise<void> {
    this.data.delete(key);
  }
}
