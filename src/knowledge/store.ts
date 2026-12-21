// Keeps the imported knowledge pack in this browser (IndexedDB). Nothing is uploaded.
// If IndexedDB is unavailable (private window, blocked storage) the functions fail
// quietly and the app works without the pack.

import { validatePack, type KnowledgePack } from './pack.ts';

const DB_NAME = 'writethisai';
const STORE = 'kv';
const KEY = 'knowledge-pack';

function open(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      if (typeof indexedDB === 'undefined') return resolve(null);
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function run<T>(db: IDBDatabase, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T | null> {
  return new Promise((resolve) => {
    try {
      const req = fn(db.transaction(STORE, mode).objectStore(STORE));
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

/** Returns false if the browser would not store it. */
export async function savePack(pack: KnowledgePack): Promise<boolean> {
  const db = await open();
  if (!db) return false;
  const ok = (await run(db, 'readwrite', (s) => s.put(pack, KEY))) !== null;
  db.close();
  return ok;
}

export async function loadPack(): Promise<KnowledgePack | null> {
  const db = await open();
  if (!db) return null;
  const raw = await run<unknown>(db, 'readonly', (s) => s.get(KEY));
  db.close();
  if (!raw) return null;
  try {
    return validatePack(raw);
  } catch {
    return null; // an older or damaged copy: behave as if there is none
  }
}

export async function clearPack(): Promise<void> {
  const db = await open();
  if (!db) return;
  await run(db, 'readwrite', (s) => s.delete(KEY));
  db.close();
}
