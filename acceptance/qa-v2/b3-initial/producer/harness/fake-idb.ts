/**
 * 内存级 IndexedDB 与 Web Locks 最小隔离夹具。
 * 用于在不触碰真实浏览器存储、用户数据和 29354 端口的前提下，
 * 直接针对 H/src/store/internal/world-store.ts 的 openWorld / saveCheckpoint 执行 TX-03 校验。
 */

interface FakeRequest<T = unknown> {
  result?: T;
  error?: unknown;
  onsuccess?: () => void;
  onerror?: () => void;
  onupgradeneeded?: () => void;
}

function makeReq<T>(fn: () => T): FakeRequest<T> {
  const req: FakeRequest<T> = {};
  queueMicrotask(() => {
    try {
      req.result = fn();
      req.onsuccess?.();
    } catch (err) {
      req.error = err;
      req.onerror?.();
    }
  });
  return req;
}

function encodeKey(key: unknown): string {
  return JSON.stringify(key);
}

function decodeKey(raw: string): unknown {
  return JSON.parse(raw);
}

export function installInMemoryWorldStorage(): () => void {
  const stores = new Map<string, Map<string, unknown>>([
    ['worlds', new Map()],
    ['heads', new Map()],
    ['requests', new Map()],
    ['log', new Map()],
    ['checkpoints', new Map()],
    ['episodes', new Map()],
  ]);
  const heldLocks = new Set<string>();

  const db = {
    objectStoreNames: {
      contains: (name: string) => stores.has(name),
    },
    createObjectStore(name: string) {
      if (!stores.has(name)) stores.set(name, new Map());
    },
    transaction(names: string[], _mode: string) {
      const staged = new Map<string, Map<string, unknown>>();
      for (const n of names) staged.set(n, new Map(stores.get(n) ?? []));
      let active = true;
      let aborted = false;

      const tx: {
        error?: unknown;
        oncomplete?: () => void;
        onabort?: () => void;
        onerror?: () => void;
        objectStore: (name: string) => unknown;
        abort: () => void;
      } = {
        objectStore(name: string) {
          const map = staged.get(name);
          if (!map) throw new Error(`Store not in tx: ${name}`);
          return {
            get(key: unknown) {
              return makeReq(() => {
                const v = map.get(encodeKey(key));
                return v === undefined ? undefined : structuredClone(v);
              });
            },
            getKey(key: unknown) {
              return makeReq(() => (map.has(encodeKey(key)) ? structuredClone(key) : undefined));
            },
            getAllKeys(range?: { lower?: unknown; upper?: unknown }) {
              return makeReq(() => {
                const out: unknown[] = [];
                const slot = Array.isArray(range?.lower) ? range!.lower[0] : undefined;
                for (const k of map.keys()) {
                  const parsed = decodeKey(k);
                  if (slot !== undefined) {
                    if (Array.isArray(parsed) && parsed[0] === slot) out.push(parsed);
                  } else {
                    out.push(parsed);
                  }
                }
                return out;
              });
            },
            put(value: unknown, key: unknown) {
              return makeReq(() => {
                map.set(encodeKey(key), structuredClone(value));
                return key;
              });
            },
            add(value: unknown, key: unknown) {
              return makeReq(() => {
                const ek = encodeKey(key);
                if (map.has(ek)) throw new DOMException('Key already exists', 'ConstraintError');
                map.set(ek, structuredClone(value));
                return key;
              });
            },
          };
        },
        abort() {
          if (!active) return;
          active = false;
          aborted = true;
          queueMicrotask(() => tx.onabort?.());
        },
      };

      setImmediate(() => {
        if (!active || aborted) return;
        active = false;
        for (const [n, m] of staged) stores.set(n, m);
        tx.oncomplete?.();
      });
      return tx;
    },
    close() {},
  };

  const oldIDB = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');
  const oldRange = Object.getOwnPropertyDescriptor(globalThis, 'IDBKeyRange');
  const oldNav = Object.getOwnPropertyDescriptor(globalThis, 'navigator');

  Object.defineProperty(globalThis, 'indexedDB', {
    configurable: true,
    value: {
      open(_name: string, _version?: number) {
        const req: FakeRequest<typeof db> = {};
        queueMicrotask(() => {
          req.result = db;
          req.onsuccess?.();
        });
        return req;
      },
    },
  });

  Object.defineProperty(globalThis, 'IDBKeyRange', {
    configurable: true,
    value: {
      bound(lower: unknown, upper: unknown) {
        return { lower, upper };
      },
    },
  });

  const locks = {
    async request(name: string, options: { ifAvailable?: boolean }, cb: (lock: unknown) => Promise<unknown>) {
      if (heldLocks.has(name)) {
        if (options?.ifAvailable) return cb(null);
      }
      heldLocks.add(name);
      try {
        return await cb({ name, mode: 'exclusive' });
      } finally {
        heldLocks.delete(name);
      }
    },
  };

  const existingNav = globalThis.navigator ?? {};
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: new Proxy(existingNav, {
      get(target, prop, receiver) {
        if (prop === 'locks') return locks;
        return Reflect.get(target, prop, receiver);
      },
    }),
  });

  return () => {
    if (oldIDB) Object.defineProperty(globalThis, 'indexedDB', oldIDB);
    else Reflect.deleteProperty(globalThis, 'indexedDB');
    if (oldRange) Object.defineProperty(globalThis, 'IDBKeyRange', oldRange);
    else Reflect.deleteProperty(globalThis, 'IDBKeyRange');
    if (oldNav) Object.defineProperty(globalThis, 'navigator', oldNav);
    else Reflect.deleteProperty(globalThis, 'navigator');
  };
}
