/**
 * Storage backends: IndexedDB (via idb) with a schema-versioned upgrade path,
 * and an in-memory fallback (private browsing, tests, IDB disabled).
 */
import { openDB, type IDBPDatabase, type IDBPTransaction } from 'idb';

export const DB_NAME = 'invention-machine';
/** Bump when adding stores/indexes; add a step to MIGRATIONS. */
export const DB_VERSION = 2;

export type StoreName = 'experiments' | 'checkpoints' | 'inventions' | 'challenges' | 'packs' | 'settings';
export const STORE_NAMES: readonly StoreName[] = ['experiments', 'checkpoints', 'inventions', 'challenges', 'packs', 'settings'];

/** Key path per store; secondary indexes are listed in MIGRATIONS. */
export const KEY_PATHS: Record<StoreName, string> = {
  experiments: 'id', checkpoints: 'id', inventions: 'id', challenges: 'id', packs: 'id', settings: 'key',
};
export const INDEXES: Partial<Record<StoreName, Record<string, string>>> = {
  experiments: { byChallenge: 'challengeId', byParent: 'parentId', byUpdated: 'updatedAt' },
  checkpoints: { byExperiment: 'experimentId', byCreated: 'createdAt' },
  inventions: { byChallenge: 'challengeId', byCreated: 'createdAt' },
};

/**
 * Schema migrations, applied in order inside the IDB upgrade transaction.
 * v1: all object stores + primary indexes.
 * v2: experiments.byUpdated, inventions.byCreated (for sorted listings).
 */
type UpgradeDb = IDBPDatabase<unknown>;
type UpgradeTx = IDBPTransaction<unknown, string[], 'versionchange'>;
export const MIGRATIONS: Record<number, (db: UpgradeDb, tx: UpgradeTx) => void> = {
  1: (db) => {
    for (const name of STORE_NAMES) {
      if (db.objectStoreNames.contains(name)) continue;
      db.createObjectStore(name, { keyPath: KEY_PATHS[name] });
    }
  },
  2: (_db, tx) => {
    for (const [store, idx] of Object.entries(INDEXES) as [StoreName, Record<string, string>][]) {
      const os = tx.objectStore(store);
      for (const [name, path] of Object.entries(idx)) if (!os.indexNames.contains(name)) os.createIndex(name, path);
    }
  },
};

export interface Backend {
  readonly persistent: boolean;
  get<T>(store: StoreName, key: string): Promise<T | undefined>;
  put<T>(store: StoreName, value: T): Promise<void>;
  putMany<T>(store: StoreName, values: T[]): Promise<void>;
  delete(store: StoreName, key: string): Promise<void>;
  deleteMany(store: StoreName, keys: string[]): Promise<void>;
  getAll<T>(store: StoreName): Promise<T[]>;
  getAllByIndex<T>(store: StoreName, index: string, value: IDBValidKey): Promise<T[]>;
  clear(store: StoreName): Promise<void>;
  count(store: StoreName): Promise<number>;
  close(): void;
}

export async function openIdbBackend(name = DB_NAME, factory?: IDBFactory): Promise<Backend> {
  const prev = (globalThis as { indexedDB?: IDBFactory }).indexedDB;
  // idb's openDB uses the global indexedDB; temporarily swap in an injected factory (tests).
  if (factory) (globalThis as { indexedDB?: IDBFactory }).indexedDB = factory;
  let db: IDBPDatabase<unknown>;
  try {
    db = await openDB(name, DB_VERSION, {
      upgrade(udb, oldVersion, _newVersion, tx) {
        for (let v = oldVersion + 1; v <= DB_VERSION; v++) MIGRATIONS[v]?.(udb, tx);
      },
      blocking() { db?.close(); },
    });
  } finally {
    if (factory) (globalThis as { indexedDB?: IDBFactory }).indexedDB = prev;
  }
  return {
    persistent: true,
    get: (s, k) => db.get(s, k),
    put: async (s, v) => { await db.put(s, v); },
    putMany: async (s, vs) => { const tx = db.transaction(s, 'readwrite'); await Promise.all([...vs.map((v) => tx.store.put(v)), tx.done]); },
    delete: (s, k) => db.delete(s, k),
    deleteMany: async (s, ks) => { const tx = db.transaction(s, 'readwrite'); await Promise.all([...ks.map((k) => tx.store.delete(k)), tx.done]); },
    getAll: (s) => db.getAll(s),
    getAllByIndex: (s, i, v) => db.getAllFromIndex(s, i, v),
    clear: (s) => db.clear(s),
    count: (s) => db.count(s),
    close: () => db.close(),
  };
}

/** Deep copy via structuredClone so callers can't mutate stored data (mirrors IDB semantics). */
const clone = <T>(v: T): T => (typeof structuredClone === 'function' ? structuredClone(v) : JSON.parse(JSON.stringify(v)));

export function createMemoryBackend(): Backend {
  const stores = new Map<StoreName, Map<string, unknown>>(STORE_NAMES.map((n) => [n, new Map()]));
  const keyOf = (s: StoreName, v: unknown) => String((v as Record<string, unknown>)[KEY_PATHS[s]]);
  return {
    persistent: false,
    get: async (s, k) => clone(stores.get(s)!.get(k)) as never,
    put: async (s, v) => { stores.get(s)!.set(keyOf(s, v), clone(v)); },
    putMany: async (s, vs) => { for (const v of vs) stores.get(s)!.set(keyOf(s, v), clone(v)); },
    delete: async (s, k) => { stores.get(s)!.delete(k); },
    deleteMany: async (s, ks) => { for (const k of ks) stores.get(s)!.delete(k); },
    getAll: async (s) => [...stores.get(s)!.values()].map(clone) as never,
    getAllByIndex: async (s, index, value) => {
      const path = INDEXES[s]?.[index];
      if (!path) throw new Error(`Unknown index ${s}.${index}`);
      return [...stores.get(s)!.values()].filter((v) => (v as Record<string, unknown>)[path] === value).map(clone) as never;
    },
    clear: async (s) => { stores.get(s)!.clear(); },
    count: async (s) => stores.get(s)!.size,
    close: () => {},
  };
}
