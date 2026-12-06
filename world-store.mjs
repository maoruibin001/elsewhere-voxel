import { initialWorldState, validateWorldState } from './world-state.mjs';

const DATABASE = 'elsewhere-voxel-world';
const WORLDS = 'worlds';
const REQUESTS = 'requests';
const HEADS = 'heads';
const LOG = 'log';

function failure(reason, message) {
  return { ok: false, reason, message };
}

function storageError(reason, message, cause) {
  const error = new Error(message, { cause });
  error.code = reason;
  return error;
}

function requestResult(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function openDatabase(indexedDB) {
  return new Promise((resolve, reject) => {
    // The legacy launcher may reopen a database upgraded by the TypeScript runtime.
    const request = indexedDB.open(DATABASE);
    let blocked = false;
    request.onupgradeneeded = () => {
      const db = request.result;
      if (blocked) {
        request.transaction.abort();
        return;
      }
      db.createObjectStore(WORLDS);
      db.createObjectStore(REQUESTS);
    };
    request.onsuccess = () => {
      const db = request.result;
      if (blocked) db.close();
      else if (db.version > 2 || (db.version === 2 && (!db.objectStoreNames.contains(HEADS) || !db.objectStoreNames.contains(LOG)))) {
        db.close();
        reject(storageError('UNSUPPORTED_SAVE_SCHEMA', '此版本无法打开该格式的存档。原档已保留。'));
      } else resolve(db);
    };
    request.onerror = () => {
      const reason = request.error?.name === 'VersionError' ? 'UNSUPPORTED_SAVE_SCHEMA' : 'STORAGE_UNAVAILABLE';
      reject(storageError(reason, '无法打开世界存档。原档已保留。', request.error));
    };
    request.onblocked = () => {
      blocked = true;
      reject(storageError('STORAGE_IN_USE', '存档正在被其他游戏页面使用。'));
    };
  });
}

async function transact(db, stores, mode, perform) {
  const transaction = mode === 'readwrite'
    ? db.transaction(stores, mode, { durability: 'strict' })
    : db.transaction(stores, mode);
  const finished = new Promise((resolve, reject) => {
    transaction.oncomplete = resolve;
    transaction.onabort = () => reject(transaction.error ?? new Error('IndexedDB transaction aborted'));
  });
  finished.catch(() => {});
  try {
    const result = await perform(transaction);
    await finished;
    return result;
  } catch (error) {
    try {
      transaction.abort();
    } catch {
      // The transaction might already have aborted due to a failed request.
    }
    await finished.catch(() => {});
    throw error;
  }
}

function checkWorld(record) {
  if (!record || !Number.isSafeInteger(record.writerEpoch) || record.writerEpoch < 1) {
    throw storageError('CORRUPT_SAVE', '世界存档缺少有效的写入版本。原档已保留。');
  }
  const validity = validateWorldState(record.state);
  if (!validity.ok) throw storageError(validity.reason, validity.message);
  return record;
}

function readRequest(entry, requestId, version) {
  if (entry === undefined) return null;
  if (!entry || entry.requestId !== requestId || typeof entry.fingerprint !== 'string' || !entry.fingerprint
    || !Number.isSafeInteger(entry.revision) || entry.revision < 1 || entry.revision > version
    || entry.receipt?.revision !== entry.revision) {
    throw storageError('CORRUPT_REQUEST', '操作回执损坏。请保留存档，避免重复执行。');
  }
  return entry;
}

function v2Head(slot, prior, head) {
  if (head === undefined) {
    return { slot, schemaVersion: 2, checkpointId: null, logTail: 0, seed: 0 };
  }
  if (!head || head.slot !== slot || head.schemaVersion !== 2 || head.writerEpoch !== prior.writerEpoch
    || head.worldRevision !== prior.state.revision || !Number.isSafeInteger(head.logTail)
    || head.logTail < 0 || head.logTail > head.worldRevision || !Number.isSafeInteger(head.seed) || head.seed < 0
    || (head.checkpointId !== null && typeof head.checkpointId !== 'string')) {
    throw storageError('CORRUPT_SAVE', '存档头与世界版本不一致。原档已保留。');
  }
  return head;
}

async function claimWorld(db, slot, initialState) {
  return transact(db, db.version === 2 ? [WORLDS, HEADS] : [WORLDS], 'readwrite', async transaction => {
    const worldStore = transaction.objectStore(WORLDS);
    const existing = await requestResult(worldStore.get(slot));
    const exists = existing !== undefined || await requestResult(worldStore.getKey(slot)) !== undefined;
    const old = exists ? checkWorld(existing) : { writerEpoch: 0, state: initialState };
    if (old.writerEpoch === Number.MAX_SAFE_INTEGER) {
      throw storageError('REVISION_EXHAUSTED', '该存档无法再获得新的写入会话。');
    }
    const record = { ...old, writerEpoch: old.writerEpoch + 1 };
    if (db.version === 2) {
      const heads = transaction.objectStore(HEADS);
      const head = v2Head(slot, old, await requestResult(heads.get(slot)));
      await requestResult(heads.put({ ...head, writerEpoch: record.writerEpoch, worldRevision: record.state.revision }, slot));
    }
    await requestResult(worldStore.put(record, slot));
    return record;
  });
}

function createWorldStore(db, slot, initial, releaseLock) {
  let current = initial;
  let closed = false;
  let pending = Promise.resolve();

  function enqueue(operation) {
    if (closed) return Promise.reject(storageError('STORE_CLOSED', '当前世界存档已关闭。'));
    const result = pending.then(operation);
    pending = result.catch(() => {});
    return result;
  }

  function close() {
    closed = true;
    return pending.then(releaseLock);
  }

  db.onversionchange = () => {
    void close();
  };

  return {
    get state() {
      return structuredClone(current.state);
    },

    lookup(requestId) {
      if (typeof requestId !== 'string' || !requestId) {
        return Promise.reject(storageError('INVALID_REQUEST', '缺少操作 ID。'));
      }
      return enqueue(() => transact(db, [REQUESTS], 'readonly', async transaction => {
        const entry = await requestResult(transaction.objectStore(REQUESTS).get([slot, requestId]));
        return readRequest(entry, requestId, current.state.revision);
      }));
    },

    commit({ requestId, fingerprint, expectedRevision, nextState, receipt }) {
      if (typeof requestId !== 'string' || !requestId || typeof fingerprint !== 'string' || !fingerprint) {
        return Promise.resolve(failure('INVALID_REQUEST', '缺少操作 ID 或摘要。'));
      }

      let proposedState;
      let proposedReceipt;
      try {
        proposedState = structuredClone(nextState);
        proposedReceipt = structuredClone(receipt);
      } catch {
        return Promise.resolve(failure('INVALID_STATE', '此次编辑不能保存到世界。'));
      }

      return enqueue(async () => {
        const tables = db.version === 2 ? [WORLDS, REQUESTS, HEADS, LOG] : [WORLDS, REQUESTS];
        const result = await transact(db, tables, 'readwrite', async transaction => {
          const worlds = transaction.objectStore(WORLDS);
          const requests = transaction.objectStore(REQUESTS);
          const record = checkWorld(await requestResult(worlds.get(slot)));
          if (record.writerEpoch !== initial.writerEpoch) {
            return failure('STALE_WRITER', '世界已由另一个会话接管。请重新打开。');
          }

          const key = [slot, requestId];
          const existing = readRequest(await requestResult(requests.get(key)), requestId, record.state.revision);
          if (existing) {
            if (existing.fingerprint !== fingerprint) {
              return failure('REQUEST_MISMATCH', '这个操作 ID 已对应另一条指令。');
            }
            return { ok: true, duplicate: true, state: record.state, receipt: existing.receipt };
          }
          if (expectedRevision !== record.state.revision) {
            return failure('CONFLICT', '世界已有新修改，请重新确认这条指令。');
          }

          const validity = validateWorldState(proposedState);
          if (!validity.ok || proposedState.revision !== record.state.revision + 1) {
            return failure('INVALID_STATE', '此次编辑未生成正确的世界版本。');
          }
          const acceptedReceipt = proposedReceipt ?? { revision: proposedState.revision };
          if (typeof acceptedReceipt !== 'object' || Array.isArray(acceptedReceipt)
            || acceptedReceipt.revision !== proposedState.revision) {
            return failure('INVALID_RECEIPT', '提交回执与世界版本不匹配。');
          }

          await requestResult(worlds.put({ ...record, state: proposedState }, slot));
          await requestResult(requests.put({
            requestId,
            fingerprint,
            revision: proposedState.revision,
            receipt: acceptedReceipt,
          }, key));
          if (db.version === 2) {
            const heads = transaction.objectStore(HEADS);
            const head = v2Head(slot, record, await requestResult(heads.get(slot)));
            const revision = proposedState.revision;
            await requestResult(transaction.objectStore(LOG).add({
              revision, requestId, admittedTick: null, receipt: acceptedReceipt,
            }, [slot, revision]));
            await requestResult(heads.put({ ...head, worldRevision: revision, logTail: revision }, slot));
          }
          return { ok: true, duplicate: false, state: proposedState, receipt: acceptedReceipt };
        });

        if (result.ok) current = { ...initial, state: result.state };
        return structuredClone(result);
      }).catch(error => {
        if (error.name === 'QuotaExceededError') {
          return failure('STORAGE_QUOTA', '存储空间不足，未保存此次编辑。');
        }
        if (typeof error.code === 'string') return failure(error.code, error.message);
        return failure('STORAGE_TRANSACTION_FAILED', '此次编辑未能保存，已保留上一版世界。');
      });
    },

    close,
  };
}

export async function openWorldStore({
  slot = 'prairie',
  initialState = initialWorldState(),
  indexedDB = globalThis.indexedDB,
  locks = globalThis.navigator?.locks,
  signal,
  onLockWaiting,
  lockWaitNoticeMs = 150,
  lockWaitTimeoutMs,
} = {}) {
  if (typeof slot !== 'string' || !slot) throw storageError('INVALID_SLOT', '缺少存档槽名。');
  if (!indexedDB || !locks?.request) {
    throw storageError('STORAGE_UNAVAILABLE', '当前浏览器缺少安全写入世界所需的存储能力。');
  }
  const validity = validateWorldState(initialState);
  if (!validity.ok) throw storageError(validity.reason, validity.message);
  const initial = structuredClone(initialState);
  const lockName = `${DATABASE}:${slot}`;
  const opened = Promise.withResolvers();
  const held = Promise.withResolvers();

  const waitController = (signal || lockWaitTimeoutMs !== undefined) ? new AbortController() : undefined;
  let timedOut = false;
  let waitTimeoutTimer;
  let waitNoticeTimer;
  let lockGranted = false;
  let waitNotified = false;
  const startedAt = Date.now();

  const notifyWaiting = () => {
    if (lockGranted || waitNotified) return;
    waitNotified = true;
    try {
      onLockWaiting?.({ slot, elapsedMs: Math.max(0, Date.now() - startedAt) });
    } catch {}
  };

  const onCallerAbort = () => {
    waitController?.abort(signal?.reason);
  };
  if (signal) {
    if (signal.aborted) {
      throw storageError('WORLD_LOCK_ABORTED', '已取消等待世界存档锁。', signal.reason);
    }
    signal.addEventListener('abort', onCallerAbort, { once: true });
  }
  if (waitController && lockWaitTimeoutMs !== undefined && Number.isFinite(lockWaitTimeoutMs) && lockWaitTimeoutMs >= 0) {
    waitTimeoutTimer = setTimeout(() => {
      if (!lockGranted) {
        timedOut = true;
        waitController.abort(storageError('WORLD_IN_USE', '已有其他游戏页面打开此世界。请在原页面游玩或关闭原页面后重试。'));
      }
    }, lockWaitTimeoutMs);
  }
  if (onLockWaiting) {
    if (typeof locks.query === 'function') {
      void locks.query().then(snapshot => {
        if (!lockGranted && snapshot.held?.some(entry => entry.name === lockName)) {
          notifyWaiting();
        }
      }).catch(() => {});
    }
    const delay = Math.max(0, Number.isFinite(lockWaitNoticeMs) ? lockWaitNoticeMs : 150);
    waitNoticeTimer = setTimeout(notifyWaiting, delay);
  }

  const clearWaitTimers = () => {
    if (waitNoticeTimer !== undefined) {
      clearTimeout(waitNoticeTimer);
      waitNoticeTimer = undefined;
    }
    if (waitTimeoutTimer !== undefined) {
      clearTimeout(waitTimeoutTimer);
      waitTimeoutTimer = undefined;
    }
    signal?.removeEventListener('abort', onCallerAbort);
  };

  const requestOptions = waitController
    ? { mode: 'exclusive', signal: waitController.signal }
    : { mode: 'exclusive' };

  const lifetime = locks.request(lockName, requestOptions, async lock => {
    lockGranted = true;
    clearWaitTimers();
    if (!lock) throw storageError('WORLD_IN_USE', '已有其他游戏页面打开此世界。请在原页面游玩。');
    const db = await openDatabase(indexedDB);
    try {
      const record = await claimWorld(db, slot, initial);
      opened.resolve(createWorldStore(db, slot, record, () => {
        held.resolve();
        return lifetime;
      }));
      await held.promise;
    } finally {
      db.close();
    }
  });
  lifetime.catch(error => {
    clearWaitTimers();
    if (!lockGranted) {
      if (timedOut) {
        opened.reject(storageError('WORLD_IN_USE', '已有其他游戏页面打开此世界。请在原页面游玩或关闭原页面后重试。', error));
        return;
      }
      if (signal?.aborted) {
        opened.reject(storageError('WORLD_LOCK_ABORTED', '已取消等待世界存档锁。', error));
        return;
      }
    }
    opened.reject(typeof error?.code === 'string' ? error
      : storageError('STORAGE_UNAVAILABLE', '无法安全写入世界存档。', error));
  });
  return opened.promise;
}
