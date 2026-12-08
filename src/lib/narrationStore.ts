const DB_NAME = 'gambit';
const DB_VERSION = 1;
const STORE = 'drafts';
const KEY = 'narration';

type StoredNarration = { blob: Blob; name: string };

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('indexedDB open failed'));
    request.onblocked = () => reject(new Error('indexedDB open blocked'));
  });
}

async function withStore<T>(
  mode: IDBTransactionMode,
  work: (store: IDBObjectStore) => IDBRequest,
): Promise<T> {
  const db = await openDb();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const request = work(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(request.result as T);
      tx.onerror = () => reject(tx.error ?? new Error('indexedDB transaction failed'));
      tx.onabort = () => reject(tx.error ?? new Error('indexedDB transaction aborted'));
    });
  } finally {
    db.close();
  }
}

export async function loadNarration(): Promise<StoredNarration | null> {
  try {
    const stored = await withStore<StoredNarration | undefined>('readonly', (store) =>
      store.get(KEY),
    );
    if (!stored || !(stored.blob instanceof Blob) || typeof stored.name !== 'string') {
      return null;
    }
    return stored;
  } catch {
    return null;
  }
}

export async function saveNarration(value: StoredNarration): Promise<void> {
  try {
    await withStore('readwrite', (store) => store.put(value, KEY));
  } catch {
  }
}

export async function clearNarration(): Promise<void> {
  try {
    await withStore('readwrite', (store) => store.delete(KEY));
  } catch {
  }
}
