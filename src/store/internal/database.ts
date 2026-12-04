export const DATABASE = 'elsewhere-voxel-world';
export const DATABASE_VERSION = 2;

export const WORLDS = 'worlds';
export const REQUESTS = 'requests';
export const HEADS = 'heads';
export const LOG = 'log';
export const CHECKPOINTS = 'checkpoints';
export const EPISODES = 'episodes';
const stores = [WORLDS, REQUESTS, HEADS, LOG, CHECKPOINTS, EPISODES];

export function storageError(reason: string, message: string, cause?: unknown) {
  return Object.assign(new Error(message, { cause }), { code: reason });
}

export function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export function openDatabase(indexedDB: IDBFactory | undefined = globalThis.indexedDB): Promise<IDBDatabase> {
  if (!indexedDB) {
    return Promise.reject(storageError('STORAGE_UNAVAILABLE', '当前浏览器缺少世界存档所需的存储能力。'));
  }
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, DATABASE_VERSION);
    let blocked = false;
    request.onupgradeneeded = () => {
      if (blocked) {
        request.transaction?.abort();
        return;
      }
      const db = request.result;
      for (const store of stores) {
        if (!db.objectStoreNames.contains(store)) db.createObjectStore(store);
      }
    };
    request.onblocked = () => {
      blocked = true;
      reject(storageError('STORAGE_IN_USE', '存档正在被其他游戏页面使用。'));
    };
    request.onsuccess = () => {
      const db = request.result;
      if (blocked) db.close();
      else resolve(db);
    };
    request.onerror = () => {
      const reason = request.error?.name === 'VersionError' ? 'UNSUPPORTED_SAVE_SCHEMA' : 'STORAGE_UNAVAILABLE';
      reject(storageError(reason, '无法打开世界存档。原档已保留。', request.error));
    };
  });
}

export async function transact<T>(
  db: IDBDatabase,
  stores: readonly string[],
  mode: IDBTransactionMode,
  perform: (transaction: IDBTransaction) => Promise<T>,
): Promise<T> {
  const transaction = mode === 'readwrite'
    ? db.transaction(stores, mode, { durability: 'strict' })
    : db.transaction(stores, mode);
  const finished = new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error ?? new Error('IndexedDB transaction aborted'));
  });
  void finished.catch(() => {});
  try {
    const result = await perform(transaction);
    await finished;
    return result;
  } catch (error) {
    try { transaction.abort(); } catch {}
    await finished.catch(() => {});
    throw error;
  }
}
