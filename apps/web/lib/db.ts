// Tiny IndexedDB key-value layer: an offline snapshot plus the unsent-message queue (which can hold files).
let open: Promise<IDBDatabase> | undefined;
const NAME = 'nsapp';
const db = () => (open ??= new Promise((res, rej) => {
  const r = indexedDB.open(NAME, 1);
  r.onupgradeneeded = () => { r.result.createObjectStore('kv'); r.result.createObjectStore('outbox', { keyPath: 'id' }); };
  r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
}));
async function run<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  const d = await db();
  return new Promise((res, rej) => { const r = fn(d.transaction(store, mode).objectStore(store)); r.onsuccess = () => res(r.result as T); r.onerror = () => rej(r.error); });
}
export const kvGet = <T,>(k: string) => run<T | undefined>('kv', 'readonly', (s) => s.get(k)).catch(() => undefined);
export const kvSet = (k: string, v: unknown) => run('kv', 'readwrite', (s) => s.put(v, k)).catch(() => undefined);
export const outboxAll = <T,>() => run<T[]>('outbox', 'readonly', (s) => s.getAll()).catch(() => [] as T[]);
export const outboxPut = (v: unknown) => run('outbox', 'readwrite', (s) => s.put(v)).catch(() => undefined);
export const outboxDel = (id: string) => run('outbox', 'readwrite', (s) => s.delete(id)).catch(() => undefined);
export async function wipe() {
  await Promise.all([run('kv', 'readwrite', (s) => s.clear()), run('outbox', 'readwrite', (s) => s.clear())]).catch(() => undefined);
  await caches.delete('nsapp-media').catch(() => false);
}
