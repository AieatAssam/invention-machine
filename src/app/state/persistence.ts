import { openLabDb, type LabDb } from '@/persist';

let dbPromise: Promise<LabDb> | null = null;

/** Lazily opened singleton database (falls back to memory if IndexedDB is unavailable). */
export function getDb(): Promise<LabDb> {
  dbPromise ??= openLabDb();
  return dbPromise;
}

/** Tests: substitute an in-memory db. */
export function setDbForTests(db: Promise<LabDb> | null): void { dbPromise = db; }
