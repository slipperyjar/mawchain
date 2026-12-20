/**
 * IndexedDB `KeyValueStore` for the web wallet (P08 §4). Only the encrypted vault and non-secret
 * metadata are written here.
 */
import type { KeyValueStore } from '../storage.ts';

const STORE = 'kv';

function promisify<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'));
  });
}

export class IndexedDbStore implements KeyValueStore {
  private readonly db: Promise<IDBDatabase>;

  constructor(name: string, factory: IDBFactory = globalThis.indexedDB) {
    this.db = new Promise((resolve, reject) => {
      const req = factory.open(name, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error('IndexedDB is not available'));
    });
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
