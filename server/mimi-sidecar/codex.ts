import { spawn, type ChildProcessByStdio } from 'node:child_process';
import type { Readable, Writable } from 'node:stream';
import { randomUUID } from 'node:crypto';
import { appendFileSync, mkdirSync, readFileSync } from 'node:fs';
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import type { LggModule, LggPlan } from '../../src/contracts/command.ts';
import type {
  ModelCatalogStatus, ModelFireWeatherContext, ModelReasoningEffort, ModelSceneContext, ModelServiceTier, ModelSurfaceContext, ModelTeleportContext, ModelWaterContext,
} from '../../src/contracts/services/planner.ts';
import { fireWeatherAuthorizationFailure, readModelFireWeatherContext } from '../../src/command/planner/fire-weather-candidate.ts';
import {
  isRecord, maxModelProtocolBytes, parseModelOutput, type ModelImageMode, type ModelQueryMode, type ModelResult, type ModelRoute, type ModelWireFormat,
} from '../../src/command/planner/protocol.ts';
import {
  createStructureStreamParser, defaultAllowedStreamMaterials, type ModelPlanStageEvent,
} from '../../src/command/planner/structure-stream.ts';
import { expandStructureTemplate } from '../../src/command/planner/structure-templates.ts';
import { readModelSurfaceContext, surfaceAuthorizationFailure, surfacePlayerRequest } from '../../src/command/planner/surface-candidate.ts';
import { readModelTeleportContext, teleportAuthorizationFailure } from '../../src/command/planner/teleport-candidate.ts';
import { DEFAULT_CODEX_CLIENT_VERSION, DEFAULT_WARM_IDLE_TTL_MS, type CodexConfig } from './config.ts';
import { readCodexModels, unavailableModel, unapprovedModel, type CodexModel } from './catalog.ts';
import { planCancelled, PlanningError } from './errors.ts';
import { codexPlanningFormat } from './output-format.ts';
import type { ReferenceImage } from './reference-images.ts';

const launchFlags = [
  'app-server', '--listen', 'stdio://',
  '-c', 'model_provider="openai"',
  '-c', 'mcp_servers={}',
  '-c', 'web_search="disabled"',
  '-c', 'analytics.enabled=false',
  '--disable', 'shell_tool',
  '--disable', 'unified_exec',
  '--disable', 'hooks',
  '--disable', 'plugins',
  '--disable', 'multi_agent',
  '--disable', 'multi_agent_v2',
  '--disable', 'browser_use',
  '--disable', 'computer_use',
];

function providerFailed(): PlanningError {
  return new PlanningError('MODEL_PLAN_PROVIDER_FAILED', 502, 'Codex 未完成本次规划。');
}

function unverifiedRoute(message = 'Codex 返回的模型路由与配置不一致。'): PlanningError {
  return new PlanningError('MODEL_PLAN_ROUTE_UNVERIFIED', 502, message);
}

interface ProtocolTurnBudget {
  received: number;
}

// Each streamed token from codex app-server carries ~180-250 bytes of JSON-RPC envelope overhead,
// so a rich 16 KB structured response legitimately generates 1.5-3.0 MiB of per-turn wire frames.
// Keep single-line cap strictly at maxModelProtocolBytes (1 MiB) while allowing 8 MiB of framed deltas per turn.
const MAX_TURN_WIRE_BYTES = maxModelProtocolBytes * 8;

async function* protocolLines(source: AsyncIterable<Buffer>, budget: ProtocolTurnBudget) {
  let rest = '';
  const decoder = new StringDecoder('utf8');
  for await (const chunk of source) {
    budget.received += chunk.length;
    if (budget.received > MAX_TURN_WIRE_BYTES) throw providerFailed();
    rest += decoder.write(chunk);
    if (rest.length > maxModelProtocolBytes) throw providerFailed();
    let newline = rest.indexOf('\n');
    while (newline >= 0) {
      const line = rest.slice(0, newline);
      rest = rest.slice(newline + 1);
      if (line.length > maxModelProtocolBytes) throw providerFailed();
      if (line.trim()) {
        const packet: unknown = JSON.parse(line);
        if (!isRecord(packet)) throw providerFailed();
        yield packet;
      }
      newline = rest.indexOf('\n');
    }
  }
}

export interface CodexPlanReceipt {
  readonly route: ModelRoute;
  readonly result: ModelResult;
  readonly rawOutput: string;
  readonly verifiedThreadServiceTier?: ModelServiceTier;
  readonly verifiedTurnServiceTier?: ModelServiceTier;
  readonly connectionMode?: 'cold' | 'warm' | 'replay';
}

export interface CodexWireLogEntry {
  readonly ts: string;
  readonly seq: number;
  readonly sessionId: string;
  readonly mode: 'cold' | 'warm' | 'replay';
  readonly direction: 'tx' | 'rx';
  readonly requestId?: string;
  readonly method?: string;
  readonly id?: number | string;
  readonly payload: Record<string, unknown>;
}

const SENSITIVE_WIRE_KEY = /(?:token|secret|password|authorization|cookie|api[_-]?key|credential|private[_-]?key|email|codex_home)/i;
const BEARER_PATTERN = /\bBearer\s+[A-Za-z0-9._~+/=-]{6,}/gi;
const SK_KEY_PATTERN = /\bsk-[A-Za-z0-9_-]{8,}/g;
const JWT_PATTERN = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g;

/** A3: Deeply redacts credentials, tokens, emails, and CODEX_HOME paths before writing wire logs. */
export function redactWireValue(value: unknown, identityDirectory?: string, keyHint?: string): unknown {
  if (keyHint && SENSITIVE_WIRE_KEY.test(keyHint)) {
    return '[REDACTED]';
  }
  if (typeof value === 'string') {
    let sanitized = value
      .replace(BEARER_PATTERN, 'Bearer [REDACTED]')
      .replace(SK_KEY_PATTERN, 'sk-[REDACTED]')
      .replace(JWT_PATTERN, '[REDACTED_JWT]');
    if (identityDirectory && sanitized.includes(identityDirectory)) {
      sanitized = sanitized.split(identityDirectory).join('<CODEX_HOME>');
    }
    return sanitized;
  }
  if (Array.isArray(value)) {
    return value.map(item => redactWireValue(item, identityDirectory));
  }
  if (isRecord(value)) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = redactWireValue(v, identityDirectory, k);
    }
    return out;
  }
  return value;
}

/** A2: Verifies pinned Codex app-server / protocol version during initialize handshake. */
export function verifyCodexHandshakeVersion(initResult: Record<string, unknown>, config: Pick<CodexConfig, 'pinnedCodexVersion'>): void {
  const pinned = config.pinnedCodexVersion;
  if (!pinned) return;
  const serverInfo = isRecord(initResult.serverInfo) ? initResult.serverInfo : undefined;
  const candidates = [
    typeof serverInfo?.version === 'string' ? serverInfo.version : undefined,
    typeof initResult.protocolVersion === 'string' ? initResult.protocolVersion : undefined,
    typeof initResult.version === 'string' ? initResult.version : undefined,
    typeof initResult.userAgent === 'string' ? initResult.userAgent : undefined,
  ].filter((v): v is string => Boolean(v));
  const matched = candidates.some(candidate =>
    candidate === pinned ||
    candidate.endsWith(`/${pinned}`) ||
    candidate.includes(`/${pinned} `) ||
    candidate.includes(` ${pinned}`),
  );
  if (!matched) {
    throw new PlanningError(
      'MODEL_PLAN_VERSION_MISMATCH',
      503,
      `Codex 版本不匹配（期望 ${pinned}，实际 ${candidates[0] ?? 'unknown'}）。`,
    );
  }
}

export function loadCodexWireLog(wireLogPath: string): CodexWireLogEntry[] {
  const raw = readFileSync(wireLogPath, 'utf8');
  const entries: CodexWireLogEntry[] = [];
  for (const line of raw.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const parsed: unknown = JSON.parse(trimmed);
    if (!isRecord(parsed) || (parsed.direction !== 'tx' && parsed.direction !== 'rx') || !isRecord(parsed.payload)) {
      throw new PlanningError('MODEL_PLAN_REPLAY_INVALID', 502, '离线回放 wire log 格式无效。');
    }
    entries.push(parsed as unknown as CodexWireLogEntry);
  }
  return entries;
}

function appendWireLogEntry(
  wireLogPath: string | undefined,
  entry: Omit<CodexWireLogEntry, 'ts' | 'payload'>,
  rawPayload: Record<string, unknown>,
  identityDirectory?: string,
): void {
  if (!wireLogPath) return;
  try {
    mkdirSync(dirname(wireLogPath), { recursive: true });
    const record: CodexWireLogEntry = {
      ts: new Date().toISOString(),
      ...entry,
      payload: redactWireValue(rawPayload, identityDirectory) as Record<string, unknown>,
    };
    appendFileSync(wireLogPath, JSON.stringify(record) + '\n', { mode: 0o600 });
  } catch {}
}

interface ImageTurn {
  readonly mode: ModelImageMode;
  readonly references: readonly ReferenceImage[];
}

export const DEFAULT_IDLE_PROGRESS_TIMEOUT_MS = 60_000;
export const DEFAULT_MAX_TOTAL_TIMEOUT_MS = 180_000;

export interface CodexProgressWatchdogOptions {
  readonly idleTimeoutMs?: number;
  readonly maxTotalTimeoutMs?: number;
}

export interface PlanTaskProgress {
  readonly requestId: string;
  readonly phase: 'initializing' | 'reasoning' | 'drafting' | 'coarse-ready' | 'modules-streaming' | 'finalizing';
  readonly completedModules: number;
  readonly totalModules?: number;
  readonly elapsedMs: number;
  readonly idleTimeoutMs: number;
  readonly maxTotalTimeoutMs: number;
}

interface BoundedProgressDeadline {
  readonly signal: AbortSignal;
  readonly startedAtMs: number;
  readonly idleTimeoutMs: number;
  readonly maxTotalTimeoutMs: number;
  touchProgress(): void;
  isCancelled(): boolean;
  dispose(): void;
}

/**
 * Replaces a flat wall-clock kill with a bounded progress watchdog:
 * - Any stall longer than `idleTimeoutMs` aborts with timeout.
 * - Verified progress resets the idle window, strictly capped by `maxTotalTimeoutMs`.
 * - Caller `cancellation` always takes precedence and aborts immediately.
 */
export function createBoundedProgressDeadline(
  options: CodexProgressWatchdogOptions & { readonly cancellation?: AbortSignal } = {},
): BoundedProgressDeadline {
  const idleTimeoutMs = Math.max(1, options.idleTimeoutMs ?? DEFAULT_IDLE_PROGRESS_TIMEOUT_MS);
  const maxTotalTimeoutMs = Math.max(idleTimeoutMs, options.maxTotalTimeoutMs ?? DEFAULT_MAX_TOTAL_TIMEOUT_MS);
  const cancellation = options.cancellation;
  const startedAtMs = performance.now();
  const controller = new AbortController();
  let cancelledByCaller = false;
  let disposed = false;
  let idleSignal: AbortSignal | undefined;
  let idleHandler: (() => void) | undefined;

  const hardCap = AbortSignal.timeout(maxTotalTimeoutMs);
  const onHardCap = () => {
    if (!controller.signal.aborted) controller.abort(hardCap.reason);
  };
  hardCap.addEventListener('abort', onHardCap, { once: true });

  const onCancel = () => {
    cancelledByCaller = true;
    if (!controller.signal.aborted) controller.abort(cancellation?.reason);
  };
  if (cancellation) {
    if (cancellation.aborted) {
      cancelledByCaller = true;
      controller.abort(cancellation.reason);
    } else {
      cancellation.addEventListener('abort', onCancel, { once: true });
    }
  }

  function clearIdle(): void {
    if (idleSignal && idleHandler) {
      idleSignal.removeEventListener('abort', idleHandler);
    }
    idleSignal = undefined;
    idleHandler = undefined;
  }

  function armIdle(): void {
    clearIdle();
    if (disposed || controller.signal.aborted) return;
    const elapsed = performance.now() - startedAtMs;
    const remainingTotal = Math.max(1, Math.ceil(maxTotalTimeoutMs - elapsed));
    const windowMs = Math.min(idleTimeoutMs, remainingTotal);
    const nextIdle = AbortSignal.timeout(windowMs);
    const handler = () => {
      if (!controller.signal.aborted) controller.abort(nextIdle.reason);
    };
    idleSignal = nextIdle;
    idleHandler = handler;
    nextIdle.addEventListener('abort', handler, { once: true });
  }

  armIdle();

  return {
    signal: controller.signal,
    startedAtMs,
    idleTimeoutMs,
    maxTotalTimeoutMs,
    touchProgress() {
      if (disposed || controller.signal.aborted) return;
      armIdle();
    },
    isCancelled() {
      return cancelledByCaller || Boolean(cancellation?.aborted);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      clearIdle();
      hardCap.removeEventListener('abort', onHardCap);
      cancellation?.removeEventListener('abort', onCancel);
    },
  };
}

export interface RunCodexPlanOptions {
  readonly serviceTier?: ModelServiceTier;
  readonly reasoningEffort?: ModelReasoningEffort;
  readonly onTurnDispatch?: (threadId?: string) => void | Promise<void>;
  readonly onPlanStage?: (event: ModelPlanStageEvent) => void;
  readonly onCoarsePlan?: (plan: LggPlan) => void;
  readonly onModuleReady?: (module: LggModule) => void;
  readonly onProgress?: (progress: PlanTaskProgress) => void;
  readonly watchdogOptions?: CodexProgressWatchdogOptions;
  readonly warmPool?: CodexWarmPool;
  readonly replayEntries?: readonly CodexWireLogEntry[];
  readonly sceneContext?: ModelSceneContext;
}

export async function runCodexPlan(
  config: CodexConfig, requestId: string, input: string, env: NodeJS.ProcessEnv, format: ModelWireFormat = false,
  cancellation?: AbortSignal, image?: ImageTurn, query?: ModelQueryMode, selectedModel?: string, water?: ModelWaterContext,
  teleport?: ModelTeleportContext, surface?: ModelSurfaceContext, fireWeather?: ModelFireWeatherContext,
  options?: RunCodexPlanOptions,
): Promise<CodexPlanReceipt> {
  const fireWeatherScope = readModelFireWeatherContext(fireWeather, input);
  if ((fireWeather && !fireWeatherScope) || (fireWeatherScope && (image || query === 'only' || water || teleport || surface ||
      (typeof format === 'object' && format.editContext)))) {
    throw new PlanningError(fireWeatherAuthorizationFailure.code, 400, fireWeatherAuthorizationFailure.message);
  }
  const surfaceScope = readModelSurfaceContext(surface, input);
  if ((surface && !surfaceScope) || (surfaceScope && (image || query === 'only' || water || teleport ||
      (typeof format === 'object' && format.editContext)))) {
    throw new PlanningError(surfaceAuthorizationFailure.code, 400, surfaceAuthorizationFailure.message);
  }
  if (teleport && (image || query === 'only' || !readModelTeleportContext(teleport, input))) {
    throw new PlanningError(teleportAuthorizationFailure.code, 400, teleportAuthorizationFailure.message);
  }
  if ((image && (query || water)) || (query === 'only' && water)) {
    throw new PlanningError('MODEL_PLAN_INVALID_REQUEST', 400, '规划请求格式不正确。');
  }
  const model = selectedModel ?? config.model;
  if (!config.useSubscriptionCatalog && !config.approvedModels.has(model)) throw unapprovedModel();
  const verifyCatalog = config.verifyCatalog || selectedModel !== undefined;
  const checkCatalogCapabilities = verifyCatalog || Boolean(image) ||
    options?.serviceTier === 'priority' || options?.reasoningEffort !== undefined;
  const useOwnerDefaults = model === config.model;
  const serviceTier: ModelServiceTier = options?.serviceTier ?? (useOwnerDefaults ? config.defaultServiceTier : undefined) ?? 'default';
  const reasoningEffort = options?.reasoningEffort ?? (useOwnerDefaults ? config.defaultReasoningEffort : undefined);
  const watchdog = createBoundedProgressDeadline({
    ...options?.watchdogOptions,
    cancellation,
  });
  const signal = watchdog.signal;
  function aborted(): PlanningError {
    if (watchdog.isCancelled()) return planCancelled();
    return new PlanningError('MODEL_PLAN_TIMEOUT', 504, '真实模型规划超时。');
  }
  if (signal.aborted) {
    watchdog.dispose();
    throw aborted();
  }
  const directory = await mkdtemp(join(tmpdir(), 'elsewhere-mimi-'));
  let dispatchFailed = false;
  try {
    const cwd = await realpath(directory);
    if (signal.aborted) throw aborted();
    const attachments: { type: 'localImage'; path: string; detail: 'auto' }[] = [];
    if (image) {
      for (const [index, reference] of image.references.entries()) {
        const path = join(cwd, `reference-${index + 1}.${reference.mime === 'image/png' ? 'png' : 'jpg'}`);
        await writeFile(path, reference.bytes, { flag: 'wx', mode: 0o600, signal });
        attachments.push({ type: 'localImage', path, detail: 'auto' });
      }
    }
    if (signal.aborted) throw aborted();
    const receipt = await runPrivateTurn(
      config, requestId, input, env, format, cwd, signal, image?.mode, attachments, query,
      model, verifyCatalog, checkCatalogCapabilities, water, teleport, surfaceScope, fireWeatherScope,
      serviceTier, reasoningEffort,
      options?.onTurnDispatch
        ? async (threadId?: string) => {
            try {
              await options.onTurnDispatch!(threadId);
            } catch (error) {
              dispatchFailed = true;
              throw error;
            }
          }
        : undefined,
      options?.onPlanStage,
      options?.onCoarsePlan,
      options?.onModuleReady,
      options?.onProgress,
      watchdog,
      options?.warmPool,
      options?.replayEntries,
      options?.sceneContext,
    );
    if (signal.aborted) throw aborted();
    return receipt;
  } catch (error) {
    if (dispatchFailed) throw error;
    if (signal.aborted) throw aborted();
    if (error instanceof PlanningError) throw error;
    throw providerFailed();
  } finally {
    watchdog.dispose();
    await rm(directory, { recursive: true, force: true });
  }
}

interface CodexProtocol {
  readonly mode: 'cold' | 'warm' | 'replay';
  rpc(method: string, params: object): Promise<Record<string, unknown>>;
  read(): Promise<Record<string, unknown>>;
  captureEvents(): Record<string, unknown>[];
}

interface WarmWorker {
  readonly key: string;
  readonly sessionId: string;
  readonly child: ChildProcessByStdio<Writable, Readable, null>;
  readonly cwd: string;
  readonly packets: AsyncGenerator<Record<string, unknown>, void, unknown>;
  readonly turnBudget: ProtocolTurnBudget;
  readonly closed: Promise<void>;
  nextId: number;
  wireSeq: number;
  busy: boolean;
  alive: boolean;
  destroyed: boolean;
  childError?: Error;
  idleTimer?: ReturnType<typeof setTimeout>;
  useCount: number;
}

export interface CodexWarmPoolStats {
  readonly coldStarts: number;
  readonly warmHits: number;
  readonly activeWorkers: number;
  readonly idleWorkers: number;
  readonly destroyedWorkers: number;
  readonly livePids: readonly number[];
}

export interface CodexWarmPool {
  readonly stats: () => CodexWarmPoolStats;
  readonly close: () => Promise<void>;
  readonly _readCachedModel?: (cacheKey: string, model: string) => CodexModel | undefined;
  readonly _writeCachedModels?: (cacheKey: string, models: ReadonlyMap<string, CodexModel>) => void;
  readonly _use: <T>(
    config: CodexConfig,
    env: NodeJS.ProcessEnv,
    cwd: string,
    signal: AbortSignal,
    requestId: string | undefined,
    allowWarm: boolean,
    action: (protocol: CodexProtocol) => Promise<T>,
    onHandshakeProgress?: () => void,
  ) => Promise<T>;
}

const allWarmPools = new Set<CodexWarmPool>();
let exitHookRegistered = false;

function registerWarmPoolExitHook(): void {
  if (exitHookRegistered) return;
  exitHookRegistered = true;
  process.once('exit', () => {
    for (const pool of allWarmPools) {
      for (const pid of pool.stats().livePids) {
        try { process.kill(pid, 'SIGKILL'); } catch {}
      }
    }
  });
}

function poolKeyFor(config: CodexConfig): string {
  return `${config.binary}\0${config.identityDirectory}\0${config.pinnedCodexVersion ?? ''}`;
}

export function createCodexWarmPool(): CodexWarmPool {
  registerWarmPoolExitHook();
  const workers = new Set<WarmWorker>();
  const modelCatalogCache = new Map<string, { expiresAt: number; models: Map<string, CodexModel> }>();
  const MODEL_CACHE_TTL_MS = 300_000;
  let coldStarts = 0;
  let warmHits = 0;
  let destroyedWorkers = 0;
  let poolClosed = false;

  function setWorkerIdleRefs(worker: WarmWorker, idle: boolean): void {
    const stdout = worker.child.stdout as unknown as { ref?: () => void; unref?: () => void; pause?: () => void; resume?: () => void };
    const stdin = worker.child.stdin as unknown as { ref?: () => void; unref?: () => void };
    if (idle) {
      stdout.pause?.();
      stdout.unref?.();
      stdin.unref?.();
      worker.child.unref();
    } else {
      worker.child.ref();
      stdin.ref?.();
      stdout.ref?.();
      stdout.resume?.();
    }
  }

  async function destroyWorker(worker: WarmWorker): Promise<void> {
    if (worker.idleTimer !== undefined) {
      clearTimeout(worker.idleTimer);
      worker.idleTimer = undefined;
    }
    if (worker.destroyed) {
      await worker.closed;
      return;
    }
    worker.destroyed = true;
    worker.alive = false;
    worker.busy = false;
    workers.delete(worker);
    destroyedWorkers++;
    try { worker.child.stdin.end(); } catch {}
    try {
      if (worker.child.exitCode === null && worker.child.signalCode === null) {
        worker.child.kill('SIGKILL');
      }
    } catch {}
    try { worker.child.stdout.destroy(); } catch {}
    try { await worker.packets.return(undefined); } catch {}
    await worker.closed;
    if (worker.cwd) {
      await rm(worker.cwd, { recursive: true, force: true }).catch(() => {});
    }
  }

  function armIdleTimer(worker: WarmWorker, ttlMs: number): void {
    if (worker.idleTimer !== undefined) {
      clearTimeout(worker.idleTimer);
      worker.idleTimer = undefined;
    }
    if (ttlMs <= 0 || !worker.alive || worker.destroyed) {
      void destroyWorker(worker);
      return;
    }
    const timer = setTimeout(() => {
      if (worker.idleTimer === timer) worker.idleTimer = undefined;
      if (!worker.busy && !worker.destroyed) {
        void destroyWorker(worker);
      }
    }, ttlMs);
    timer.unref?.();
    worker.idleTimer = timer;
  }

  async function spawnWorker(
    config: CodexConfig,
    env: NodeJS.ProcessEnv,
    explicitCwd: string | undefined,
    signal: AbortSignal,
    requestId: string | undefined,
    onHandshakeProgress?: () => void,
  ): Promise<WarmWorker> {
    const ownedDir = explicitCwd ? undefined : await mkdtemp(join(tmpdir(), 'elsewhere-mimi-warm-'));
    const workerCwd = explicitCwd ?? ownedDir!;
    const child = spawn(config.binary, launchFlags, {
      cwd: workerCwd,
      killSignal: 'SIGKILL',
      stdio: ['pipe', 'pipe', 'ignore'],
      env: {
        PATH: env.PATH, HOME: env.HOME, USER: env.USER, LOGNAME: env.LOGNAME,
        LANG: env.LANG, TMPDIR: env.TMPDIR, CODEX_HOME: config.identityDirectory,
      },
    });
    const closed = new Promise<void>(resolve => child.once('close', () => resolve()));
    const turnBudget: ProtocolTurnBudget = { received: 0 };
    const worker: WarmWorker = {
      key: poolKeyFor(config),
      sessionId: `codex-${randomUUID().slice(0, 12)}`,
      child,
      cwd: ownedDir ? workerCwd : '',
      packets: protocolLines(child.stdout, turnBudget),
      turnBudget,
      closed,
      nextId: 0,
      wireSeq: 0,
      busy: true,
      alive: true,
      destroyed: false,
      useCount: 1,
    };
    workers.add(worker);
    coldStarts++;
    child.once('spawn', () => { onHandshakeProgress?.(); });
    child.on('error', error => { worker.childError = error; worker.alive = false; });
    child.stdin.on('error', error => { worker.childError = error; worker.alive = false; });
    child.once('close', () => {
      worker.alive = false;
      if (!worker.busy && !worker.destroyed) {
        void destroyWorker(worker);
      }
    });

    const onAbort = () => { void destroyWorker(worker); };
    if (signal.aborted) {
      await destroyWorker(worker);
      throw providerFailed();
    }
    signal.addEventListener('abort', onAbort, { once: true });

    const writePacket = (packet: Record<string, unknown>) => {
      appendWireLogEntry(config.wireLogPath, {
        seq: ++worker.wireSeq,
        sessionId: worker.sessionId,
        mode: 'cold',
        direction: 'tx',
        ...(requestId ? { requestId } : {}),
        ...(typeof packet.method === 'string' ? { method: packet.method } : {}),
        ...(typeof packet.id === 'number' || typeof packet.id === 'string' ? { id: packet.id } : {}),
      }, packet, config.identityDirectory);
      worker.child.stdin.write(JSON.stringify(packet) + '\n');
    };

    const readPacket = async (): Promise<Record<string, unknown>> => {
      const next = await worker.packets.next();
      if (next.done || worker.childError) throw providerFailed();
      if (next.value.id !== undefined && typeof next.value.method === 'string') throw providerFailed();
      appendWireLogEntry(config.wireLogPath, {
        seq: ++worker.wireSeq,
        sessionId: worker.sessionId,
        mode: 'cold',
        direction: 'rx',
        ...(requestId ? { requestId } : {}),
        ...(typeof next.value.method === 'string' ? { method: next.value.method } : {}),
        ...(typeof next.value.id === 'number' || typeof next.value.id === 'string' ? { id: next.value.id } : {}),
      }, next.value, config.identityDirectory);
      return next.value;
    };

    const handshakeRpc = async (method: string, params: object): Promise<Record<string, unknown>> => {
      const id = ++worker.nextId;
      writePacket({ method, id, params });
      for (;;) {
        const packet = await readPacket();
        if (packet.id === id) {
          if (packet.error || !isRecord(packet.result)) throw providerFailed();
          return packet.result;
        }
      }
    };

    try {
      const initResult = await handshakeRpc('initialize', {
        clientInfo: { name: 'elsewhere_voxel_mimi', title: 'Elsewhere Voxel', version: DEFAULT_CODEX_CLIENT_VERSION },
        capabilities: null,
      });
      verifyCodexHandshakeVersion(initResult, config);
      onHandshakeProgress?.();
      writePacket({ method: 'initialized' });

      const { account } = await handshakeRpc('account/read', { refreshToken: false });
      if (!isRecord(account) || account.type !== 'chatgpt') {
        throw new PlanningError('MODEL_PLAN_LOGIN_REQUIRED', 503, '请先在已授权的 MIMI 会话中登录 Codex。');
      }
      onHandshakeProgress?.();
      return worker;
    } catch (error) {
      await destroyWorker(worker);
      throw error;
    } finally {
      signal.removeEventListener('abort', onAbort);
    }
  }

  async function runWithPool<T>(
    config: CodexConfig,
    env: NodeJS.ProcessEnv,
    cwd: string,
    signal: AbortSignal,
    requestId: string | undefined,
    allowWarm: boolean,
    action: (protocol: CodexProtocol) => Promise<T>,
    onHandshakeProgress?: () => void,
  ): Promise<T> {
    if (poolClosed) throw providerFailed();
    const key = poolKeyFor(config);
    const warmTtlMs = config.warmIdleTtlMs ?? DEFAULT_WARM_IDLE_TTL_MS;
    const reusable = allowWarm && warmTtlMs > 0;
    let worker: WarmWorker | undefined;
    let mode: 'cold' | 'warm' = 'cold';

    if (reusable) {
      for (const candidate of workers) {
        if (candidate.key === key && !candidate.busy && candidate.alive && !candidate.destroyed &&
            candidate.child.exitCode === null && candidate.child.signalCode === null) {
          if (candidate.idleTimer !== undefined) {
            clearTimeout(candidate.idleTimer);
            candidate.idleTimer = undefined;
          }
          setWorkerIdleRefs(candidate, false);
          candidate.busy = true;
          candidate.useCount++;
          warmHits++;
          worker = candidate;
          mode = 'warm';
          onHandshakeProgress?.();
          break;
        }
      }
    }

    if (!worker) {
      worker = await spawnWorker(config, env, reusable ? undefined : cwd, signal, requestId, onHandshakeProgress);
    }
    // Reset per-turn protocol byte budget so warm workers never trip the 1 MiB cap cumulatively across turns.
    worker.turnBudget.received = 0;

    let turnEvents: Record<string, unknown>[] | undefined;
    const onAbort = () => { void destroyWorker(worker!); };
    if (signal.aborted) {
      await destroyWorker(worker);
      throw providerFailed();
    }
    signal.addEventListener('abort', onAbort, { once: true });

    const write = (packet: Record<string, unknown>): void => {
      appendWireLogEntry(config.wireLogPath, {
        seq: ++worker!.wireSeq,
        sessionId: worker!.sessionId,
        mode,
        direction: 'tx',
        ...(requestId ? { requestId } : {}),
        ...(typeof packet.method === 'string' ? { method: packet.method } : {}),
        ...(typeof packet.id === 'number' || typeof packet.id === 'string' ? { id: packet.id } : {}),
      }, packet, config.identityDirectory);
      worker!.child.stdin.write(JSON.stringify(packet) + '\n');
    };

    const read = async (): Promise<Record<string, unknown>> => {
      const next = await worker!.packets.next();
      if (next.done || worker!.childError) throw providerFailed();
      if (next.value.id !== undefined && typeof next.value.method === 'string') throw providerFailed();
      appendWireLogEntry(config.wireLogPath, {
        seq: ++worker!.wireSeq,
        sessionId: worker!.sessionId,
        mode,
        direction: 'rx',
        ...(requestId ? { requestId } : {}),
        ...(typeof next.value.method === 'string' ? { method: next.value.method } : {}),
        ...(typeof next.value.id === 'number' || typeof next.value.id === 'string' ? { id: next.value.id } : {}),
      }, next.value, config.identityDirectory);
      return next.value;
    };

    const rpc = async (method: string, params: object): Promise<Record<string, unknown>> => {
      const id = ++worker!.nextId;
      write({ method, id, params });
      for (;;) {
        const packet = await read();
        if (packet.id === id) {
          if (packet.error || !isRecord(packet.result)) throw providerFailed();
          return packet.result;
        }
        turnEvents?.push(packet);
      }
    };

    let succeeded = false;
    try {
      const result = await action({ mode, rpc, read, captureEvents() { return turnEvents = []; } });
      succeeded = true;
      return result;
    } finally {
      turnEvents = undefined;
      signal.removeEventListener('abort', onAbort);
      if (reusable && succeeded && !poolClosed && !signal.aborted && worker.alive && !worker.destroyed &&
          worker.child.exitCode === null && worker.child.signalCode === null) {
        worker.busy = false;
        setWorkerIdleRefs(worker, true);
        armIdleTimer(worker, warmTtlMs);
      } else {
        await destroyWorker(worker);
      }
    }
  }

  const pool: CodexWarmPool = {
    stats() {
      let activeWorkers = 0;
      let idleWorkers = 0;
      const livePids: number[] = [];
      for (const worker of workers) {
        if (!worker.destroyed && worker.child.exitCode === null && worker.child.signalCode === null) {
          if (worker.busy) activeWorkers++;
          else idleWorkers++;
          if (typeof worker.child.pid === 'number') livePids.push(worker.child.pid);
        }
      }
      return { coldStarts, warmHits, activeWorkers, idleWorkers, destroyedWorkers, livePids };
    },
    async close() {
      poolClosed = true;
      modelCatalogCache.clear();
      await Promise.all(Array.from(workers, worker => destroyWorker(worker)));
      allWarmPools.delete(pool);
    },
    _readCachedModel(cacheKey: string, model: string) {
      const entry = modelCatalogCache.get(cacheKey);
      if (!entry) return undefined;
      if (entry.expiresAt <= performance.now()) {
        modelCatalogCache.delete(cacheKey);
        return undefined;
      }
      return entry.models.get(model);
    },
    _writeCachedModels(cacheKey: string, models: ReadonlyMap<string, CodexModel>) {
      const now = performance.now();
      const existing = modelCatalogCache.get(cacheKey);
      const merged = existing && existing.expiresAt > now ? existing.models : new Map<string, CodexModel>();
      for (const [k, v] of models) merged.set(k, v);
      modelCatalogCache.set(cacheKey, { expiresAt: now + MODEL_CACHE_TTL_MS, models: merged });
    },
    _use: runWithPool,
  };
  allWarmPools.add(pool);
  return pool;
}

const defaultCodexWarmPool = createCodexWarmPool();

export function getDefaultCodexWarmPool(): CodexWarmPool {
  return defaultCodexWarmPool;
}

export async function closeDefaultCodexWarmPool(): Promise<void> {
  await defaultCodexWarmPool.close();
}

/** A4: Creates an offline deterministic CodexProtocol backed by recorded wire log entries (0 spawned processes). */
async function withReplayProtocol<T>(
  entries: readonly CodexWireLogEntry[],
  config: CodexConfig,
  cwd: string,
  action: (protocol: CodexProtocol) => Promise<T>,
  onHandshakeProgress?: () => void,
): Promise<T> {
  const rxQueue = entries
    .filter(entry => entry.direction === 'rx')
    .map(entry => structuredClone(entry.payload));
  let cursor = 0;
  let turnEvents: Record<string, unknown>[] | undefined;

  async function read(): Promise<Record<string, unknown>> {
    if (cursor >= rxQueue.length) throw providerFailed();
    const packet = rxQueue[cursor++]!;
    if (packet.id !== undefined && typeof packet.method === 'string') throw providerFailed();
    return packet;
  }

  async function rpc(method: string, _params: object): Promise<Record<string, unknown>> {
    for (;;) {
      const packet = await read();
      if (packet.id !== undefined) {
        if (packet.error || !isRecord(packet.result)) throw providerFailed();
        const result = packet.result;
        if (method === 'thread/start' && typeof result.cwd === 'string') {
          return { ...result, cwd };
        }
        return result;
      }
      turnEvents?.push(packet);
    }
  }

  // If the wire log includes cold handshake frames (initialize + account/read), consume and verify them.
  const firstRx = rxQueue[cursor];
  if (firstRx && firstRx.id !== undefined && isRecord(firstRx.result) &&
      (Object.hasOwn(firstRx.result, 'userAgent') || Object.hasOwn(firstRx.result, 'serverInfo') || Object.hasOwn(firstRx.result, 'protocolVersion'))) {
    const initResult = await rpc('initialize', {});
    verifyCodexHandshakeVersion(initResult, config);
    onHandshakeProgress?.();
    const nextRx = rxQueue[cursor];
    if (nextRx && nextRx.id !== undefined && isRecord(nextRx.result) && Object.hasOwn(nextRx.result, 'account')) {
      const { account } = await rpc('account/read', { refreshToken: false });
      if (!isRecord(account) || account.type !== 'chatgpt') {
        throw new PlanningError('MODEL_PLAN_LOGIN_REQUIRED', 503, '请先在已授权的 MIMI 会话中登录 Codex。');
      }
      onHandshakeProgress?.();
    }
  } else {
    onHandshakeProgress?.();
  }

  return action({ mode: 'replay', rpc, read, captureEvents() { return turnEvents = []; } });
}

async function withCodexProtocol<T>(
  config: CodexConfig,
  env: NodeJS.ProcessEnv,
  cwd: string,
  signal: AbortSignal,
  action: (protocol: CodexProtocol) => Promise<T>,
  onHandshakeProgress?: () => void,
  options?: {
    readonly requestId?: string;
    readonly allowWarm?: boolean;
    readonly warmPool?: CodexWarmPool;
    readonly replayEntries?: readonly CodexWireLogEntry[];
  },
): Promise<T> {
  const replayEntries = options?.replayEntries ?? (config.wireReplayPath ? loadCodexWireLog(config.wireReplayPath) : undefined);
  if (replayEntries) {
    return withReplayProtocol(replayEntries, config, cwd, action, onHandshakeProgress);
  }
  const pool = options?.warmPool ?? defaultCodexWarmPool;
  return pool._use(
    config,
    env,
    cwd,
    signal,
    options?.requestId,
    options?.allowWarm ?? true,
    action,
    onHandshakeProgress,
  );
}

export async function runCodexCatalog(
  config: CodexConfig,
  env: NodeJS.ProcessEnv,
  options?: { readonly warmPool?: CodexWarmPool; readonly replayEntries?: readonly CodexWireLogEntry[] },
): Promise<ModelCatalogStatus> {
  const signal = AbortSignal.timeout(12_000);
  const directory = await mkdtemp(join(tmpdir(), 'elsewhere-mimi-models-'));
  try {
    const cwd = await realpath(directory);
    return await withCodexProtocol(config, env, cwd, signal, async ({ mode, rpc }) => {
      const approved = config.useSubscriptionCatalog ? undefined : config.approvedModels;
      const available = await readCodexModels(rpc, approved);
      if (mode !== 'replay') {
        const pool = options?.warmPool ?? defaultCodexWarmPool;
        pool._writeCachedModels?.(`${poolKeyFor(config)}\0${Number(config.useSubscriptionCatalog)}`, available);
      }
      const models = Array.from(approved ?? available.keys()).flatMap(model => {
        const entry = available.get(model);
        return entry?.supportsText && (config.useSubscriptionCatalog || entry.supportsLowEffort)
          ? [{
              model,
              label: entry.label,
              supportsImages: entry.supportsImages === true,
              ...(entry.supportsFast && { supportsFast: true as const }),
              ...(entry.supportedReasoningEfforts && { supportedReasoningEfforts: entry.supportedReasoningEfforts }),
              ...(entry.defaultReasoningEffort && { defaultReasoningEffort: entry.defaultReasoningEffort }),
            }] : [];
      });
      if (!models.length) throw unavailableModel();
      const defaultEntry = models.find(entry => entry.model === config.model);
      return {
        ok: true,
        defaultModel: config.model,
        models,
        ...(defaultEntry && config.defaultReasoningEffort &&
          defaultEntry.supportedReasoningEfforts?.includes(config.defaultReasoningEffort)
          ? { defaultReasoningEffort: config.defaultReasoningEffort } : {}),
        ...(defaultEntry && defaultEntry.supportsFast && config.defaultServiceTier
          ? { defaultServiceTier: config.defaultServiceTier } : {}),
      };
    }, undefined, { allowWarm: true, warmPool: options?.warmPool, replayEntries: options?.replayEntries });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

function verifyServiceTierValue(actual: unknown, expected: ModelServiceTier): boolean {
  if (expected === 'priority') return actual === 'priority';
  return actual === undefined || actual === null || actual === 'default';
}

function readEchoedServiceTier(event: Record<string, unknown>): ModelServiceTier | undefined {
  if (event.serviceTierForTurn === 'priority' || event.serviceTierForTurn === 'default') {
    return event.serviceTierForTurn;
  }
  if (event.serviceTier === 'priority' || event.serviceTier === 'default') {
    return event.serviceTier;
  }
  return undefined;
}

function verifyTurnRoute(
  event: Record<string, unknown>,
  model: string,
  serviceTier: ModelServiceTier,
  reasoningEffort?: ModelReasoningEffort,
): void {
  if ((Object.hasOwn(event, 'model') && event.model !== model) ||
      (Object.hasOwn(event, 'modelProvider') && event.modelProvider !== 'openai')) {
    throw unverifiedRoute();
  }
  if (Object.hasOwn(event, 'serviceTier') && !verifyServiceTierValue(event.serviceTier, serviceTier)) {
    throw unverifiedRoute('Codex 返回的 Fast 档位与请求不一致。');
  }
  if (Object.hasOwn(event, 'serviceTierForTurn') && !verifyServiceTierValue(event.serviceTierForTurn, serviceTier)) {
    throw unverifiedRoute('Codex 返回的每轮档位与请求不一致。');
  }
  if (reasoningEffort && Object.hasOwn(event, 'reasoningEffort') &&
      event.reasoningEffort != null && event.reasoningEffort !== reasoningEffort) {
    throw unverifiedRoute('Codex 返回的思考强度与请求不一致。');
  }
  if (reasoningEffort && Object.hasOwn(event, 'effort') &&
      event.effort != null && event.effort !== reasoningEffort) {
    throw unverifiedRoute('Codex 返回的思考强度与请求不一致。');
  }
}

async function runPrivateTurn(
  config: CodexConfig, requestId: string, input: string, env: NodeJS.ProcessEnv, format: ModelWireFormat,
  cwd: string, signal: AbortSignal, imageMode: ModelImageMode | undefined,
  attachments: readonly { type: 'localImage'; path: string; detail: 'auto' }[],
  query: ModelQueryMode | undefined, model: string, verifyCatalog: boolean, checkCatalogCapabilities: boolean,
  water: ModelWaterContext | undefined,
  teleport: ModelTeleportContext | undefined, surface: ModelSurfaceContext | undefined,
  fireWeather: ModelFireWeatherContext | undefined,
  serviceTier: ModelServiceTier,
  reasoningEffort?: ModelReasoningEffort,
  onTurnDispatch?: (threadId?: string) => void | Promise<void>,
  onPlanStage?: (event: ModelPlanStageEvent) => void,
  onCoarsePlan?: (plan: LggPlan) => void,
  onModuleReady?: (module: LggModule) => void,
  onProgress?: (progress: PlanTaskProgress) => void,
  watchdog?: BoundedProgressDeadline,
  warmPool?: CodexWarmPool,
  replayEntries?: readonly CodexWireLogEntry[],
  sceneContext?: ModelSceneContext,
): Promise<CodexPlanReceipt> {
  const { instructions, outputSchema } = codexPlanningFormat(format, imageMode, query, water, teleport, surface, fireWeather, input);
  const userText = input || '仅分析这些参考图的构图、布局和可见细节。';
  const edit = typeof format === 'object' && !imageMode && query !== 'only';
  const playerText = fireWeather
    ? JSON.stringify({ playerRequest: userText, fireWeatherContext: fireWeather })
    : surface
      ? JSON.stringify({ playerRequest: surfacePlayerRequest(input), surfaceContext: surface })
      : edit || water || teleport || sceneContext
        ? JSON.stringify({
            playerRequest: userText,
            ...(edit ? { editContext: format.editContext } : {}),
            ...(water ? { waterContext: water } : {}),
            ...(sceneContext ? { sceneContext } : {}),
            ...(teleport ? { teleportContext: { targets: teleport.targets } } : {}),
          })
        : userText;

  let completedModules = 0;
  let totalModules: number | undefined;
  const emitStage = (event: ModelPlanStageEvent) => {
    if (!onPlanStage || signal.aborted) return;
    try { onPlanStage(event); } catch {}
  };
  const reportProgress = (phase: PlanTaskProgress['phase'], emit = true) => {
    watchdog?.touchProgress();
    if (!emit || !onProgress || signal.aborted) return;
    try {
      onProgress({
        requestId,
        phase,
        completedModules,
        ...(totalModules !== undefined && { totalModules }),
        elapsedMs: Math.max(0, Math.round(performance.now() - (watchdog?.startedAtMs ?? performance.now()))),
        idleTimeoutMs: watchdog?.idleTimeoutMs ?? DEFAULT_IDLE_PROGRESS_TIMEOUT_MS,
        maxTotalTimeoutMs: watchdog?.maxTotalTimeoutMs ?? DEFAULT_MAX_TOTAL_TIMEOUT_MS,
      });
    } catch {}
  };

  return withCodexProtocol(config, env, cwd, signal, async ({ mode, rpc, read, captureEvents }) => {
    reportProgress('initializing', false);
    let effort: ModelReasoningEffort | undefined = reasoningEffort ?? 'low';
    if (checkCatalogCapabilities) {
      const activePool = warmPool ?? defaultCodexWarmPool;
      const catalogCacheKey = `${poolKeyFor(config)}\0${Number(config.useSubscriptionCatalog)}`;
      let selected = mode !== 'replay' && model === config.model
        ? activePool._readCachedModel?.(catalogCacheKey, model)
        : undefined;
      if (!selected) {
        const models = await readCodexModels(rpc, new Set([model]));
        if (mode !== 'replay' && models.size > 0) {
          activePool._writeCachedModels?.(catalogCacheKey, models);
        }
        selected = models.get(model);
      }
      if (verifyCatalog && (!selected?.supportsText || (!config.useSubscriptionCatalog && !selected.supportsLowEffort))) {
        throw unavailableModel();
      }
      if (reasoningEffort && !selected?.supportedReasoningEfforts?.includes(reasoningEffort)) {
        throw new PlanningError('MODEL_PLAN_REASONING_UNSUPPORTED', 422, '所选模型不支持这个思考强度。');
      }
      if (!reasoningEffort && selected?.supportsLowEffort === false) effort = undefined;
      if (serviceTier === 'priority' && !selected?.supportsFast) {
        throw new PlanningError('MODEL_PLAN_FAST_UNSUPPORTED', 422, '当前模型不支持 Fast。');
      }
      if (imageMode && (selected?.supportsImages === false || (verifyCatalog && selected?.supportsImages !== true))) {
        throw new PlanningError('MODEL_PLAN_IMAGE_UNSUPPORTED', 422, '当前模型不支持参考图，请更换模型或清空参考图。');
      }
    }

    const started = await rpc('thread/start', {
      cwd, model, modelProvider: 'openai', allowProviderModelFallback: false, sandbox: 'read-only',
      approvalPolicy: 'never', ephemeral: true, developerInstructions: instructions, serviceTier,
    });
    if (started.model !== model || started.modelProvider !== 'openai') throw unverifiedRoute();
    if (!verifyServiceTierValue(started.serviceTier, serviceTier)) {
      throw unverifiedRoute('Codex 返回的 Fast 档位与请求不一致。');
    }
    const sandbox = started.sandbox;
    if (!isRecord(sandbox) || sandbox.type !== 'readOnly' || sandbox.networkAccess !== false ||
        started.approvalPolicy !== 'never' || started.cwd !== cwd || !isRecord(started.thread) ||
        started.thread.ephemeral !== true || typeof started.thread.id !== 'string' || !started.thread.id) {
      throw providerFailed();
    }

    const verifiedThreadServiceTier: ModelServiceTier | undefined =
      started.serviceTier === 'priority' || started.serviceTier === 'default' ? started.serviceTier : undefined;
    const threadId = started.thread.id;
    watchdog?.touchProgress();
    if (onTurnDispatch) {
      await onTurnDispatch(threadId);
      signal.throwIfAborted();
    }
    const turnEvents = captureEvents();
    const { turn } = await rpc('turn/start', {
      threadId, clientUserMessageId: requestId, model, serviceTierForTurn: serviceTier,
      effort, outputSchema, input: [{ type: 'text', text: playerText, text_elements: [] }, ...attachments],
    });
    if (!isRecord(turn) || typeof turn.id !== 'string' || !turn.id) throw providerFailed();
    verifyTurnRoute(turn, model, serviceTier, reasoningEffort);
    let verifiedTurnServiceTier = readEchoedServiceTier(turn);
    const turnId = turn.id;
    emitStage({
      stage: 'turn-started',
      model: started.model,
      ...(started.serviceTier === 'priority' && { serviceTier: 'priority' as const }),
      ...(reasoningEffort && { requestedReasoningEffort: reasoningEffort }),
    });
    reportProgress('initializing', true);
    let output: string | undefined;
    let deltaBuffer = '';
    let reasoningEmitted = false;
    let draftingEmitted = false;
    let lastDeltaProgressAtMs = performance.now();
    const allowTemplatePreview = !imageMode && query !== 'only' && !teleport && !surface && !fireWeather;
    const streamParser = (onCoarsePlan || onModuleReady || onProgress) && format !== false
      ? createStructureStreamParser({
          allowTemplatePreview,
          expandTemplate: expandStructureTemplate,
          allowedMaterials: defaultAllowedStreamMaterials,
          onCoarsePlan(plan) {
            totalModules = plan.modules.length;
            reportProgress('coarse-ready', true);
            onCoarsePlan?.(plan);
          },
          onModuleReady(mod) {
            completedModules++;
            reportProgress('modules-streaming', true);
            onModuleReady?.(mod);
          },
        })
      : undefined;
    let cursor = 0;

    for (;;) {
      const packet = cursor < turnEvents.length ? turnEvents[cursor++]! : await read();
      const { method, params } = packet;
      if (!isRecord(params) || params.threadId !== threadId) continue;
      if (method === 'model/rerouted' && params.turnId === turnId) throw unverifiedRoute();
      if (typeof method === 'string' && method.startsWith('item/reasoning/') && params.turnId === turnId) {
        watchdog?.touchProgress();
        const now = performance.now();
        if (!reasoningEmitted) {
          reasoningEmitted = true;
          emitStage({ stage: 'reasoning' });
          reportProgress('reasoning', true);
          lastDeltaProgressAtMs = now;
        } else if (!draftingEmitted && now - lastDeltaProgressAtMs >= 4_000) {
          lastDeltaProgressAtMs = now;
          reportProgress('reasoning', true);
        }
      }
      if (method === 'item/agentMessage/delta' && params.turnId === turnId && typeof params.delta === 'string') {
        if (params.delta.length > 0) {
          deltaBuffer += params.delta;
          watchdog?.touchProgress();
          const now = performance.now();
          if (!draftingEmitted) {
            draftingEmitted = true;
            emitStage({ stage: 'drafting' });
            reportProgress('drafting', true);
            lastDeltaProgressAtMs = now;
            signal.throwIfAborted();
          } else if (now - lastDeltaProgressAtMs >= 4_000) {
            lastDeltaProgressAtMs = now;
            reportProgress(totalModules !== undefined ? 'modules-streaming' : 'drafting', true);
          }
          if (streamParser) {
            streamParser.push(params.delta);
            signal.throwIfAborted();
          }
        }
      }
      if ((method === 'item/started' || method === 'item/completed') && params.turnId === turnId) {
        if (!isRecord(params.item)) throw providerFailed();
        const { type, text, phase } = params.item;
        if (type !== 'agentMessage' && type !== 'reasoning' && type !== 'userMessage') throw providerFailed();
        if (method === 'item/started' && type === 'reasoning' && !reasoningEmitted) {
          reasoningEmitted = true;
          emitStage({ stage: 'reasoning' });
          reportProgress('reasoning', true);
        }
        if (method === 'item/completed' && type === 'agentMessage' &&
            (phase === null || phase === undefined || phase === 'final_answer') && typeof text === 'string') {
          output = text;
          reportProgress('finalizing', true);
        }
      }
      if (method === 'turn/completed' && isRecord(params.turn) && params.turn.id === turnId) {
        verifyTurnRoute(params.turn, model, serviceTier, reasoningEffort);
        verifiedTurnServiceTier = readEchoedServiceTier(params.turn) ?? verifiedTurnServiceTier;
        const finalOutput = output ?? (params.turn.status === 'completed' && deltaBuffer.trim().length > 0 ? deltaBuffer : undefined);
        if (params.turn.status !== 'completed' || finalOutput === undefined) throw providerFailed();
        const result = parseModelOutput(finalOutput, format, imageMode, query, water, teleport, surface, fireWeather);
        if (!result) {
          throw new PlanningError('MODEL_PLAN_INVALID_OUTPUT', 502, 'Codex 返回的规划无法通过游戏校验。');
        }
        return {
          route: {
            kind: 'codex',
            provider: 'openai',
            model: started.model,
            threadId,
            turnId,
            ...(started.serviceTier === 'priority' && { serviceTier: 'priority' as const }),
            ...(reasoningEffort && { requestedReasoningEffort: reasoningEffort }),
          },
          result,
          rawOutput: finalOutput,
          ...(verifiedThreadServiceTier && { verifiedThreadServiceTier }),
          ...(verifiedTurnServiceTier && { verifiedTurnServiceTier }),
          connectionMode: mode,
        };
      }
    }
  }, () => watchdog?.touchProgress(), {
    requestId,
    allowWarm: attachments.length === 0,
    warmPool,
    replayEntries,
  });
}

/** A4: Offline deterministic replay of a recorded JSONL wire log (0 spawned processes, 0 paid calls). */
export async function replayCodexWireLog(
  wireLogPathOrEntries: string | readonly CodexWireLogEntry[],
  config: CodexConfig,
  requestId: string,
  input: string,
  format: ModelWireFormat = true,
  options?: Omit<RunCodexPlanOptions, 'replayEntries'>,
): Promise<CodexPlanReceipt> {
  const replayEntries = typeof wireLogPathOrEntries === 'string'
    ? loadCodexWireLog(wireLogPathOrEntries)
    : wireLogPathOrEntries;
  return runCodexPlan(
    config,
    requestId,
    input,
    process.env,
    format,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    { ...options, replayEntries },
  );
}
