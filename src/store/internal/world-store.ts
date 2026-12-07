import type {
  BrowserWorldState, BrowserWorldStore, CheckpointPlan, DynamicPropsArchive, OpenWorldOptions, StoredWorldHead, WorldStoreCommit,
} from '../../contracts/services/world.ts';
import type { FireWeatherArchive } from '../../contracts/services/fire-weather.ts';
import type { WaterWorldArchive } from '../../contracts/services/water-world.ts';
import {
  carryForwardDynamicPropsArchive,
  isStoredEnvironmentSnapshot, isStoredFireWeatherSnapshot, isStoredStructureSnapshot, isStoredSurfaceSnapshot, isStoredWaterSnapshot,
  normalizeStoredDynamicPropsArchive, normalizeStoredFireWeatherArchive, normalizeStoredWaterArchive, sameStoredLevelBase,
  validStoredEnvironmentTransition, validStoredFireWeatherTransition, validStoredStructureTransition,
  validStoredSurfaceTransition, validStoredWaterTransition,
} from '../../kernel/index.ts';
import {
  CHECKPOINTS, DATABASE, HEADS, LOG, openDatabase, requestResult, REQUESTS, storageError, transact, WORLDS,
} from './database.ts';
import {
  type CheckpointRecord, type LogRecord, type WorldRecord, checkHead, checkWorld, fail, isRecord, mapStorageFailure,
  readCheckpoint, readLatestBatch, readLatestRestore, readOwnedWorld, readRequest, readSettledDynamicProps, readSettledFireWeather, readSettledWater, unsigned, validateState,
} from './records.ts';

type PlayerPosition = Parameters<BrowserWorldStore['planUndoCheckpointRestore']>[0];
const ownedStores = [WORLDS, HEADS];

function checkpointName(name: unknown): string {
  if (typeof name !== 'string' || !name.trim() || name.trim().length > 40) {
    throw storageError('INVALID_CHECKPOINT_NAME', '请输入 1 到 40 个字符的检查点名称。');
  }
  return name.trim();
}

function restorePlan(
  state: BrowserWorldState, target: Pick<WorldRecord, 'state' | 'settledWater' | 'settledFireWeather' | 'settledDynamicProps'>,
  type: string, player: PlayerPosition, name?: string,
): CheckpointPlan {
  const { state: snapshot, settledWater, settledFireWeather, settledDynamicProps } = target;
  if (!sameStoredLevelBase(state, snapshot)) {
    return fail('CORRUPT_CHECKPOINT', '检查点的关卡底图与当前存档不同。原档已保留。');
  }
  if (state.revision === Number.MAX_SAFE_INTEGER) {
    return fail('REVISION_EXHAUSTED', '该世界无法再生成新的编辑版本。');
  }
  if (player) {
    if (!Number.isFinite(player.x) || !Number.isFinite(player.z)) {
      return fail('UNSAFE_PLAYER_POSITION', '无法确认玩家位置，请移动到安全空地后再恢复。');
    }
    const before = new Map(state.houses.map(house => [house.id, house]));
    const after = new Map(snapshot.houses.map(house => [house.id, house]));
    const containsPlayer = ({ x, z }: { x: number; z: number }) =>
      Math.abs(player.x - x) < 2.85 && Math.abs(player.z - z) < 3.1;
    for (const house of state.houses) {
      const target = after.get(house.id);
      if ((!target || target.floors !== house.floors || target.x !== house.x || target.z !== house.z) &&
          (containsPlayer(house) || (target && containsPlayer(target)))) {
        return fail('UNSAFE_PLAYER_POSITION', '请先离开受影响的房屋，再恢复检查点。');
      }
    }
    if (snapshot.houses.some(house => !before.has(house.id) && containsPlayer(house))) {
      return fail('UNSAFE_PLAYER_POSITION', '请先离开建造范围，再恢复检查点。');
    }
  }
  const revision = state.revision + 1;
  return {
    ok: true,
    nextState: { ...snapshot, revision },
    receipt: { type, houseId: snapshot.lastHouseId, revision, ...(name ? { checkpointName: name } : {}) },
    ...(settledWater ? { restoredWater: { ...settledWater, worldRevision: revision } } : {}),
    ...(settledFireWeather ? { restoredFireWeather: { ...settledFireWeather, worldRevision: revision } } : {}),
    ...(settledDynamicProps ? { restoredDynamicProps: { ...settledDynamicProps, worldRevision: revision } } : {}),
  };
}

function currentWater(world: WorldRecord, input?: WaterWorldArchive): WaterWorldArchive | undefined {
  const previous = world.settledWater?.worldRevision === world.state.revision
    ? readSettledWater(world.settledWater, world.state) : undefined;
  if (!input) return previous;
  const archive = normalizeStoredWaterArchive(input, world.state);
  if (!archive) throw storageError('WATER_SNAPSHOT_MISMATCH', '水场快照与当前已保存的世界不匹配。');
  if (previous && (archive.localTick < previous.localTick ||
      (archive.localTick === previous.localTick && JSON.stringify(archive) !== JSON.stringify(previous)))) {
    throw storageError('STALE_WATER_SNAPSHOT', '已保存了更新的水场状态。');
  }
  return archive;
}

function requireCurrentWater(world: WorldRecord, input?: WaterWorldArchive): WaterWorldArchive | undefined {
  const archive = currentWater(world, input);
  if (!archive && (world.state.waterState || world.settledWater)) {
    throw storageError('WATER_SNAPSHOT_REQUIRED', '请先等水场应用当前世界变更。');
  }
  return archive;
}

function currentFireWeather(world: WorldRecord, input: FireWeatherArchive): FireWeatherArchive {
  const archive = normalizeStoredFireWeatherArchive(input, world.state);
  if (!archive) throw storageError('FIRE_WEATHER_SNAPSHOT_MISMATCH', '火场快照与当前已保存的世界不匹配。');
  const previous = world.settledFireWeather;
  if (previous?.worldRevision === world.state.revision && (archive.localTick < previous.localTick ||
      (archive.localTick === previous.localTick && JSON.stringify(archive) !== JSON.stringify(previous)))) {
    throw storageError('STALE_FIRE_WEATHER_SNAPSHOT', '已保存了更新的火场状态。');
  }
  return archive;
}

function requireCurrentFireWeather(world: WorldRecord, input?: FireWeatherArchive): FireWeatherArchive | undefined {
  if (input !== undefined) return currentFireWeather(world, input);
  if (world.state.fireWeatherState) {
    throw storageError('FIRE_WEATHER_SNAPSHOT_REQUIRED', '请先等火场应用当前世界变更，再保存运行状态。');
  }
  return undefined;
}

function currentDynamicProps(world: WorldRecord, input?: DynamicPropsArchive): DynamicPropsArchive | undefined {
  const previous = world.settledDynamicProps?.worldRevision === world.state.revision
    ? readSettledDynamicProps(world.settledDynamicProps, world.state) : undefined;
  if (!input) return previous;
  const archive = normalizeStoredDynamicPropsArchive(input, world.state);
  if (!archive) throw storageError('DYNAMIC_PROPS_SNAPSHOT_MISMATCH', '动态物体快照与当前已保存的世界不匹配。');
  return archive;
}

async function claimWorld(
  db: IDBDatabase, slot: string, state: BrowserWorldState, seed: number, validate: OpenWorldOptions['validateState'],
) {
  return transact(db, ownedStores, 'readwrite', async transaction => {
    const worlds = transaction.objectStore(WORLDS);
    const heads = transaction.objectStore(HEADS);
    const stored: unknown = await requestResult(worlds.get(slot));
    const exists = stored !== undefined || await requestResult(worlds.getKey(slot)) !== undefined;
    const rawHead: unknown = await requestResult(heads.get(slot));
    const prior = exists ? checkWorld(stored, validate, slot) : { writerEpoch: 0, state };
    const oldHead = rawHead === undefined ? null : checkHead(rawHead, slot);
    if (oldHead && (oldHead.writerEpoch !== prior.writerEpoch || oldHead.worldRevision !== prior.state.revision)) {
      throw storageError('CORRUPT_SAVE', '存档头与世界版本不一致。原档已保留。');
    }
    if (state.levelBase !== undefined && !sameStoredLevelBase(state, prior.state)) {
      throw storageError('LEVEL_BASE_MISMATCH', '目标存档的关卡底图与请求的关卡不同。原档已保留。');
    }
    if (!exists && state.levelBase !== undefined &&
        (state.revision !== 0 || state.houses.length || state.undo.length || state.structureState)) {
      throw storageError('INVALID_STATE', '新关卡存档需要空的版本 0 世界。');
    }
    if (prior.writerEpoch === Number.MAX_SAFE_INTEGER) {
      throw storageError('REVISION_EXHAUSTED', '该存档无法再获得新的写入会话。');
    }

    const writerEpoch = prior.writerEpoch + 1;
    const world = { ...prior, writerEpoch };
    const head: StoredWorldHead = {
      slot, schemaVersion: 2, writerEpoch, worldRevision: world.state.revision,
      checkpointId: oldHead?.checkpointId ?? null, logTail: oldHead?.logTail ?? 0, seed: oldHead?.seed ?? seed,
    };
    await requestResult(worlds.put(world, slot));
    await requestResult(heads.put(head, slot));
    return world;
  });
}

function createWorldStore(
  db: IDBDatabase, slot: string, initial: WorldRecord, validate: OpenWorldOptions['validateState'],
  release: () => Promise<void>,
): BrowserWorldStore {
  const epoch = initial.writerEpoch;
  let current = initial.state;
  let closed = false;
  let pending: Promise<unknown> = Promise.resolve();

  function enqueue<T>(operation: () => Promise<T>): Promise<T> {
    if (closed) return Promise.reject(storageError('STORE_CLOSED', '当前世界存档已关闭。'));
    const result = pending.then(operation);
    pending = result.catch(() => {});
    return result;
  }

  function close(): Promise<void> {
    closed = true;
    return pending.then(release);
  }

  db.onversionchange = () => { void close().catch(() => {}); };

  async function write(request: WorldStoreCommit) {
    const { requestId, fingerprint, expectedRevision, nextState, admittedTick, receipt, waterBeforeRestore, fireWeatherBeforeRestore, dynamicPropsBeforeRestore } = request;
    return transact(db, [...ownedStores, REQUESTS, LOG, CHECKPOINTS], 'readwrite', async transaction => {
      const { world, head } = await readOwnedWorld(transaction, slot, epoch, validate);
      const requests = transaction.objectStore(REQUESTS);
      const key = [slot, requestId];
      const existing = readRequest(await requestResult(requests.get(key)), requestId, world.state.revision);
      if (existing) {
        if (existing.fingerprint !== fingerprint) return fail('REQUEST_MISMATCH', '这个操作 ID 已对应另一条指令。');
        return { ok: true as const, duplicate: true, state: world.state, receipt: existing.receipt };
      }
      if (expectedRevision !== world.state.revision) return fail('CONFLICT', '世界已有新修改，请重新确认这条指令。');
      if (!validate(nextState).ok || !isStoredStructureSnapshot(nextState) || !isStoredEnvironmentSnapshot(nextState) ||
          !isStoredWaterSnapshot(nextState) || !isStoredSurfaceSnapshot(nextState, slot) || !isStoredFireWeatherSnapshot(nextState) ||
          nextState.revision !== world.state.revision + 1 ||
          !sameStoredLevelBase(world.state, nextState)) {
        return fail('INVALID_STATE', '此次编辑未生成正确的世界版本。');
      }

      const accepted = receipt ?? { revision: nextState.revision };
      if (!isRecord(accepted) || accepted.revision !== nextState.revision) {
        return fail('INVALID_RECEIPT', '提交回执与世界版本不匹配。');
      }
      const allowsRestoreSnapshots = accepted.type === 'restore-checkpoint' || accepted.type === 'world-batch';
      if (waterBeforeRestore !== undefined && !allowsRestoreSnapshots) {
        return fail('INVALID_WATER_SNAPSHOT', '恢复前的水场快照只随恢复检查点或复合编辑提交。');
      }
      if (fireWeatherBeforeRestore !== undefined && !allowsRestoreSnapshots) {
        return fail('INVALID_FIRE_WEATHER_SNAPSHOT', '恢复前的火场快照只随恢复检查点或复合编辑提交。');
      }
      if (dynamicPropsBeforeRestore !== undefined && !allowsRestoreSnapshots) {
        return fail('INVALID_DYNAMIC_PROPS_SNAPSHOT', '恢复前的动态物体快照只随恢复检查点或复合编辑提交。');
      }

      let checkpointId = head.checkpointId;
      let restoreBefore: LogRecord['restoreBefore'];
      let targetState: BrowserWorldState | undefined;
      let targetWater: WaterWorldArchive | undefined;
      let targetFireWeather: FireWeatherArchive | undefined;
      let targetDynamicProps: DynamicPropsArchive | undefined;
      let isWorldBatch = false;
      if (accepted.type === 'restore-checkpoint') {
        const name = checkpointName(accepted.checkpointName);
        const target = await readCheckpoint(transaction, slot, name, validate);
        targetState = target.state;
        targetWater = target.settledWater;
        targetFireWeather = target.settledFireWeather;
        targetDynamicProps = target.settledDynamicProps;
        const settledWater = requireCurrentWater(world, waterBeforeRestore);
        const settledFireWeather = requireCurrentFireWeather(world, fireWeatherBeforeRestore);
        const settledDynamicProps = currentDynamicProps(world, dynamicPropsBeforeRestore);
        restoreBefore = { state: world.state, checkpointId,
          ...(settledWater ? { settledWater } : {}), ...(settledFireWeather ? { settledFireWeather } : {}),
          ...(settledDynamicProps ? { settledDynamicProps } : {}) };
        checkpointId = name;
      } else if (accepted.type === 'world-batch') {
        isWorldBatch = true;
        const settledWater = currentWater(world, waterBeforeRestore);
        const settledFireWeather = fireWeatherBeforeRestore !== undefined
          ? currentFireWeather(world, fireWeatherBeforeRestore)
          : (world.settledFireWeather?.worldRevision === world.state.revision
              ? readSettledFireWeather(world.settledFireWeather, world.state) : undefined);
        const settledDynamicProps = currentDynamicProps(world, dynamicPropsBeforeRestore);
        restoreBefore = { state: world.state, checkpointId,
          ...(settledWater ? { settledWater } : {}), ...(settledFireWeather ? { settledFireWeather } : {}),
          ...(settledDynamicProps ? { settledDynamicProps } : {}) };
      } else if (accepted.type === 'clear-world') {
        targetState = {
          schemaVersion: 1,
          revision: world.state.revision,
          houses: [],
          lastHouseId: null,
          undo: [],
          ...(world.state.levelBase ? { levelBase: world.state.levelBase } : {}),
        };
        checkpointId = null;
      } else if (accepted.type === 'undo-checkpoint-restore') {
        const previous = await readLatestRestore(transaction, slot, world.state.revision, validate);
        if (!previous) return fail('NO_CHECKPOINT_RESTORE', '最近一次操作不是恢复检查点。');
        targetState = previous.state;
        targetWater = previous.settledWater;
        targetFireWeather = previous.settledFireWeather;
        targetDynamicProps = previous.settledDynamicProps;
        checkpointId = previous.checkpointId;
      } else if (accepted.type === 'undo-world-batch') {
        const previous = await readLatestBatch(transaction, slot, world.state.revision, validate);
        if (!previous) return fail('NO_WORLD_BATCH', '最近一次操作不是复合世界编辑。');
        targetState = previous.state;
        targetWater = previous.settledWater;
        targetFireWeather = previous.settledFireWeather;
        targetDynamicProps = previous.settledDynamicProps;
        checkpointId = previous.checkpointId;
      } else if ((accepted.type === 'undo' || accepted.type === 'undo-structure' || accepted.type === 'undo-structure-edit' ||
          accepted.type === 'undo-environment' || accepted.type === 'undo-water' || accepted.type === 'undo-surface' ||
          accepted.type === 'undo-fire-weather')) {
        if (await readLatestRestore(transaction, slot, world.state.revision, validate)) {
          return fail('UNDO_CHECKPOINT_RESTORE_FIRST', '请先撤销最近的检查点恢复。');
        }
        if (await readLatestBatch(transaction, slot, world.state.revision, validate)) {
          return fail('UNDO_WORLD_BATCH_FIRST', '请先撤销最近的复合世界编辑。');
        }
      }
      if (targetState && (JSON.stringify(nextState) !== JSON.stringify({ ...targetState, revision: nextState.revision }) ||
          accepted.houseId !== targetState.lastHouseId || accepted.structureId !== undefined)) {
        return fail('INVALID_STATE', '提交的世界与检查点不一致。');
      }
      if (!targetState && !isWorldBatch && (!validStoredStructureTransition(world.state, nextState, accepted) ||
          !validStoredEnvironmentTransition(world.state, nextState, accepted) || !validStoredWaterTransition(world.state, nextState, accepted) ||
          !validStoredSurfaceTransition(world.state, nextState, accepted) || !validStoredFireWeatherTransition(world.state, nextState, accepted))) {
        return fail('INVALID_STATE', '提交的世界变更与当前撤销顺序不一致。');
      }

      const { settledWater: previousWater, settledFireWeather: previousFireWeather, settledDynamicProps: previousDynamicProps, ...worldRecord } = world;
      const nextWater = targetState ? targetWater && { ...targetWater, worldRevision: nextState.revision } : previousWater;
      const nextFireWeather = targetState ? targetFireWeather && { ...targetFireWeather, worldRevision: nextState.revision } : previousFireWeather;
      const nextDynamicProps = targetState
        ? targetDynamicProps && { ...targetDynamicProps, worldRevision: nextState.revision }
        : carryForwardDynamicPropsArchive(previousDynamicProps, nextState);
      const savedWorld: WorldRecord = { ...worldRecord, state: nextState,
        ...(nextWater ? { settledWater: nextWater } : {}), ...(nextFireWeather ? { settledFireWeather: nextFireWeather } : {}),
        ...(nextDynamicProps ? { settledDynamicProps: nextDynamicProps } : {}) };
      await requestResult(transaction.objectStore(WORLDS).put(savedWorld, slot));
      await requestResult(requests.add({ requestId, fingerprint, revision: nextState.revision, receipt: accepted }, key));
      const log: LogRecord = { revision: nextState.revision, requestId, admittedTick: admittedTick ?? null,
        receipt: accepted, ...(restoreBefore ? { restoreBefore } : {}) };
      await requestResult(transaction.objectStore(LOG).add(log, [slot, nextState.revision]));
      const updatedHead: StoredWorldHead = { ...head, checkpointId,
        worldRevision: nextState.revision, logTail: nextState.revision };
      await requestResult(transaction.objectStore(HEADS).put(updatedHead, slot));
      return { ok: true as const, duplicate: false, state: nextState, receipt: accepted };
    });
  }

  return {
    get state() { return structuredClone(current); },

    readAuthoritativeReplayBase() {
      return enqueue(() => transact(db, [...ownedStores, CHECKPOINTS], 'readonly', async transaction => {
        const { world, head } = await readOwnedWorld(transaction, slot, epoch, validate);
        const keys = await requestResult(transaction.objectStore(CHECKPOINTS).getAllKeys(
          IDBKeyRange.bound([slot], [slot, []], true, true),
        ));
        const checkpoints: CheckpointRecord[] = [];
        for (const key of keys) {
          if (!Array.isArray(key) || key.length !== 2 || key[0] !== slot || typeof key[1] !== 'string') {
            throw storageError('CORRUPT_CHECKPOINT', '检查点索引已损坏。原档已保留。');
          }
          const checkpoint = await readCheckpoint(transaction, slot, key[1], validate);
          if (checkpoint.state.revision > head.worldRevision || !sameStoredLevelBase(world.state, checkpoint.state)) {
            throw storageError('CORRUPT_CHECKPOINT', '检查点版本或关卡底图与存档头不一致。原档已保留。');
          }
          checkpoints.push({ name: checkpoint.name, state: checkpoint.state });
        }
        if (head.checkpointId !== null && !checkpoints.some(checkpoint => checkpoint.name === head.checkpointId)) {
          throw storageError('CORRUPT_CHECKPOINT', '找不到存档头引用的检查点。原档已保留。');
        }
        return { state: world.state, head, checkpoints };
      }));
    },

    lookup(requestId) {
      if (typeof requestId !== 'string' || !requestId) {
        return Promise.reject(storageError('INVALID_REQUEST', '缺少操作 ID。'));
      }
      return enqueue(() => transact(db, [...ownedStores, REQUESTS], 'readonly', async transaction => {
        const { head } = await readOwnedWorld(transaction, slot, epoch, validate);
        const entry = await requestResult(transaction.objectStore(REQUESTS).get([slot, requestId]));
        return readRequest(entry, requestId, head.worldRevision);
      }));
    },

    commit(input) {
      if (typeof input.requestId !== 'string' || !input.requestId ||
          typeof input.fingerprint !== 'string' || !input.fingerprint ||
          (input.admittedTick !== undefined && !unsigned(input.admittedTick))) {
        return Promise.resolve(fail('INVALID_REQUEST', '缺少操作 ID、摘要或有效的接纳时钟。'));
      }
      let request: WorldStoreCommit;
      try { request = structuredClone(input); }
      catch { return Promise.resolve(fail('INVALID_STATE', '此次编辑不能保存到世界。')); }
      return enqueue(async () => {
        const result = await write(request);
        if (result.ok) current = result.state;
        return structuredClone(result);
      }).catch(mapStorageFailure);
    },

    listCheckpoints() {
      return enqueue(() => transact(db, [...ownedStores, CHECKPOINTS], 'readonly', async transaction => {
        await readOwnedWorld(transaction, slot, epoch, validate);
        const keys = await requestResult(transaction.objectStore(CHECKPOINTS).getAllKeys(
          IDBKeyRange.bound([slot], [slot, []], true, true),
        ));
        const checkpoints = [];
        for (const key of keys) {
          if (!Array.isArray(key) || typeof key[1] !== 'string') {
            throw storageError('CORRUPT_CHECKPOINT', '检查点列表已损坏。原档已保留。');
          }
          const checkpoint = await readCheckpoint(transaction, slot, key[1], validate);
          checkpoints.push({ name: checkpoint.name, revision: checkpoint.state.revision });
        }
        return checkpoints;
      }));
    },

    saveCheckpoint(name, water, fireWeather, dynamicProps) {
      const detached = water === undefined ? undefined : normalizeStoredWaterArchive(water);
      if (detached === null) return Promise.resolve(fail('INVALID_WATER_SNAPSHOT', '水场快照无效。'));
      const detachedFireWeather = fireWeather === undefined ? undefined : normalizeStoredFireWeatherArchive(fireWeather);
      if (detachedFireWeather === null) return Promise.resolve(fail('INVALID_FIRE_WEATHER_SNAPSHOT', '火场快照无效。'));
      const detachedDynamicProps = dynamicProps === undefined ? undefined : normalizeStoredDynamicPropsArchive(dynamicProps);
      if (detachedDynamicProps === null) return Promise.resolve(fail('INVALID_DYNAMIC_PROPS_SNAPSHOT', '动态物体快照无效。'));
      return enqueue(() => transact(db, [...ownedStores, CHECKPOINTS], 'readwrite', async transaction => {
        const normal = checkpointName(name);
        const { world } = await readOwnedWorld(transaction, slot, epoch, validate);
        const rows = transaction.objectStore(CHECKPOINTS);
        const key = [slot, normal];
        if (await requestResult(rows.getKey(key)) !== undefined) {
          return fail('CHECKPOINT_EXISTS', '已存在同名检查点。');
        }
        const settledWater = requireCurrentWater(world, detached);
        const settledFireWeather = requireCurrentFireWeather(world, detachedFireWeather);
        const settledDynamicProps = currentDynamicProps(world, detachedDynamicProps);
        const checkpoint: CheckpointRecord = { name: normal, state: world.state,
          ...(settledWater ? { settledWater } : {}), ...(settledFireWeather ? { settledFireWeather } : {}),
          ...(settledDynamicProps ? { settledDynamicProps } : {}) };
        await requestResult(rows.add(checkpoint, key));
        if (settledFireWeather || settledDynamicProps) {
          await requestResult(transaction.objectStore(WORLDS).put({
            ...world,
            ...(settledFireWeather ? { settledFireWeather } : {}),
            ...(settledDynamicProps ? { settledDynamicProps } : {}),
          }, slot));
        }
        return { ok: true as const, checkpoint: { name: normal, revision: world.state.revision } };
      })).catch(mapStorageFailure);
    },

    planCheckpointRestore(name, player) {
      return enqueue(() => transact(db, [...ownedStores, CHECKPOINTS], 'readonly', async transaction => {
        const { world } = await readOwnedWorld(transaction, slot, epoch, validate);
        const checkpoint = await readCheckpoint(transaction, slot, checkpointName(name), validate);
        return restorePlan(world.state, checkpoint, 'restore-checkpoint', player, checkpoint.name);
      })).catch(mapStorageFailure);
    },

    planUndoCheckpointRestore(player) {
      return enqueue(() => transact(db, [...ownedStores, LOG], 'readonly', async transaction => {
        const { world } = await readOwnedWorld(transaction, slot, epoch, validate);
        const previous = await readLatestRestore(transaction, slot, world.state.revision, validate);
        return previous ? restorePlan(world.state, previous, 'undo-checkpoint-restore', player) : null;
      })).catch(mapStorageFailure);
    },

    planUndoWorldBatch(player) {
      return enqueue(() => transact(db, [...ownedStores, LOG], 'readonly', async transaction => {
        const { world } = await readOwnedWorld(transaction, slot, epoch, validate);
        const previous = await readLatestBatch(transaction, slot, world.state.revision, validate);
        return previous ? restorePlan(world.state, previous, 'undo-world-batch', player) : null;
      })).catch(mapStorageFailure);
    },

    saveSettledWater(archive) {
      const detached = normalizeStoredWaterArchive(archive);
      if (!detached) return Promise.resolve(fail('INVALID_WATER_SNAPSHOT', '水场快照无效。'));
      return enqueue(() => transact(db, ownedStores, 'readwrite', async transaction => {
        const { world } = await readOwnedWorld(transaction, slot, epoch, validate);
        const settledWater = currentWater(world, detached)!;
        await requestResult(transaction.objectStore(WORLDS).put({ ...world, settledWater }, slot));
        return { ok: true as const };
      })).catch(mapStorageFailure);
    },

    loadSettledWater() {
      return enqueue(() => transact(db, ownedStores, 'readonly', async transaction => {
        const { world } = await readOwnedWorld(transaction, slot, epoch, validate);
        const worldRevision = world.state.revision;
        if (!world.settledWater) return { status: 'missing', worldRevision } as const;
        const stale = world.settledWater.worldRevision !== worldRevision;
        const archive = readSettledWater(world.settledWater, stale ? undefined : world.state)!;
        return { status: stale ? 'stale' : 'settled', worldRevision, archive };
      }));
    },

    saveSettledFireWeather(archive) {
      const detached = normalizeStoredFireWeatherArchive(archive);
      if (!detached) return Promise.resolve(fail('INVALID_FIRE_WEATHER_SNAPSHOT', '火场快照无效。'));
      return enqueue(() => transact(db, ownedStores, 'readwrite', async transaction => {
        const { world } = await readOwnedWorld(transaction, slot, epoch, validate);
        const settledFireWeather = currentFireWeather(world, detached);
        await requestResult(transaction.objectStore(WORLDS).put({ ...world, settledFireWeather }, slot));
        return { ok: true as const };
      })).catch(mapStorageFailure);
    },

    loadSettledFireWeather() {
      return enqueue(() => transact(db, ownedStores, 'readonly', async transaction => {
        const { world } = await readOwnedWorld(transaction, slot, epoch, validate);
        const worldRevision = world.state.revision;
        if (!world.settledFireWeather) return { status: 'missing', worldRevision } as const;
        const stale = world.settledFireWeather.worldRevision !== worldRevision;
        const archive = readSettledFireWeather(world.settledFireWeather, stale ? undefined : world.state)!;
        return { status: stale ? 'stale' : 'settled', worldRevision, archive };
      }));
    },

    saveSettledDynamicProps(archive) {
      const detached = normalizeStoredDynamicPropsArchive(archive);
      if (!detached) return Promise.resolve(fail('INVALID_DYNAMIC_PROPS_SNAPSHOT', '动态物体快照无效。'));
      return enqueue(() => transact(db, ownedStores, 'readwrite', async transaction => {
        const { world } = await readOwnedWorld(transaction, slot, epoch, validate);
        const settledDynamicProps = currentDynamicProps(world, detached)!;
        await requestResult(transaction.objectStore(WORLDS).put({ ...world, settledDynamicProps }, slot));
        return { ok: true as const };
      })).catch(mapStorageFailure);
    },

    loadSettledDynamicProps() {
      return enqueue(() => transact(db, ownedStores, 'readonly', async transaction => {
        const { world } = await readOwnedWorld(transaction, slot, epoch, validate);
        const worldRevision = world.state.revision;
        if (!world.settledDynamicProps) return { status: 'missing', worldRevision } as const;
        const stale = world.settledDynamicProps.worldRevision !== worldRevision;
        const archive = readSettledDynamicProps(world.settledDynamicProps, stale ? undefined : world.state)!;
        return { status: stale ? 'stale' : 'settled', worldRevision, archive };
      }));
    },

    close,
  };
}

export async function openWorld(options: OpenWorldOptions): Promise<BrowserWorldStore> {
  const {
    slot = 'prairie', initialState, validateState: validate, seed = 0,
    signal, onLockWaiting, lockWaitNoticeMs = 150, lockWaitTimeoutMs,
  } = options;
  if (typeof slot !== 'string' || !slot) throw storageError('INVALID_SLOT', '缺少存档槽名。');
  if (!unsigned(seed)) throw storageError('INVALID_SEED', '世界种子无效。');
  const indexedDB = globalThis.indexedDB;
  const locks = globalThis.navigator?.locks;
  if (!indexedDB || !locks?.request) {
    throw storageError('STORAGE_UNAVAILABLE', '当前浏览器缺少安全写入世界所需的存储能力。');
  }
  const state = structuredClone(validateState(initialState, validate, slot));
  const lockName = `${DATABASE}:${slot}`;
  const waitController = (signal || lockWaitTimeoutMs !== undefined) ? new AbortController() : undefined;
  let timedOut = false;
  let waitTimeoutTimer: ReturnType<typeof setTimeout> | undefined;
  let waitNoticeTimer: ReturnType<typeof setTimeout> | undefined;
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

  return new Promise<BrowserWorldStore>((resolve, reject) => {
    const requestOptions: LockOptions = waitController
      ? { mode: 'exclusive', signal: waitController.signal }
      : { mode: 'exclusive' };
    const lifetime = locks.request(lockName, requestOptions, async lock => {
      lockGranted = true;
      clearWaitTimers();
      if (!lock) throw storageError('WORLD_IN_USE', '已有其他游戏页面打开此世界。请在原页面游玩。');
      const db = await openDatabase(indexedDB);
      try {
        const record = await claimWorld(db, slot, state, seed, validate);
        await new Promise<void>(release => {
          resolve(createWorldStore(db, slot, record, validate, () => {
            release();
            return lifetime;
          }));
        });
      } finally {
        db.close();
      }
    });
    void lifetime.catch(error => {
      clearWaitTimers();
      if (!lockGranted) {
        if (timedOut) {
          reject(storageError('WORLD_IN_USE', '已有其他游戏页面打开此世界。请在原页面游玩或关闭原页面后重试。', error));
          return;
        }
        if (signal?.aborted) {
          reject(storageError('WORLD_LOCK_ABORTED', '已取消等待世界存档锁。', error));
          return;
        }
      }
      reject(isRecord(error) && typeof error.code === 'string' ? error
        : storageError('STORAGE_UNAVAILABLE', '无法安全写入世界存档。', error));
    });
  });
}
