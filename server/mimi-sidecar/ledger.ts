import { createHash, randomUUID } from 'node:crypto';
import {
  appendFileSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, statSync, unlinkSync, writeSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';
import type { ModelResult, ModelRoute } from '../../src/contracts/services/planner.ts';
import { isRecord } from '../../src/command/planner/protocol.ts';
import { PlanningError } from './errors.ts';

export const LEDGER_SCHEMA_VERSION = 'k0-ledger-v1';
export const DEFAULT_VOXEL_BUDGET_LIMIT = 1000;
export const MAX_APPROVED_VOXEL_BUDGET_LIMIT = 1000;
export const HISTORICAL_PRE_K0_CALLS = 18;
export const HISTORICAL_RECONCILIATION_PENDING = 'pending_reconciliation' as const;
export const LEDGER_SEED_INTEGRITY_ERROR_CODE = 'MODEL_PLAN_LEDGER_SEED_INVALID' as const;

const STRICT_ISO_UTC_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;

export interface LedgerConfig {
  readonly ledgerPath: string;
  readonly ledgerBudgetLimit: number;
}

export interface LedgerCachedReceipt {
  readonly route: ModelRoute;
  readonly result: ModelResult;
  readonly rawOutput: string;
}

export interface LedgerHistoricalSeedRecord {
  readonly kind: 'historical-seed';
  readonly schemaVersion: typeof LEDGER_SCHEMA_VERSION;
  readonly count: number;
  readonly reconciliationStatus: typeof HISTORICAL_RECONCILIATION_PENDING;
  readonly source: 'historical-pre-k0';
  readonly note: string;
  readonly recordedAtIso: string;
  readonly reconciledAtIso: null;
  readonly boundBudgetCap?: number;
}

export interface LedgerCallReservedRecord {
  readonly kind: 'call-reserved';
  readonly entryId: string;
  readonly seq: number;
  readonly timestampIso: string;
  readonly pid: number;
  readonly requestId: string;
  readonly requestFingerprint: string;
  readonly traceId: string;
  readonly model: string;
  readonly requestedServiceTier: 'default' | 'priority';
  readonly requestedReasoningEffort?: string;
  readonly pinnedCodexVersion: string | null;
}

export interface LedgerCallTurnDispatchedRecord {
  readonly kind: 'call-turn-dispatched';
  readonly entryId: string;
  readonly requestId: string;
  readonly timestampIso: string;
  readonly pid: number;
  readonly threadId?: string;
}

export interface LedgerCallReleasedRecord {
  readonly kind: 'call-released';
  readonly entryId: string;
  readonly requestId: string;
  readonly timestampIso: string;
  readonly pid: number;
  readonly reason: string;
  readonly errorCode?: string;
  readonly wireLogFile?: string;
}

export interface LedgerCallSettledRecord {
  readonly kind: 'call-settled';
  readonly entryId: string;
  readonly timestampIso: string;
  readonly pid: number;
  readonly outcome: 'ok' | 'error' | 'cancelled';
  readonly errorCode?: string;
  readonly errorStatus?: number;
  readonly errorMessage?: string;
  readonly verifiedModel?: string;
  readonly verifiedThreadServiceTier?: string;
  readonly verifiedTurnServiceTier?: string;
  readonly threadId?: string;
  readonly turnId?: string;
  readonly totalTokens?: number;
  readonly wireLogFile?: string;
  readonly cachedReceipt?: LedgerCachedReceipt;
}

export type LedgerRecord =
  | LedgerHistoricalSeedRecord
  | LedgerCallReservedRecord
  | LedgerCallTurnDispatchedRecord
  | LedgerCallReleasedRecord
  | LedgerCallSettledRecord;

export interface LedgerSummary {
  readonly budgetLimit: number;
  readonly historicalCount: number;
  readonly historicalReconciliationStatus: typeof HISTORICAL_RECONCILIATION_PENDING | 'none';
  readonly recordedRealCalls: number;
  readonly pendingReservations: number;
  readonly releasedPreTurnCalls: number;
  readonly failedRealCalls: number;
  readonly totalRealCalls: number;
  readonly remainingCalls: number;
  readonly unsettledCalls: number;
  readonly lastSeq: number;
}

const SLEEP_ARRAY = new Int32Array(new SharedArrayBuffer(4));

function sleepMs(ms: number): void {
  Atomics.wait(SLEEP_ARRAY, 0, 0, ms);
}

function ledgerError(message: string): PlanningError {
  return new PlanningError('MODEL_PLAN_LEDGER_ERROR', 503, message);
}

function ledgerSeedError(message: string): PlanningError {
  return new PlanningError(LEDGER_SEED_INTEGRITY_ERROR_CODE, 503, message);
}

function isStrictIsoUtcTimestamp(value: unknown): value is string {
  if (typeof value !== 'string' || !STRICT_ISO_UTC_RE.test(value)) return false;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed);
}

export function assertValidLedgerPath(ledgerPath: unknown): asserts ledgerPath is string {
  if (typeof ledgerPath !== 'string' || !ledgerPath.trim() || !isAbsolute(ledgerPath)) {
    throw ledgerError('缺少有效的持久账本绝对路径，已拒绝开启真实回合。');
  }
}

export function assertValidBudgetLimit(budgetLimit: unknown): asserts budgetLimit is number {
  if (typeof budgetLimit !== 'number' || !Number.isInteger(budgetLimit) ||
      budgetLimit < 1 || budgetLimit > MAX_APPROVED_VOXEL_BUDGET_LIMIT) {
    throw new PlanningError(
      'MODEL_PLAN_BAD_CONFIG',
      503,
      `持久账本额度配置无效或超过 ${MAX_APPROVED_VOXEL_BUDGET_LIMIT} 硬上限。`,
    );
  }
}

export function resolveDefaultLedgerPath(identityDirectory: string, env: NodeJS.ProcessEnv): string {
  const identityHash = createHash('sha256').update(identityDirectory).digest('hex').slice(0, 16);
  const home = env.HOME?.trim();
  if (home && isAbsolute(home)) {
    return join(home, '.elsewhere-voxel', `ledger-${identityHash}.jsonl`);
  }
  const envTmp = env.TMPDIR?.trim();
  const baseTmp = envTmp && isAbsolute(envTmp) ? envTmp : tmpdir();
  return join(baseTmp, 'elsewhere-voxel-ledger', `ledger-${identityHash}.jsonl`);
}

export function readLedgerConfig(env: NodeJS.ProcessEnv, identityDirectory: string): LedgerConfig {
  if (!identityDirectory || !isAbsolute(identityDirectory)) {
    throw new PlanningError('MODEL_PLAN_BAD_CONFIG', 503, '缺少有效的 MIMI 会话目录，无法绑定持久账本。');
  }
  const hasLedgerPathEnv = env.EW_MIMI_LEDGER_PATH !== undefined;
  const ledgerPathEnv = hasLedgerPathEnv ? env.EW_MIMI_LEDGER_PATH!.trim() : undefined;
  if (hasLedgerPathEnv && (!ledgerPathEnv || !isAbsolute(ledgerPathEnv))) {
    throw new PlanningError('MODEL_PLAN_BAD_CONFIG', 503, 'EW_MIMI_LEDGER_PATH 必须为非空绝对路径。');
  }
  const hasLedgerBudgetEnv = env.EW_MIMI_LEDGER_BUDGET !== undefined;
  const ledgerBudgetRaw = hasLedgerBudgetEnv ? env.EW_MIMI_LEDGER_BUDGET!.trim() : undefined;
  const ledgerBudgetLimit = ledgerBudgetRaw === undefined ? DEFAULT_VOXEL_BUDGET_LIMIT : Number(ledgerBudgetRaw);
  if (hasLedgerBudgetEnv && (!ledgerBudgetRaw || !/^\d{1,4}$/.test(ledgerBudgetRaw) ||
      ledgerBudgetLimit < 1 || ledgerBudgetLimit > MAX_APPROVED_VOXEL_BUDGET_LIMIT)) {
    throw new PlanningError(
      'MODEL_PLAN_BAD_CONFIG',
      503,
      `EW_MIMI_LEDGER_BUDGET 配置无效或超过 ${MAX_APPROVED_VOXEL_BUDGET_LIMIT} 硬上限。`,
    );
  }
  return {
    ledgerPath: ledgerPathEnv ?? resolveDefaultLedgerPath(identityDirectory, env),
    ledgerBudgetLimit,
  };
}

function isProcessAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

function withFileLock<T>(ledgerPath: string, action: () => T): T {
  assertValidLedgerPath(ledgerPath);
  try {
    mkdirSync(dirname(ledgerPath), { recursive: true, mode: 0o700 });
  } catch {
    throw ledgerError('无法创建或访问持久账本目录，已拒绝开启真实回合。');
  }
  const lockPath = `${ledgerPath}.lock`;
  const deadline = Date.now() + 5_000;
  let fd: number | undefined;
  while (fd === undefined) {
    try {
      fd = openSync(lockPath, 'wx', 0o600);
      writeSync(fd, JSON.stringify({ pid: process.pid, atIso: new Date().toISOString() }) + '\n');
      closeSync(fd);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== 'EEXIST') {
        throw ledgerError('无法获取持久账本锁，已拒绝开启真实回合。');
      }
      try {
        const info = statSync(lockPath);
        if (Date.now() - info.mtimeMs > 15_000) {
          let holderAlive = false;
          try {
            const parsed: unknown = JSON.parse(readFileSync(lockPath, 'utf8'));
            if (isRecord(parsed) && typeof parsed.pid === 'number') {
              holderAlive = isProcessAlive(parsed.pid);
            }
          } catch {}
          if (!holderAlive) {
            try { unlinkSync(lockPath); } catch {}
            continue;
          }
        }
      } catch {}
      if (Date.now() >= deadline) {
        throw ledgerError('等待持久账本锁超时，已拒绝开启真实回合。');
      }
      sleepMs(10);
    }
  }
  try {
    return action();
  } catch (error) {
    if (error instanceof PlanningError) throw error;
    throw ledgerError('持久账本读写异常，已拒绝开启真实回合。');
  } finally {
    try { unlinkSync(lockPath); } catch {}
  }
}

function validateRecord(parsed: unknown, lineNumber: number): LedgerRecord {
  if (!isRecord(parsed) || typeof parsed.kind !== 'string') {
    throw ledgerError(`持久账本第 ${lineNumber} 行格式损坏。`);
  }
  switch (parsed.kind) {
    case 'historical-seed': {
      if (parsed.schemaVersion !== LEDGER_SCHEMA_VERSION ||
          typeof parsed.count !== 'number' || !Number.isInteger(parsed.count) || parsed.count < 0 ||
          parsed.source !== 'historical-pre-k0' ||
          !isStrictIsoUtcTimestamp(parsed.recordedAtIso)) {
        throw ledgerSeedError(`持久账本第 ${lineNumber} 行 historical-seed 与绑定配置不符或字段无效。`);
      }
      if (parsed.boundBudgetCap !== undefined &&
          (typeof parsed.boundBudgetCap !== 'number' || !Number.isInteger(parsed.boundBudgetCap) ||
           parsed.boundBudgetCap !== MAX_APPROVED_VOXEL_BUDGET_LIMIT)) {
        throw ledgerSeedError(`持久账本第 ${lineNumber} 行 historical-seed 绑定硬上限不符（期望 ${MAX_APPROVED_VOXEL_BUDGET_LIMIT}）。`);
      }
      // Fail-closed: no self-asserted `reconciled` string, hand-typed date, or arbitrary source
      // may ever reduce or override the established 18 historical calls. Until an authoritative
      // owner-verified external reconciliation record is integrated, only pending_reconciliation
      // with exact count=18 is permitted.
      if (parsed.reconciliationStatus !== HISTORICAL_RECONCILIATION_PENDING) {
        throw ledgerSeedError(
          `持久账本第 ${lineNumber} 行历史种子包含未经授权的对账状态（${String(parsed.reconciliationStatus)}），在权威外部对账凭据到位前禁止改写或归零 18 次历史占用。`,
        );
      }
      if (parsed.count !== HISTORICAL_PRE_K0_CALLS) {
        throw ledgerSeedError(
          `持久账本第 ${lineNumber} 行待对账历史种子计数不符（期望 ${HISTORICAL_PRE_K0_CALLS}，实际 ${parsed.count}）。`,
        );
      }
      if (parsed.reconciledAtIso !== null && parsed.reconciledAtIso !== undefined) {
        throw ledgerSeedError(`持久账本第 ${lineNumber} 行待对账历史种子不应包含对账时间。`);
      }
      if (parsed.reconciliationSource !== undefined && parsed.reconciliationSource !== null) {
        throw ledgerSeedError(`持久账本第 ${lineNumber} 行待对账历史种子不应包含未经授权的对账来源。`);
      }
      return parsed as unknown as LedgerHistoricalSeedRecord;
    }
    case 'call-reserved': {
      if (typeof parsed.entryId !== 'string' || !parsed.entryId ||
          typeof parsed.seq !== 'number' || !Number.isInteger(parsed.seq) || parsed.seq < 1 ||
          typeof parsed.requestId !== 'string' || !parsed.requestId ||
          typeof parsed.model !== 'string' || !parsed.model ||
          (parsed.requestedServiceTier !== 'default' && parsed.requestedServiceTier !== 'priority')) {
        throw ledgerError(`持久账本第 ${lineNumber} 行 call-reserved 字段无效。`);
      }
      return {
        ...(parsed as unknown as LedgerCallReservedRecord),
        requestFingerprint: typeof parsed.requestFingerprint === 'string' && parsed.requestFingerprint
          ? parsed.requestFingerprint
          : parsed.requestId,
      };
    }
    case 'call-turn-dispatched': {
      if (typeof parsed.entryId !== 'string' || !parsed.entryId ||
          typeof parsed.requestId !== 'string' || !parsed.requestId) {
        throw ledgerError(`持久账本第 ${lineNumber} 行 call-turn-dispatched 字段无效。`);
      }
      return parsed as unknown as LedgerCallTurnDispatchedRecord;
    }
    case 'call-released': {
      if (typeof parsed.entryId !== 'string' || !parsed.entryId ||
          typeof parsed.requestId !== 'string' || !parsed.requestId ||
          typeof parsed.reason !== 'string' || !parsed.reason) {
        throw ledgerError(`持久账本第 ${lineNumber} 行 call-released 字段无效。`);
      }
      return parsed as unknown as LedgerCallReleasedRecord;
    }
    case 'call-settled': {
      if (typeof parsed.entryId !== 'string' || !parsed.entryId ||
          (parsed.outcome !== 'ok' && parsed.outcome !== 'error' && parsed.outcome !== 'cancelled')) {
        throw ledgerError(`持久账本第 ${lineNumber} 行 call-settled 字段无效。`);
      }
      return parsed as unknown as LedgerCallSettledRecord;
    }
    default:
      throw ledgerError(`持久账本第 ${lineNumber} 行存在未知记录类型：${parsed.kind}，已拒绝开启真实回合。`);
  }
}

function parseLedgerFile(ledgerPath: string, requireHistoricalSeed = true): LedgerRecord[] {
  if (!existsSync(ledgerPath)) return [];
  let raw: string;
  try {
    raw = readFileSync(ledgerPath, 'utf8');
  } catch {
    throw ledgerError('无法读取持久账本文件，已拒绝开启真实回合。');
  }
  const trimmedAll = raw.trim();
  if (!trimmedAll) return [];
  const records: LedgerRecord[] = [];
  const seenReserved = new Set<string>();
  const dispatchedIds = new Set<string>();
  let historicalSeedCount = 0;
  const lines = trimmedAll.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i]!.trim();
    if (!trimmed) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      throw ledgerError(`持久账本第 ${i + 1} 行 JSON 解析失败，已拒绝开启真实回合。`);
    }
    const record = validateRecord(parsed, i + 1);
    if (record.kind === 'historical-seed') {
      if (historicalSeedCount > 0) {
        throw ledgerSeedError(`持久账本第 ${i + 1} 行存在重复的历史种子记录，已拒绝开启真实回合。`);
      }
      if (records.length > 0) {
        throw ledgerSeedError(`持久账本第 ${i + 1} 行历史种子记录错序（必须位于首行），已拒绝开启真实回合。`);
      }
      historicalSeedCount += 1;
    } else if (record.kind === 'call-reserved') {
      if (seenReserved.has(record.entryId)) {
        throw ledgerError(`持久账本存在重复预留编号 ${record.entryId}。`);
      }
      seenReserved.add(record.entryId);
    } else if (record.kind === 'call-turn-dispatched') {
      if (!seenReserved.has(record.entryId)) {
        throw ledgerError(`持久账本 call-turn-dispatched 引用了未知预留编号 ${record.entryId}。`);
      }
      dispatchedIds.add(record.entryId);
    } else if (record.kind === 'call-released') {
      if (!seenReserved.has(record.entryId)) {
        throw ledgerError(`持久账本 call-released 引用了未知预留编号 ${record.entryId}。`);
      }
      if (dispatchedIds.has(record.entryId)) {
        throw ledgerError(`持久账本非法状态：已开轮记录 ${record.entryId} 不可释放。`);
      }
    } else if (record.kind === 'call-settled') {
      if (!seenReserved.has(record.entryId)) {
        throw ledgerError(`持久账本 call-settled 引用了未知预留编号 ${record.entryId}。`);
      }
    }
    records.push(record);
  }
  if (records.length > 0 && requireHistoricalSeed && historicalSeedCount === 0) {
    throw ledgerSeedError('非空持久账本缺失首条历史种子记录，拒绝静默归零并禁止开启真实回合。');
  }
  return records;
}

interface IndexedEntry {
  readonly reserved: LedgerCallReservedRecord;
  dispatched: boolean;
  released: boolean;
  settled?: LedgerCallSettledRecord;
}

function indexEntries(records: readonly LedgerRecord[]): {
  historicalCount: number;
  historicalReconciliationStatus: LedgerSummary['historicalReconciliationStatus'];
  entries: Map<string, IndexedEntry>;
  entriesByRequestId: Map<string, IndexedEntry[]>;
  lastSeq: number;
} {
  let historicalCount = 0;
  let historicalReconciliationStatus: LedgerSummary['historicalReconciliationStatus'] = 'none';
  const entries = new Map<string, IndexedEntry>();
  const entriesByRequestId = new Map<string, IndexedEntry[]>();
  let lastSeq = 0;

  for (const record of records) {
    if (record.kind === 'historical-seed') {
      historicalCount += record.count;
      historicalReconciliationStatus = record.reconciliationStatus;
    } else if (record.kind === 'call-reserved') {
      const entry: IndexedEntry = { reserved: record, dispatched: false, released: false };
      entries.set(record.entryId, entry);
      const list = entriesByRequestId.get(record.requestId) ?? [];
      list.push(entry);
      entriesByRequestId.set(record.requestId, list);
      if (record.seq > lastSeq) lastSeq = record.seq;
    } else if (record.kind === 'call-turn-dispatched') {
      const entry = entries.get(record.entryId);
      if (entry) entry.dispatched = true;
    } else if (record.kind === 'call-released') {
      const entry = entries.get(record.entryId);
      if (entry && !entry.dispatched) entry.released = true;
    } else if (record.kind === 'call-settled') {
      const entry = entries.get(record.entryId);
      if (entry) entry.settled = record;
    }
  }
  return { historicalCount, historicalReconciliationStatus, entries, entriesByRequestId, lastSeq };
}

function isProvenPreTurnDead(entry: IndexedEntry): boolean {
  if (entry.dispatched || entry.released || entry.settled) return false;
  const pid = entry.reserved.pid;
  return Number.isInteger(pid) && pid > 0 && !isProcessAlive(pid);
}

function reconcileStalePreTurnReservationsUnlocked(ledgerPath: string, records: LedgerRecord[]): LedgerRecord[] {
  const { entries } = indexEntries(records);
  for (const entry of entries.values()) {
    if (!isProvenPreTurnDead(entry)) continue;
    const releaseRecord: LedgerCallReleasedRecord = {
      kind: 'call-released',
      entryId: entry.reserved.entryId,
      requestId: entry.reserved.requestId,
      timestampIso: new Date().toISOString(),
      pid: process.pid,
      reason: 'pre-turn-process-crashed',
    };
    appendRecordUnlocked(ledgerPath, releaseRecord);
    records.push(releaseRecord);
  }
  return records;
}

function summarizeRecords(records: readonly LedgerRecord[], budgetLimit: number): LedgerSummary {
  const { historicalCount, historicalReconciliationStatus, entries, lastSeq } = indexEntries(records);
  let recordedRealCalls = 0;
  let pendingReservations = 0;
  let releasedPreTurnCalls = 0;
  let failedRealCalls = 0;
  let unsettledCalls = 0;

  for (const entry of entries.values()) {
    if (entry.released && !entry.dispatched) {
      releasedPreTurnCalls += 1;
      continue;
    }
    if (entry.dispatched || entry.settled) {
      recordedRealCalls += 1;
      if (!entry.settled) {
        unsettledCalls += 1;
      } else if (entry.settled.outcome !== 'ok') {
        failedRealCalls += 1;
      }
      continue;
    }
    const pid = entry.reserved.pid;
    if (Number.isInteger(pid) && pid > 0 && isProcessAlive(pid)) {
      pendingReservations += 1;
    } else if (isProvenPreTurnDead(entry)) {
      releasedPreTurnCalls += 1;
    } else {
      recordedRealCalls += 1;
      unsettledCalls += 1;
    }
  }
  const totalRealCalls = historicalCount + recordedRealCalls;
  return {
    budgetLimit,
    historicalCount,
    historicalReconciliationStatus,
    recordedRealCalls,
    pendingReservations,
    releasedPreTurnCalls,
    failedRealCalls,
    totalRealCalls,
    remainingCalls: Math.max(0, budgetLimit - totalRealCalls - pendingReservations),
    unsettledCalls,
    lastSeq,
  };
}

function appendRecordUnlocked(ledgerPath: string, record: LedgerRecord): void {
  try {
    appendFileSync(ledgerPath, JSON.stringify(record) + '\n', { encoding: 'utf8', mode: 0o600 });
  } catch {
    throw ledgerError('无法写入持久账本记录，已拒绝开启真实回合。');
  }
}

function ensureInitializedUnlocked(ledgerPath: string, seedHistorical18: boolean): LedgerRecord[] {
  const existing = parseLedgerFile(ledgerPath, seedHistorical18);
  if (existing.length > 0 || !seedHistorical18) return existing;
  const seed: LedgerHistoricalSeedRecord = {
    kind: 'historical-seed',
    schemaVersion: LEDGER_SCHEMA_VERSION,
    count: HISTORICAL_PRE_K0_CALLS,
    reconciliationStatus: HISTORICAL_RECONCILIATION_PENDING,
    source: 'historical-pre-k0',
    note: '历史已发生 18 次真实调用，仅带待对账标签，待与账号用量页核对，不伪造单次明细。',
    recordedAtIso: new Date().toISOString(),
    reconciledAtIso: null,
    boundBudgetCap: MAX_APPROVED_VOXEL_BUDGET_LIMIT,
  };
  appendRecordUnlocked(ledgerPath, seed);
  return [seed];
}

export function readLedgerSummary(
  ledgerPath: string,
  budgetLimit = DEFAULT_VOXEL_BUDGET_LIMIT,
  seedHistorical18 = true,
): LedgerSummary {
  assertValidBudgetLimit(budgetLimit);
  return withFileLock(ledgerPath, () => {
    const records = reconcileStalePreTurnReservationsUnlocked(
      ledgerPath,
      ensureInitializedUnlocked(ledgerPath, seedHistorical18),
    );
    return summarizeRecords(records, budgetLimit);
  });
}

export interface ReserveLedgerInput {
  readonly requestId: string;
  readonly requestFingerprint?: string;
  readonly traceId?: string;
  readonly model: string;
  readonly requestedServiceTier: 'default' | 'priority';
  readonly requestedReasoningEffort?: string;
  readonly pinnedCodexVersion?: string;
  readonly seedHistorical18?: boolean;
}

export interface LedgerReservation {
  readonly entryId: string;
  readonly seq: number;
  readonly totalRealCallsAfterReserve: number;
}

export type LedgerLookupResult =
  | { readonly kind: 'none' }
  | { readonly kind: 'replay'; readonly entryId: string; readonly seq: number; readonly cachedReceipt: LedgerCachedReceipt }
  | { readonly kind: 'in-flight'; readonly entryId: string; readonly pid: number }
  | {
      readonly kind: 'failed-terminal';
      readonly entryId: string;
      readonly outcome: 'error' | 'cancelled';
      readonly errorCode?: string;
      readonly errorStatus?: number;
      readonly errorMessage?: string;
    };

export type LedgerAcquireResult =
  | { readonly kind: 'reserved'; readonly reservation: LedgerReservation }
  | Exclude<LedgerLookupResult, { readonly kind: 'none' }>;

function inspectExistingRequest(
  records: readonly LedgerRecord[],
  requestId: string,
  requestFingerprint: string,
): LedgerLookupResult {
  const { entriesByRequestId } = indexEntries(records);
  const candidates = entriesByRequestId.get(requestId);
  if (!candidates || candidates.length === 0) return { kind: 'none' };

  for (let i = candidates.length - 1; i >= 0; i--) {
    const entry = candidates[i]!;
    if (entry.released && !entry.dispatched) continue;
    if (entry.reserved.requestFingerprint !== requestFingerprint) {
      throw new PlanningError('MODEL_PLAN_REQUEST_CONFLICT', 409, '该请求编号已用于另一条指令。');
    }
    if (entry.settled) {
      if (entry.settled.outcome === 'ok' && entry.settled.cachedReceipt) {
        return {
          kind: 'replay',
          entryId: entry.reserved.entryId,
          seq: entry.reserved.seq,
          cachedReceipt: entry.settled.cachedReceipt,
        };
      }
      return {
        kind: 'failed-terminal',
        entryId: entry.reserved.entryId,
        outcome: entry.settled.outcome === 'cancelled' ? 'cancelled' : 'error',
        errorCode: entry.settled.errorCode,
        errorStatus: entry.settled.errorStatus,
        errorMessage: entry.settled.errorMessage,
      };
    }
    if (isProcessAlive(entry.reserved.pid)) {
      return { kind: 'in-flight', entryId: entry.reserved.entryId, pid: entry.reserved.pid };
    }
    return {
      kind: 'failed-terminal',
      entryId: entry.reserved.entryId,
      outcome: 'error',
      errorCode: 'MODEL_PLAN_PROVIDER_FAILED',
      errorStatus: 502,
      errorMessage: '该请求在上次运行中未完成结算，已拒绝重复开启真实回合。',
    };
  }
  return { kind: 'none' };
}

export function lookupLedgerRequest(
  ledgerPath: string,
  budgetLimit: number,
  requestId: string,
  requestFingerprint: string,
  seedHistorical18 = true,
): LedgerLookupResult {
  assertValidBudgetLimit(budgetLimit);
  return withFileLock(ledgerPath, () => {
    const records = reconcileStalePreTurnReservationsUnlocked(
      ledgerPath,
      ensureInitializedUnlocked(ledgerPath, seedHistorical18),
    );
    return inspectExistingRequest(records, requestId, requestFingerprint);
  });
}

export function acquireLedgerSlot(
  ledgerPath: string,
  budgetLimit: number,
  input: ReserveLedgerInput,
): LedgerAcquireResult {
  assertValidBudgetLimit(budgetLimit);
  const fingerprint = input.requestFingerprint ?? input.requestId;
  return withFileLock(ledgerPath, () => {
    const records = reconcileStalePreTurnReservationsUnlocked(
      ledgerPath,
      ensureInitializedUnlocked(ledgerPath, input.seedHistorical18 ?? true),
    );
    const existing = inspectExistingRequest(records, input.requestId, fingerprint);
    if (existing.kind !== 'none') return existing;

    const summary = summarizeRecords(records, budgetLimit);
    if (summary.totalRealCalls + summary.pendingReservations >= budgetLimit) {
      throw new PlanningError(
        'MODEL_PLAN_BUDGET_EXHAUSTED',
        429,
        `持久账本真实调用额度已达上限（${summary.totalRealCalls + summary.pendingReservations}/${budgetLimit}，含待对账历史 ${summary.historicalCount} 次、挂起预占 ${summary.pendingReservations} 次）。`,
      );
    }
    const entryId = randomUUID();
    const seq = summary.lastSeq + 1;
    const record: LedgerCallReservedRecord = {
      kind: 'call-reserved',
      entryId,
      seq,
      timestampIso: new Date().toISOString(),
      pid: process.pid,
      requestId: input.requestId,
      requestFingerprint: fingerprint,
      traceId: input.traceId ?? input.requestId,
      model: input.model,
      requestedServiceTier: input.requestedServiceTier,
      ...(input.requestedReasoningEffort ? { requestedReasoningEffort: input.requestedReasoningEffort } : {}),
      pinnedCodexVersion: input.pinnedCodexVersion ?? null,
    };
    appendRecordUnlocked(ledgerPath, record);
    return {
      kind: 'reserved',
      reservation: {
        entryId,
        seq,
        totalRealCallsAfterReserve: summary.totalRealCalls + 1,
      },
    };
  });
}

function asyncDelay(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason ?? new Error('aborted'));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason ?? new Error('aborted'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export async function waitForExistingLedgerRequest(
  ledgerPath: string,
  budgetLimit: number,
  requestId: string,
  requestFingerprint: string,
  signal?: AbortSignal,
  seedHistorical18 = true,
): Promise<Exclude<LedgerLookupResult, { readonly kind: 'in-flight' }>> {
  const deadline = Date.now() + 25_000;
  for (;;) {
    const state = lookupLedgerRequest(ledgerPath, budgetLimit, requestId, requestFingerprint, seedHistorical18);
    if (state.kind !== 'in-flight') return state;
    if (Date.now() >= deadline) {
      throw new PlanningError('MODEL_PLAN_BUSY', 503, '另一进程正在处理同一请求编号，等待结果超时。');
    }
    await asyncDelay(25, signal);
  }
}

export async function awaitLedgerSlot(
  ledgerPath: string,
  budgetLimit: number,
  input: ReserveLedgerInput,
  signal?: AbortSignal,
): Promise<Exclude<LedgerAcquireResult, { readonly kind: 'in-flight' }>> {
  const deadline = Date.now() + 25_000;
  for (;;) {
    const acquired = acquireLedgerSlot(ledgerPath, budgetLimit, input);
    if (acquired.kind !== 'in-flight') return acquired;
    if (Date.now() >= deadline) {
      throw new PlanningError('MODEL_PLAN_BUSY', 503, '另一进程正在处理同一请求编号，等待结果超时。');
    }
    await asyncDelay(25, signal);
  }
}

export function reserveLedgerCall(
  ledgerPath: string,
  budgetLimit: number,
  input: ReserveLedgerInput,
): LedgerReservation {
  const acquired = acquireLedgerSlot(ledgerPath, budgetLimit, input);
  if (acquired.kind === 'reserved') return acquired.reservation;
  if (acquired.kind === 'in-flight') {
    throw new PlanningError('MODEL_PLAN_BUSY', 503, '该请求编号正在其他进程中执行。');
  }
  throw new PlanningError('MODEL_PLAN_REQUEST_CONFLICT', 409, '该请求编号已存在持久账本记录。');
}

export function markLedgerTurnDispatched(
  ledgerPath: string,
  entryId: string,
  requestId: string,
  threadId?: string,
): void {
  withFileLock(ledgerPath, () => {
    const record: LedgerCallTurnDispatchedRecord = {
      kind: 'call-turn-dispatched',
      entryId,
      requestId,
      timestampIso: new Date().toISOString(),
      pid: process.pid,
      ...(threadId ? { threadId } : {}),
    };
    appendRecordUnlocked(ledgerPath, record);
  });
}

export function releaseLedgerCall(
  ledgerPath: string,
  entryId: string,
  requestId: string,
  details: {
    readonly reason: string;
    readonly errorCode?: string;
    readonly wireLogFile?: string;
  },
): void {
  withFileLock(ledgerPath, () => {
    const record: LedgerCallReleasedRecord = {
      kind: 'call-released',
      entryId,
      requestId,
      timestampIso: new Date().toISOString(),
      pid: process.pid,
      reason: details.reason,
      ...(details.errorCode ? { errorCode: details.errorCode } : {}),
      ...(details.wireLogFile ? { wireLogFile: details.wireLogFile } : {}),
    };
    appendRecordUnlocked(ledgerPath, record);
  });
}

export function settleLedgerCall(
  ledgerPath: string,
  entryId: string,
  settlement: {
    readonly outcome: 'ok' | 'error' | 'cancelled';
    readonly errorCode?: string;
    readonly errorStatus?: number;
    readonly errorMessage?: string;
    readonly verifiedModel?: string;
    readonly verifiedThreadServiceTier?: string;
    readonly verifiedTurnServiceTier?: string;
    readonly threadId?: string;
    readonly turnId?: string;
    readonly totalTokens?: number;
    readonly wireLogFile?: string;
    readonly cachedReceipt?: LedgerCachedReceipt;
  },
): void {
  withFileLock(ledgerPath, () => {
    const record: LedgerCallSettledRecord = {
      kind: 'call-settled',
      entryId,
      timestampIso: new Date().toISOString(),
      pid: process.pid,
      outcome: settlement.outcome,
      ...(settlement.errorCode ? { errorCode: settlement.errorCode } : {}),
      ...(typeof settlement.errorStatus === 'number' ? { errorStatus: settlement.errorStatus } : {}),
      ...(settlement.errorMessage ? { errorMessage: settlement.errorMessage } : {}),
      ...(settlement.verifiedModel ? { verifiedModel: settlement.verifiedModel } : {}),
      ...(settlement.verifiedThreadServiceTier ? { verifiedThreadServiceTier: settlement.verifiedThreadServiceTier } : {}),
      ...(settlement.verifiedTurnServiceTier ? { verifiedTurnServiceTier: settlement.verifiedTurnServiceTier } : {}),
      ...(settlement.threadId ? { threadId: settlement.threadId } : {}),
      ...(settlement.turnId ? { turnId: settlement.turnId } : {}),
      ...(typeof settlement.totalTokens === 'number' ? { totalTokens: settlement.totalTokens } : {}),
      ...(settlement.wireLogFile ? { wireLogFile: settlement.wireLogFile } : {}),
      ...(settlement.cachedReceipt ? { cachedReceipt: settlement.cachedReceipt } : {}),
    };
    appendRecordUnlocked(ledgerPath, record);
  });
}
