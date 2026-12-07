import type {
  BrowserWorldState, DynamicPropsArchive, OpenWorldOptions, StoredEditReceipt, StoredEditRequest, StoredWorldHead, WorldStoreFailure,
} from '../../contracts/services/world.ts';
import type { FireWeatherArchive } from '../../contracts/services/fire-weather.ts';
import type { WaterWorldArchive } from '../../contracts/services/water-world.ts';
import { isStoredEnvironmentSnapshot, isStoredFireWeatherSnapshot, isStoredStructureSnapshot, isStoredSurfaceSnapshot, isStoredWaterSnapshot,
  normalizeStoredDynamicPropsArchive, normalizeStoredFireWeatherArchive, normalizeStoredWaterArchive } from '../../kernel/index.ts';
import { CHECKPOINTS, HEADS, LOG, requestResult, storageError, WORLDS } from './database.ts';

export interface WorldRecord {
  readonly writerEpoch: number;
  readonly state: BrowserWorldState;
  readonly settledWater?: WaterWorldArchive;
  readonly settledFireWeather?: FireWeatherArchive;
  readonly settledDynamicProps?: DynamicPropsArchive;
}

export interface CheckpointRecord {
  readonly name: string;
  readonly state: BrowserWorldState;
  readonly settledWater?: WaterWorldArchive;
  readonly settledFireWeather?: FireWeatherArchive;
  readonly settledDynamicProps?: DynamicPropsArchive;
}

export interface LogRecord {
  readonly revision: number;
  readonly requestId: string;
  readonly admittedTick: number | null;
  readonly receipt: StoredEditReceipt;
  readonly restoreBefore?: {
    readonly state: BrowserWorldState;
    readonly checkpointId: string | null;
    readonly settledWater?: WaterWorldArchive;
    readonly settledFireWeather?: FireWeatherArchive;
    readonly settledDynamicProps?: DynamicPropsArchive;
  };
}

export function fail(reason: string, message: string): WorldStoreFailure {
  return { ok: false, reason, message };
}

export function mapStorageFailure(error: unknown): WorldStoreFailure {
  if (error instanceof Error) {
    if (error.name === 'QuotaExceededError') return fail('STORAGE_QUOTA', '存储空间不足，未保存此次编辑。');
    if ('code' in error && typeof error.code === 'string') return fail(error.code, error.message);
  }
  return fail('STORAGE_TRANSACTION_FAILED', '此次操作未能保存，已保留上一版世界。');
}

export function unsigned(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function validateState(value: unknown, validate: OpenWorldOptions['validateState'], slot: string): BrowserWorldState {
  const validity = validate(value);
  if (!validity.ok) throw storageError(validity.reason, validity.message);
  if (!isStoredStructureSnapshot(value)) {
    throw storageError('CORRUPT_SAVE', '存档里的结构数据、关卡底图或撤销顺序损坏。原档已保留。');
  }
  if (!isStoredEnvironmentSnapshot(value)) {
    throw storageError('CORRUPT_SAVE', '存档里的环境或预设历史损坏。原档已保留。');
  }
  if (!isStoredWaterSnapshot(value)) {
    throw storageError('CORRUPT_SAVE', '存档里的水源或地形记录损坏。原档已保留。');
  }
  if (!isStoredSurfaceSnapshot(value, slot)) {
    throw storageError('CORRUPT_SAVE', '存档里的表面材质记录或世界身份损坏。原档已保留。');
  }
  if (!isStoredFireWeatherSnapshot(value)) {
    throw storageError('CORRUPT_SAVE', '存档里的火源或天气记录损坏。原档已保留。');
  }
  return value as BrowserWorldState;
}

export function checkWorld(value: unknown, validate: OpenWorldOptions['validateState'], slot: string): WorldRecord {
  if (!isRecord(value) || !unsigned(value.writerEpoch) || value.writerEpoch === 0) {
    throw storageError('CORRUPT_SAVE', '世界存档缺少有效的写入版本。原档已保留。');
  }
  const state = validateState(value.state, validate, slot);
  if (value.settledWater !== undefined && (!isRecord(value.settledWater) ||
      !unsigned(value.settledWater.worldRevision) || value.settledWater.worldRevision > state.revision)) {
    throw storageError('CORRUPT_SAVE', '水场快照与存档版本不一致。原档已保留。');
  }
  if (value.settledFireWeather !== undefined) {
    const revision = isRecord(value.settledFireWeather) ? value.settledFireWeather.worldRevision : undefined;
    if (!unsigned(revision) || revision > state.revision) {
      throw storageError('CORRUPT_FIRE_WEATHER_SNAPSHOT', '火场快照与存档版本不一致。原档已保留。');
    }
    readSettledFireWeather(value.settledFireWeather, revision === state.revision ? state : undefined);
  }
  if (value.settledDynamicProps !== undefined) {
    const revision = isRecord(value.settledDynamicProps) ? value.settledDynamicProps.worldRevision : undefined;
    if (!unsigned(revision) || revision > state.revision) {
      throw storageError('CORRUPT_DYNAMIC_PROPS_SNAPSHOT', '动态物体快照与存档版本不一致。原档已保留。');
    }
    readSettledDynamicProps(value.settledDynamicProps, revision === state.revision ? state : undefined);
  }
  return value as unknown as WorldRecord;
}

export function checkHead(value: unknown, slot: string): StoredWorldHead {
  if (!isRecord(value) || value.slot !== slot || value.schemaVersion !== 2 ||
      !unsigned(value.writerEpoch) || value.writerEpoch === 0 || !unsigned(value.worldRevision) ||
      !unsigned(value.logTail) || value.logTail > value.worldRevision || !unsigned(value.seed) ||
      (value.checkpointId !== null && typeof value.checkpointId !== 'string')) {
    throw storageError('CORRUPT_SAVE', '存档头损坏。原档已保留。');
  }
  return value as unknown as StoredWorldHead;
}

export function readRequest(value: unknown, requestId: string, headRevision: number): StoredEditRequest | null {
  if (value === undefined) return null;
  if (!isRecord(value) || value.requestId !== requestId || typeof value.fingerprint !== 'string' || !value.fingerprint ||
      !unsigned(value.revision) || value.revision === 0 || value.revision > headRevision ||
      !isRecord(value.receipt) || value.receipt.revision !== value.revision) {
    throw storageError('CORRUPT_REQUEST', '操作回执损坏。请保留存档，避免重复执行。');
  }
  return value as unknown as StoredEditRequest;
}

export async function readOwnedWorld(
  transaction: IDBTransaction, slot: string, epoch: number, validate: OpenWorldOptions['validateState'],
) {
  const world = checkWorld(await requestResult(transaction.objectStore(WORLDS).get(slot)), validate, slot);
  const head = checkHead(await requestResult(transaction.objectStore(HEADS).get(slot)), slot);
  if (world.writerEpoch !== epoch || head.writerEpoch !== epoch) {
    throw storageError('STALE_WRITER', '世界已由另一个会话接管。请重新打开。');
  }
  if (head.worldRevision !== world.state.revision) {
    throw storageError('CORRUPT_SAVE', '存档头与世界版本不一致。原档已保留。');
  }
  return { world, head };
}

export async function readCheckpoint(
  transaction: IDBTransaction, slot: string, name: string, validate: OpenWorldOptions['validateState'],
): Promise<CheckpointRecord> {
  const checkpoint: unknown = await requestResult(transaction.objectStore(CHECKPOINTS).get([slot, name]));
  if (checkpoint === undefined) throw storageError('CHECKPOINT_NOT_FOUND', '找不到这个检查点。');
  if (!isRecord(checkpoint) || checkpoint.name !== name) {
    throw storageError('CORRUPT_CHECKPOINT', '检查点已损坏。原档已保留。');
  }
  const state = validateState(checkpoint.state, validate, slot);
  const settledWater = readSettledWater(checkpoint.settledWater, state);
  const settledFireWeather = readCheckpointFireWeather(checkpoint.settledFireWeather, state);
  const settledDynamicProps = readSettledDynamicProps(checkpoint.settledDynamicProps, state);
  return { name, state, ...(settledWater ? { settledWater } : {}), ...(settledFireWeather ? { settledFireWeather } : {}),
    ...(settledDynamicProps ? { settledDynamicProps } : {}) };
}

export function readSettledWater(value: unknown, state?: BrowserWorldState): WaterWorldArchive | undefined {
  if (value === undefined) return undefined;
  const archive = normalizeStoredWaterArchive(value, state);
  if (!archive) throw storageError('CORRUPT_WATER_SNAPSHOT', '水场快照损坏或与世界配置不匹配。原档已保留。');
  return archive;
}

export function readSettledFireWeather(value: unknown, state?: BrowserWorldState): FireWeatherArchive | undefined {
  if (value === undefined) return undefined;
  const archive = normalizeStoredFireWeatherArchive(value, state);
  if (!archive) throw storageError('CORRUPT_FIRE_WEATHER_SNAPSHOT', '火场快照损坏或与世界配置不匹配。原档已保留。');
  return archive;
}

export function readSettledDynamicProps(value: unknown, state?: BrowserWorldState): DynamicPropsArchive | undefined {
  if (value === undefined) return undefined;
  const archive = normalizeStoredDynamicPropsArchive(value, state);
  if (!archive) throw storageError('CORRUPT_DYNAMIC_PROPS_SNAPSHOT', '动态物体快照损坏或与世界配置不匹配。原档已保留。');
  return archive;
}

function readCheckpointFireWeather(value: unknown, state: BrowserWorldState): FireWeatherArchive | undefined {
  const archive = readSettledFireWeather(value, state);
  if (!archive && state.fireWeatherState) {
    throw storageError('CORRUPT_FIRE_WEATHER_SNAPSHOT', '检查点缺少当前的火场快照。原档已保留。');
  }
  return archive;
}

export async function readLatestRestore(
  transaction: IDBTransaction, slot: string, revision: number, validate: OpenWorldOptions['validateState'],
): Promise<LogRecord['restoreBefore']> {
  const row: unknown = await requestResult(transaction.objectStore(LOG).get([slot, revision]));
  if (row === undefined) return undefined;
  if (!isRecord(row) || row.revision !== revision || !isRecord(row.receipt)) {
    throw storageError('CORRUPT_SAVE', '编辑日志损坏。原档已保留。');
  }
  if (row.receipt.type !== 'restore-checkpoint') return undefined;
  if (!isRecord(row.restoreBefore) ||
      (row.restoreBefore.checkpointId !== null && typeof row.restoreBefore.checkpointId !== 'string')) {
    throw storageError('CORRUPT_SAVE', '恢复之前的快照缺失。原档已保留。');
  }
  const state = validateState(row.restoreBefore.state, validate, slot);
  if (state.revision !== revision - 1) {
    throw storageError('CORRUPT_SAVE', '恢复之前的快照版本有误。原档已保留。');
  }
  const settledWater = readSettledWater(row.restoreBefore.settledWater, state);
  const settledFireWeather = readCheckpointFireWeather(row.restoreBefore.settledFireWeather, state);
  const settledDynamicProps = readSettledDynamicProps(row.restoreBefore.settledDynamicProps, state);
  return { state, checkpointId: row.restoreBefore.checkpointId,
    ...(settledWater ? { settledWater } : {}), ...(settledFireWeather ? { settledFireWeather } : {}),
    ...(settledDynamicProps ? { settledDynamicProps } : {}) };
}

export async function readLatestBatch(
  transaction: IDBTransaction, slot: string, revision: number, validate: OpenWorldOptions['validateState'],
): Promise<LogRecord['restoreBefore']> {
  const row: unknown = await requestResult(transaction.objectStore(LOG).get([slot, revision]));
  if (row === undefined) return undefined;
  if (!isRecord(row) || row.revision !== revision || !isRecord(row.receipt)) {
    throw storageError('CORRUPT_SAVE', '编辑日志损坏。原档已保留。');
  }
  if (row.receipt.type !== 'world-batch') return undefined;
  if (!isRecord(row.restoreBefore) ||
      (row.restoreBefore.checkpointId !== null && typeof row.restoreBefore.checkpointId !== 'string')) {
    throw storageError('CORRUPT_SAVE', '复合编辑前的快照缺失。原档已保留。');
  }
  const state = validateState(row.restoreBefore.state, validate, slot);
  if (state.revision !== revision - 1) {
    throw storageError('CORRUPT_SAVE', '复合编辑前的快照版本有误。原档已保留。');
  }
  const settledWater = readSettledWater(row.restoreBefore.settledWater, state);
  const settledFireWeather = readSettledFireWeather(row.restoreBefore.settledFireWeather, state);
  const settledDynamicProps = readSettledDynamicProps(row.restoreBefore.settledDynamicProps, state);
  return { state, checkpointId: row.restoreBefore.checkpointId,
    ...(settledWater ? { settledWater } : {}), ...(settledFireWeather ? { settledFireWeather } : {}),
    ...(settledDynamicProps ? { settledDynamicProps } : {}) };
}
