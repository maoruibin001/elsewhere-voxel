import type { HouseRecipe, HouseRecipeRef, RecipeRegistry } from '../../contracts/services/content.ts';
import { isRecipeRevision, makeRecipe, normalizeRecipeName, parseHouseAppearance, parseRecipeRef, parseStoredRecipe } from './recipe-record.ts';

const DATABASE = 'elsewhere-voxel-recipes';
const HEADS = 'recipes';
const VERSIONS = 'versions';

function openDatabase(factory: IDBFactory) {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = factory.open(DATABASE, 1);
    let blocked = false;
    request.onupgradeneeded = () => {
      if (blocked) {
        request.transaction?.abort();
        return;
      }
      request.result.createObjectStore(HEADS, { keyPath: 'name' });
      request.result.createObjectStore(VERSIONS, { keyPath: ['name', 'revision'] });
    };
    request.onblocked = () => {
      blocked = true;
      reject(new Error('配方库正在其他页面打开，请关闭旧页面后再试。'));
    };
    request.onerror = () => reject(new Error('无法打开配方库。原有数据已保留。', { cause: request.error }));
    request.onsuccess = () => {
      const database = request.result;
      if (blocked) database.close();
      else {
        database.onversionchange = () => database.close();
        resolve(database);
      }
    };
  });
}

function result<T>(request: IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function transact<T>(factory: IDBFactory | undefined, stores: string[], mode: IDBTransactionMode,
  operation: (transaction: IDBTransaction) => Promise<T>) {
  if (!factory) throw new Error('浏览器未提供配方库所需的本地存储。');
  const database = await openDatabase(factory);
  try {
    const transaction = mode === 'readwrite'
      ? database.transaction(stores, mode, { durability: 'strict' })
      : database.transaction(stores, mode);
    const completed = new Promise<void>((resolve, reject) => {
      transaction.oncomplete = () => resolve();
      transaction.onabort = () => reject(transaction.error ?? new Error('配方事务已取消。'));
    });
    void completed.catch(() => {});
    try {
      const value = await operation(transaction);
      await completed;
      return value;
    } catch (error) {
      try { transaction.abort(); } catch { /* It may have already aborted. */ }
      await completed.catch(() => {});
      throw error;
    }
  } finally {
    database.close();
  }
}

function rejected<Reason extends string>(reason: Reason, message: string) {
  return { ok: false as const, reason, message };
}

async function fetchVersion(transaction: IDBTransaction, { name, revision }: HouseRecipeRef) {
  return parseStoredRecipe(await result(transaction.objectStore(VERSIONS).get([name, revision])));
}

async function write(transaction: IDBTransaction, recipe: HouseRecipe) {
  await Promise.all([
    result(transaction.objectStore(VERSIONS).add(recipe)),
    result(transaction.objectStore(HEADS).put(recipe)),
  ]);
  return { ok: true as const, recipe };
}

export function createRecipeLibrary(factory: IDBFactory | undefined = globalThis.indexedDB): RecipeRegistry {
  return {
    async list() {
      return transact(factory, [HEADS], 'readonly', async transaction => {
        const values = await result(transaction.objectStore(HEADS).getAll());
        return values.map(value => parseStoredRecipe(value)!);
      });
    },

    async read(source) {
      const ref = parseRecipeRef(source);
      return ref ? transact(factory, [VERSIONS], 'readonly', transaction => fetchVersion(transaction, ref)) : null;
    },

    async save(requestedName, input, expectedRevision) {
      const name = normalizeRecipeName(requestedName);
      if (!name) return rejected('INVALID_NAME', '请输入 1 至 40 个字符的配方名称。');
      const appearance = parseHouseAppearance(input);
      if (!appearance) return rejected('INVALID_APPEARANCE', '小屋配方需要有效的层数与门色。');
      if (!(expectedRevision === 0 || isRecipeRevision(expectedRevision)) || expectedRevision === Number.MAX_SAFE_INTEGER) {
        return rejected('INVALID_REVISION', '配方版本无效，或已经达到上限。');
      }

      return transact(factory, [HEADS, VERSIONS], 'readwrite', async transaction => {
        const current = parseStoredRecipe(await result(transaction.objectStore(HEADS).get(name)));
        if ((current?.revision ?? 0) !== expectedRevision) {
          return rejected('CONFLICT', '配方名称已使用或版本有变化，请刷新配方列表。');
        }
        return write(transaction, makeRecipe(name, expectedRevision + 1, appearance, current?.parent));
      });
    },

    async copy(source, requestedName) {
      const name = normalizeRecipeName(requestedName);
      if (!name) return rejected('INVALID_NAME', '请输入 1 至 40 个字符的配方名称。');
      const ref = parseRecipeRef(source);
      if (!ref) return rejected('INVALID_REVISION', '请选择有效的来源配方版本。');

      return transact(factory, [HEADS, VERSIONS], 'readwrite', async transaction => {
        const original = await fetchVersion(transaction, ref);
        if (!original) return rejected('NOT_FOUND', '找不到选中的来源配方版本。');
        if (await result(transaction.objectStore(HEADS).count(name))) {
          return rejected('CONFLICT', '配方名称已使用，请为副本选择一个新名称。');
        }
        return write(transaction, makeRecipe(name, 1, original.appearance, ref));
      });
    },
  };
}
