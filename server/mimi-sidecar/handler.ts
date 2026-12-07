import { createHash, randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { LggModule, LggPlan } from '../../src/contracts/command.ts';
import type {
  ModelCatalogStatus, ModelFireWeatherContext, ModelReasoningEffort, ModelSceneContext, ModelServiceTier, ModelSurfaceContext, ModelTeleportContext, ModelWaterContext,
} from '../../src/contracts/services/planner.ts';
import { fireWeatherAuthorizationFailure, readModelFireWeatherContext } from '../../src/command/planner/fire-weather-candidate.ts';
import {
  isModelId, isModelImageMode, isModelQueryMode, isModelReasoningEffort, isModelServiceTier, isRecord, readModelSceneContext, readModelWireFormat, type ModelImageMode,
  type ModelPlanResponse, type ModelPlanStatus, type ModelQueryMode, type ModelResult, type ModelRoute, type ModelWireFormat,
} from '../../src/command/planner/protocol.ts';
import { maxReferenceImageBytes, maxReferenceImages } from '../../src/command/planner/reference-images.ts';
import type { ModelPlanStageEvent } from '../../src/command/planner/structure-stream.ts';
import { maxSurfaceRequestCharacters, readModelSurfaceContext, surfaceAuthorizationFailure } from '../../src/command/planner/surface-candidate.ts';
import { readModelTeleportContext, teleportAuthorizationFailure } from '../../src/command/planner/teleport-candidate.ts';
import { readModelWaterContext } from '../../src/command/planner/water-candidate.ts';
import { readCodexConfig, type CodexConfig } from './config.ts';
import {
  createCodexWarmPool, runCodexCatalog, runCodexPlan,
  type CodexProgressWatchdogOptions, type CodexWarmPool, type PlanTaskProgress,
} from './codex.ts';
import { unapprovedModel } from './catalog.ts';
import { planCancelled, PlanningError } from './errors.ts';
import {
  assertValidBudgetLimit,
  assertValidLedgerPath,
  awaitLedgerSlot,
  markLedgerTurnDispatched,
  readLedgerConfig,
  releaseLedgerCall,
  settleLedgerCall,
  waitForExistingLedgerRequest,
  type LedgerConfig,
  type LedgerReservation,
} from './ledger.ts';
import { readReferenceImages, type ReferenceImage } from './reference-images.ts';

const MAX_REQUEST_BYTES = 4_096;
const MAX_WORLD_ACTION_REQUEST_BYTES = 24_576;
const MAX_IMAGE_REQUEST_BYTES = maxReferenceImages * maxReferenceImageBytes + 16_384;
const DEFAULT_DETACH_GRACE_MS = 15_000;
const MAX_TASK_PROGRESS_EVENTS = 64;
const requestIdPattern = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/;
const requestFields = new Set([
  'requestId', 'input', 'accepts', 'editContext', 'imageMode', 'query', 'model',
  'serviceTier', 'reasoningEffort', 'water', 'teleport', 'surface', 'fireWeather', 'sceneContext',
]);

interface PlanRequest {
  requestId: string;
  input: string;
  format: ModelWireFormat;
  formatKey: string;
  query?: ModelQueryMode;
  model?: string;
  serviceTier?: ModelServiceTier;
  reasoningEffort?: ModelReasoningEffort;
  water?: ModelWaterContext;
  sceneContext?: ModelSceneContext;
  teleport?: ModelTeleportContext;
  surface?: ModelSurfaceContext;
  fireWeather?: ModelFireWeatherContext;
  image?: { readonly mode: ModelImageMode; readonly references: readonly ReferenceImage[] };
}

export interface ModelPlanRunOptions {
  readonly serviceTier?: ModelServiceTier;
  readonly reasoningEffort?: ModelReasoningEffort;
  readonly sceneContext?: ModelSceneContext;
  readonly onTurnDispatch?: (threadId?: string) => void | Promise<void>;
  readonly onPlanStage?: (event: ModelPlanStageEvent) => void;
  readonly onCoarsePlan?: (plan: LggPlan) => void;
  readonly onModuleReady?: (module: LggModule) => void;
  readonly onProgress?: (progress: PlanTaskProgress) => void;
  readonly watchdogOptions?: CodexProgressWatchdogOptions;
  readonly warmPool?: CodexWarmPool;
}

export interface ModelPlanReceipt {
  readonly route: ModelRoute;
  readonly result: ModelResult;
  readonly rawOutput: string;
  readonly verifiedThreadServiceTier?: ModelServiceTier;
  readonly verifiedTurnServiceTier?: ModelServiceTier;
}

export type RunModelPlanFn = (
  config: CodexConfig,
  requestId: string,
  input: string,
  env: NodeJS.ProcessEnv,
  format: ModelWireFormat,
  cancellation: AbortSignal,
  image: PlanRequest['image'],
  query: ModelQueryMode | undefined,
  selectedModel: string | undefined,
  water: ModelWaterContext | undefined,
  teleport: ModelTeleportContext | undefined,
  surface: ModelSurfaceContext | undefined,
  fireWeather: ModelFireWeatherContext | undefined,
  runOptions?: ModelPlanRunOptions,
) => Promise<ModelPlanReceipt>;

export interface ModelPlanHandlerDependencies {
  readonly readConfig?: typeof readCodexConfig;
  readonly readLedgerConfig?: typeof readLedgerConfig;
  readonly runPlan?: RunModelPlanFn;
  readonly runCatalog?: typeof runCodexCatalog;
}

export interface ModelPlanHandlerOptions extends ModelPlanHandlerDependencies, CodexProgressWatchdogOptions {
  readonly detachGraceMs?: number;
  readonly warmPool?: CodexWarmPool;
}

interface Reply {
  status: number;
  body: ModelPlanResponse;
}

type StreamedTaskEvent =
  | { readonly seq: number; readonly requestId: string; readonly taskId: string; readonly kind: 'plan-stage'; readonly event: ModelPlanStageEvent }
  | { readonly seq: number; readonly requestId: string; readonly taskId: string; readonly kind: 'task-progress'; readonly progress: PlanTaskProgress; readonly resumable: true }
  | { readonly seq: number; readonly requestId: string; readonly taskId: string; readonly kind: 'coarse-plan'; readonly plan: LggPlan }
  | { readonly seq: number; readonly requestId: string; readonly taskId: string; readonly kind: 'module-ready'; readonly module: LggModule };

interface SharedPlan {
  readonly requestId: string;
  readonly taskId: string;
  readonly input: string;
  readonly model: string;
  readonly formatKey: string;
  readonly controller: AbortController;
  reply: Promise<Reply>;
  coarsePlan?: LggPlan;
  readonly readyModuleIds: Set<string>;
  stageCount: number;
  progressCount: number;
  nextSeq: number;
  finalSeq?: number;
  readonly events: StreamedTaskEvent[];
  readonly eventListeners: Set<(event: StreamedTaskEvent) => void>;
  readers: number;
  settled: boolean;
  resumable: boolean;
  explicitlyCancelled: boolean;
  detachTimer?: ReturnType<typeof setTimeout>;
}

function send(res: ServerResponse, status: number, body: object): void {
  if (res.destroyed) return;
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  }).end(JSON.stringify(body));
}

function clearDetachTimer(call: SharedPlan): void {
  if (call.detachTimer !== undefined) {
    clearTimeout(call.detachTimer);
    call.detachTimer = undefined;
  }
}

async function deliverPlan(
  res: ServerResponse,
  call: SharedPlan,
  streamNdjson: boolean,
  resumable: boolean,
  afterSeq: number,
  detachGraceMs: number,
): Promise<void> {
  if (resumable) call.resumable = true;
  clearDetachTimer(call);
  call.readers++;
  let attached = true;
  let eventListener: ((event: StreamedTaskEvent) => void) | undefined;
  let resolveClosed!: () => void;
  const closed = new Promise<void>(resolve => { resolveClosed = resolve; });
  function detach() {
    if (!attached) return;
    attached = false;
    if (eventListener) call.eventListeners.delete(eventListener);
    call.readers--;
    resolveClosed();
    if (call.readers === 0 && !call.settled) {
      if (!call.resumable || call.explicitlyCancelled || detachGraceMs <= 0) {
        call.controller.abort();
      } else {
        clearDetachTimer(call);
        const timer = setTimeout(() => {
          if (call.detachTimer === timer) call.detachTimer = undefined;
          if (call.readers === 0 && !call.settled) call.controller.abort();
        }, detachGraceMs);
        timer.unref?.();
        call.detachTimer = timer;
      }
    }
  }
  res.once('close', detach);
  try {
    if (!streamNdjson) {
      const { status, body } = await call.reply;
      send(res, status, body);
      return;
    }
    if (!res.destroyed) {
      res.writeHead(200, {
        'Content-Type': 'application/x-ndjson; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Accel-Buffering': 'no',
      });
    }
    let lastSentSeq = afterSeq;
    const writeChunk = (payload: object) => {
      if (!res.destroyed) res.write(JSON.stringify(payload) + '\n');
    };
    const writeEvent = (event: StreamedTaskEvent) => {
      if (res.destroyed || event.seq <= lastSentSeq) return;
      lastSentSeq = event.seq;
      writeChunk(event);
    };
    for (const event of call.events) {
      writeEvent(event);
    }
    if (!call.settled && !res.destroyed) {
      eventListener = writeEvent;
      call.eventListeners.add(eventListener);
    }
    const settledReply = res.destroyed
      ? undefined
      : await Promise.race([call.reply, closed.then(() => undefined)]);
    if (eventListener) {
      call.eventListeners.delete(eventListener);
      eventListener = undefined;
    }
    if (!settledReply || res.destroyed) return;
    for (const event of call.events) {
      writeEvent(event);
    }
    const finalSeq = call.finalSeq ?? (call.finalSeq = ++call.nextSeq);
    writeChunk({
      kind: 'final',
      seq: finalSeq,
      requestId: call.requestId,
      taskId: call.taskId,
      status: settledReply.status,
      body: settledReply.body,
    });
    if (!res.destroyed) res.end();
  } finally {
    res.off('close', detach);
    detach();
  }
}

function replyError(error: unknown, requestId?: string): Reply {
  const fault = error instanceof PlanningError ? error :
    new PlanningError('MODEL_PLAN_PROVIDER_FAILED', 502, 'Codex 未完成本次规划。');
  return {
    status: fault.status,
    body: { ok: false, requestId, code: fault.code, message: fault.message },
  };
}

function invalidRequest() {
  return new PlanningError('MODEL_PLAN_INVALID_REQUEST', 400, '规划请求格式不正确。');
}

function requestTooLarge() {
  return new PlanningError('MODEL_PLAN_INVALID_REQUEST', 413, '规划请求太长。');
}

async function readRequestBytes(req: IncomingMessage, limit: number): Promise<Buffer<ArrayBuffer>> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false }) as AsyncIterable<Buffer>) {
    total += chunk.length;
    if (total > limit) throw requestTooLarge();
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function readPlanRequest(req: IncomingMessage): Promise<PlanRequest> {
  const contentType = req.headers['content-type'] ?? '';
  const type = contentType.split(';', 1)[0]!.trim().toLowerCase();
  const multipart = type === 'multipart/form-data';
  if (!multipart && type !== 'application/json') {
    throw new PlanningError('MODEL_PLAN_INVALID_REQUEST', 415, '请发送 JSON 或参考图规划请求。');
  }
  const bytes = await readRequestBytes(req, multipart ? MAX_IMAGE_REQUEST_BYTES : MAX_WORLD_ACTION_REQUEST_BYTES);
  let text: string;
  let parts: readonly FormDataEntryValue[] = [];
  if (multipart) {
    let form: FormData;
    try {
      const body = new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      form = await new Response(body, { headers: { 'Content-Type': contentType } }).formData();
    } catch {
      throw invalidRequest();
    }
    const plans = form.getAll('plan');
    if (plans.length !== 1 || typeof plans[0] !== 'string' || Buffer.byteLength(plans[0]) > MAX_REQUEST_BYTES ||
        !Array.from(form.keys()).every(key => key === 'plan' || key === 'reference')) throw invalidRequest();
    text = plans[0];
    parts = form.getAll('reference');
  } else {
    text = bytes.toString('utf8');
  }
  let data: unknown;
  try { data = JSON.parse(text); } catch {
    throw !multipart && bytes.length > MAX_REQUEST_BYTES ? requestTooLarge() : invalidRequest();
  }
  if (!multipart && bytes.length > MAX_REQUEST_BYTES && (!isRecord(data) ||
      (data.water === undefined && data.teleport === undefined && data.surface === undefined &&
       data.fireWeather === undefined && data.sceneContext === undefined))) {
    throw requestTooLarge();
  }
  if (!isRecord(data) || Object.keys(data).some(key => !requestFields.has(key)) ||
      typeof data.requestId !== 'string' || !requestIdPattern.test(data.requestId) ||
      typeof data.input !== 'string' || data.input.length > maxSurfaceRequestCharacters) throw invalidRequest();
  const { requestId, imageMode, query, model, serviceTier, reasoningEffort } = data;
  const input = data.input.trim();
  const format = readModelWireFormat(data.accepts, data.editContext);
  const water = data.water === undefined ? undefined : readModelWaterContext(data.water);
  const sceneContext = data.sceneContext === undefined ? undefined : readModelSceneContext(data.sceneContext);
  const teleport = data.teleport === undefined ? undefined : readModelTeleportContext(data.teleport, input);
  const surface = readModelSurfaceContext(data.surface, input);
  const fireWeather = readModelFireWeatherContext(data.fireWeather, input);
  if ((data.fireWeather !== undefined && !fireWeather) || (fireWeather && (multipart || query === 'only' ||
      data.water !== undefined || data.teleport !== undefined || data.surface !== undefined || data.editContext !== undefined))) {
    throw new PlanningError(fireWeatherAuthorizationFailure.code, 400, fireWeatherAuthorizationFailure.message);
  }
  if ((data.surface !== undefined && !surface) || (surface && (multipart || query === 'only' || data.water !== undefined ||
      data.teleport !== undefined || data.editContext !== undefined))) {
    throw new PlanningError(surfaceAuthorizationFailure.code, 400, surfaceAuthorizationFailure.message);
  }
  if (data.teleport !== undefined && (!teleport || multipart || query === 'only')) {
    throw new PlanningError(teleportAuthorizationFailure.code, 400, teleportAuthorizationFailure.message);
  }
  if (format === undefined || (!input && imageMode !== 'analyze') || (!surface && data.input.length > 140) ||
      (query !== undefined && (!isModelQueryMode(query) || multipart)) ||
      (model !== undefined && !isModelId(model)) ||
      (serviceTier !== undefined && !isModelServiceTier(serviceTier)) ||
      (reasoningEffort !== undefined && !isModelReasoningEffort(reasoningEffort)) ||
      (data.water !== undefined && (!water || multipart || query === 'only')) ||
      (data.sceneContext !== undefined && (!sceneContext || query === 'only'))) throw invalidRequest();
  if (!multipart) {
    if (imageMode !== undefined) throw invalidRequest();
    return { requestId, input, format, query, model, serviceTier, reasoningEffort, water, sceneContext, teleport, surface, fireWeather,
      formatKey: JSON.stringify({ format, query, serviceTier, reasoningEffort, water, sceneContext, teleport, surface, fireWeather }) };
  }
  if (!isModelImageMode(imageMode) || (imageMode === 'author' && format === false)) throw invalidRequest();
  const references = await readReferenceImages(parts);
  const formatKey = JSON.stringify({ format, imageMode, serviceTier, reasoningEffort, references: references.map(({ mime, digest }) => [mime, digest]) });
  return { requestId, input, format, formatKey, model, serviceTier, reasoningEffort, image: { mode: imageMode, references } };
}

async function readCancelRequestId(req: IncomingMessage): Promise<string> {
  const contentType = req.headers['content-type'] ?? '';
  const type = contentType.split(';', 1)[0]!.trim().toLowerCase();
  if (type !== 'application/json') throw invalidRequest();
  const bytes = await readRequestBytes(req, MAX_REQUEST_BYTES);
  let data: unknown;
  try { data = JSON.parse(bytes.toString('utf8')); } catch { throw invalidRequest(); }
  if (!isRecord(data) || Object.keys(data).length !== 1 || typeof data.requestId !== 'string' ||
      !requestIdPattern.test(data.requestId)) {
    throw invalidRequest();
  }
  return data.requestId;
}

function readAfterSeqHeader(req: IncomingMessage): number {
  const raw = req.headers['x-elsewhere-after-seq'];
  if (raw === undefined) return 0;
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (typeof value !== 'string' || !/^\d{1,6}$/.test(value)) throw invalidRequest();
  return Number(value);
}

export function createModelPlanHandler(
  env: NodeJS.ProcessEnv = process.env,
  options: ModelPlanHandlerOptions = {},
) {
  const loadConfig = options.readConfig ?? readCodexConfig;
  const loadLedgerConfig = options.readLedgerConfig ?? readLedgerConfig;
  const runPlan: RunModelPlanFn = options.runPlan ?? runCodexPlan;
  const runCatalog = options.runCatalog ?? runCodexCatalog;
  const ownedWarmPool = options.warmPool ? undefined : createCodexWarmPool();
  const warmPool = options.warmPool ?? ownedWarmPool!;
  const detachGraceMs = options.detachGraceMs ?? DEFAULT_DETACH_GRACE_MS;
  const watchdogOptions: CodexProgressWatchdogOptions | undefined =
    options.idleTimeoutMs !== undefined || options.maxTotalTimeoutMs !== undefined
      ? { idleTimeoutMs: options.idleTimeoutMs, maxTotalTimeoutMs: options.maxTotalTimeoutMs }
      : undefined;

  let config: CodexConfig | undefined;
  let ledgerConfig: LedgerConfig | undefined;
  let readiness: ModelPlanStatus;
  let configError: unknown;
  try {
    config = loadConfig(env);
    ledgerConfig = loadLedgerConfig(env, config.identityDirectory);
    assertValidLedgerPath(ledgerConfig.ledgerPath);
    assertValidBudgetLimit(ledgerConfig.ledgerBudgetLimit);
    readiness = { configured: true, model: config.model, provider: 'openai' };
  } catch (error) {
    config = undefined;
    ledgerConfig = undefined;
    configError = error;
    readiness = { configured: false, code: error instanceof PlanningError ? error.code : 'MODEL_PLAN_BAD_CONFIG' };
  }

  let launched = 0;
  let active = false;
  const calls = new Map<string, SharedPlan>();
  let catalog: { expires: number; result: Promise<{ status: number; body: ModelCatalogStatus }> } | undefined;

  async function readCatalog() {
    if (!config) {
      const fault = configError instanceof PlanningError ? configError :
        new PlanningError('MODEL_PLAN_BAD_CONFIG', 503, '真实模型配置无效。');
      return { status: fault.status, body: { ok: false as const, code: fault.code, message: fault.message } };
    }
    if (catalog && catalog.expires > performance.now()) return catalog.result;
    const next = { expires: Infinity, result: (options.runCatalog
      ? runCatalog(config, env)
      : runCodexCatalog(config, env, { warmPool })
    ).then(body => ({ status: 200, body }), error => {
      const fault = error instanceof PlanningError ? error :
        new PlanningError('MODEL_PLAN_CATALOG_UNAVAILABLE', 503, '无法读取当前 Codex 模型目录。');
      return { status: fault.status, body: { ok: false as const, code: fault.code, message: fault.message } };
    }) };
    catalog = next;
    const reply = await next.result;
    next.expires = performance.now() + (reply.body.ok ? 120_000 : 3_000);
    return reply;
  }

  const attachedServers = new WeakSet<object>();
  const handler = async (req: IncomingMessage, res: ServerResponse): Promise<boolean> => {
    const server = (req.socket as { server?: { once?: (event: string, listener: () => void) => void } } | null)?.server;
    if (ownedWarmPool && server && typeof server.once === 'function' && !attachedServers.has(server)) {
      attachedServers.add(server);
      server.once('close', () => {
        for (const call of calls.values()) {
          clearDetachTimer(call);
          if (!call.settled) call.controller.abort();
        }
        void ownedWarmPool.close();
      });
    }
    const [pathname, params] = (req.url ?? '').split('?', 2);
    if (pathname !== '/api/model-plan' && pathname !== '/api/model-plan/status' && pathname !== '/api/model-plan/cancel') {
      return false;
    }
    if (pathname === '/api/model-plan/status' && req.method === 'GET') {
      if (params === 'models=1') {
        const reply = await readCatalog();
        send(res, reply.status, reply.body);
      } else {
        send(res, 200, readiness);
      }
      return true;
    }

    if (pathname === '/api/model-plan/cancel') {
      let cancelRequestId: string | undefined;
      try {
        if (req.method !== 'POST') {
          throw new PlanningError('MODEL_PLAN_INVALID_REQUEST', 405, '该取消地址不支持此方法。');
        }
        cancelRequestId = await readCancelRequestId(req);
        const call = calls.get(cancelRequestId);
        if (call && !call.settled) {
          const alreadyCancelled = call.explicitlyCancelled;
          clearDetachTimer(call);
          call.explicitlyCancelled = true;
          call.controller.abort();
          await call.reply;
          send(res, 200, { ok: true, requestId: cancelRequestId, taskId: call.taskId, cancelled: !alreadyCancelled });
        } else {
          send(res, 200, { ok: true, requestId: cancelRequestId, ...(call && { taskId: call.taskId }), cancelled: false });
        }
      } catch (error) {
        const { status, body } = replyError(error, cancelRequestId);
        req.resume();
        send(res, status, body);
      }
      return true;
    }

    let requestId: string | undefined;
    try {
      if (req.method !== 'POST' || pathname !== '/api/model-plan') {
        throw new PlanningError('MODEL_PLAN_INVALID_REQUEST', 405, '该规划地址不支持此方法。');
      }
      const afterSeq = readAfterSeqHeader(req);
      const streamNdjson = Boolean(req.headers.accept?.includes('application/x-ndjson'));
      const resumable = streamNdjson && req.headers['x-elsewhere-task-resume'] === '1';
      const plan = await readPlanRequest(req);
      if (res.destroyed || req.socket.destroyed) return true;
      requestId = plan.requestId;
      if (!config || !ledgerConfig) throw configError ?? new PlanningError('MODEL_PLAN_LEDGER_ERROR', 503, '持久账本未配置。');
      const model = plan.model ?? config.model;

      let call = calls.get(requestId);
      if (call && (call.input !== plan.input || call.formatKey !== plan.formatKey || call.model !== model)) {
        throw new PlanningError('MODEL_PLAN_REQUEST_CONFLICT', 409, '该请求编号已用于另一条指令。');
      }
      if (!call) {
        if (!config.useSubscriptionCatalog && !config.approvedModels.has(model)) throw unapprovedModel();
        if (active) throw new PlanningError('MODEL_PLAN_BUSY', 503, '正在处理另一条真实模型指令。');
        const id = plan.requestId;
        const taskId = `task-${randomUUID()}`;
        const activeConfig = config;
        const activeLedger = ledgerConfig;
        const useOwnerDefaults = model === activeConfig.model;
        const effectiveServiceTier: ModelServiceTier =
          plan.serviceTier ?? (useOwnerDefaults ? activeConfig.defaultServiceTier : undefined) ?? 'default';
        const effectiveReasoningEffort: ModelReasoningEffort | undefined =
          plan.reasoningEffort ?? (useOwnerDefaults ? activeConfig.defaultReasoningEffort : undefined);
        const requestFingerprint = createHash('sha256')
          .update(JSON.stringify({ input: plan.input, model, formatKey: plan.formatKey }))
          .digest('hex');

        active = true;
        const controller = new AbortController();
        const readyModuleIds = new Set<string>();
        const events: StreamedTaskEvent[] = [];
        const eventListeners = new Set<(event: StreamedTaskEvent) => void>();
        let shouldRetainCall = false;

        const recordEvent = (
          entry: SharedPlan,
          payload:
            | { readonly kind: 'plan-stage'; readonly event: ModelPlanStageEvent }
            | { readonly kind: 'task-progress'; readonly progress: PlanTaskProgress; readonly resumable: true }
            | { readonly kind: 'coarse-plan'; readonly plan: LggPlan }
            | { readonly kind: 'module-ready'; readonly module: LggModule },
        ) => {
          if (entry.settled || controller.signal.aborted) return;
          const stamped: StreamedTaskEvent = {
            ...payload,
            seq: ++entry.nextSeq,
            requestId: id,
            taskId,
          };
          events.push(stamped);
          for (const fn of eventListeners) {
            try { fn(stamped); } catch {}
          }
        };

        const runSharedPlan = async (entry: SharedPlan): Promise<Reply> => {
          let ledgerReservation: LedgerReservation | undefined;
          let turnDispatched = false;
          try {
            assertValidLedgerPath(activeLedger.ledgerPath);
            assertValidBudgetLimit(activeLedger.ledgerBudgetLimit);

            const existing = await waitForExistingLedgerRequest(
              activeLedger.ledgerPath,
              activeLedger.ledgerBudgetLimit,
              id,
              requestFingerprint,
              controller.signal,
            );
            if (existing.kind === 'replay') {
              shouldRetainCall = true;
              return {
                status: 200,
                body: {
                  ok: true,
                  requestId: id,
                  route: existing.cachedReceipt.route,
                  result: existing.cachedReceipt.result,
                  rawOutput: existing.cachedReceipt.rawOutput,
                },
              };
            }
            if (existing.kind === 'failed-terminal') {
              shouldRetainCall = true;
              throw new PlanningError(
                existing.errorCode ?? (existing.outcome === 'cancelled' ? 'MODEL_PLAN_CANCELLED' : 'MODEL_PLAN_PROVIDER_FAILED'),
                existing.errorStatus ?? (existing.outcome === 'cancelled' ? 409 : 502),
                existing.errorMessage ?? '该请求在持久账本中已终结失败，已拒绝重复开启真实回合。',
              );
            }

            if (launched >= activeConfig.requestLimit) {
              throw new PlanningError('MODEL_PLAN_BUDGET_EXHAUSTED', 429, '本次运行的真实模型请求上限已用完。');
            }

            const acquired = await awaitLedgerSlot(
              activeLedger.ledgerPath,
              activeLedger.ledgerBudgetLimit,
              {
                requestId: id,
                requestFingerprint,
                model,
                requestedServiceTier: effectiveServiceTier,
                ...(effectiveReasoningEffort ? { requestedReasoningEffort: effectiveReasoningEffort } : {}),
              },
              controller.signal,
            );
            if (acquired.kind === 'replay') {
              shouldRetainCall = true;
              return {
                status: 200,
                body: {
                  ok: true,
                  requestId: id,
                  route: acquired.cachedReceipt.route,
                  result: acquired.cachedReceipt.result,
                  rawOutput: acquired.cachedReceipt.rawOutput,
                },
              };
            }
            if (acquired.kind === 'failed-terminal') {
              shouldRetainCall = true;
              throw new PlanningError(
                acquired.errorCode ?? (acquired.outcome === 'cancelled' ? 'MODEL_PLAN_CANCELLED' : 'MODEL_PLAN_PROVIDER_FAILED'),
                acquired.errorStatus ?? (acquired.outcome === 'cancelled' ? 409 : 502),
                acquired.errorMessage ?? '该请求在持久账本中已终结失败，已拒绝重复开启真实回合。',
              );
            }

            ledgerReservation = acquired.reservation;
            shouldRetainCall = true;
            launched++;

            const receipt = await runPlan(
              activeConfig,
              id,
              plan.input,
              env,
              plan.format,
              controller.signal,
              plan.image,
              plan.query,
              plan.model,
              plan.water,
              plan.teleport,
              plan.surface,
              plan.fireWeather,
              {
                serviceTier: plan.serviceTier,
                reasoningEffort: plan.reasoningEffort,
                ...(plan.sceneContext ? { sceneContext: plan.sceneContext } : {}),
                onTurnDispatch: (threadId?: string) => {
                  if (!turnDispatched && ledgerReservation) {
                    markLedgerTurnDispatched(activeLedger.ledgerPath, ledgerReservation.entryId, id, threadId);
                    turnDispatched = true;
                  }
                },
                onPlanStage: stageEvent => {
                  if (entry.settled || controller.signal.aborted || entry.stageCount >= 8) return;
                  entry.stageCount++;
                  recordEvent(entry, { kind: 'plan-stage', event: stageEvent });
                },
                onCoarsePlan: earlyPlan => {
                  if (entry.settled || controller.signal.aborted || entry.coarsePlan) return;
                  entry.coarsePlan = earlyPlan;
                  recordEvent(entry, { kind: 'coarse-plan', plan: earlyPlan });
                },
                onModuleReady: readyModule => {
                  if (entry.settled || controller.signal.aborted || !entry.coarsePlan || readyModuleIds.size >= 64) return;
                  if (readyModuleIds.has(readyModule.moduleId)) return;
                  readyModuleIds.add(readyModule.moduleId);
                  recordEvent(entry, { kind: 'module-ready', module: readyModule });
                },
                onProgress: progress => {
                  if (entry.settled || controller.signal.aborted || entry.progressCount >= MAX_TASK_PROGRESS_EVENTS) return;
                  entry.progressCount++;
                  recordEvent(entry, { kind: 'task-progress', progress, resumable: true });
                },
                watchdogOptions,
                warmPool,
              },
            );

            if (!turnDispatched) {
              markLedgerTurnDispatched(activeLedger.ledgerPath, ledgerReservation.entryId, id, receipt.route.threadId);
              turnDispatched = true;
            }
            const verifiedThreadServiceTier =
              receipt.verifiedThreadServiceTier ?? (receipt.route.serviceTier === 'priority' ? 'priority' : undefined);
            const verifiedTurnServiceTier = receipt.verifiedTurnServiceTier;
            settleLedgerCall(activeLedger.ledgerPath, ledgerReservation.entryId, {
              outcome: 'ok',
              verifiedModel: receipt.route.model,
              ...(verifiedThreadServiceTier ? { verifiedThreadServiceTier } : {}),
              ...(verifiedTurnServiceTier ? { verifiedTurnServiceTier } : {}),
              threadId: receipt.route.threadId,
              turnId: receipt.route.turnId,
              cachedReceipt: {
                route: receipt.route,
                result: receipt.result,
                rawOutput: receipt.rawOutput,
              },
            });
            return {
              status: 200,
              body: { ok: true, requestId: id, route: receipt.route, result: receipt.result, rawOutput: receipt.rawOutput },
            };
          } catch (error) {
            const aborted = controller.signal.aborted;
            const fault = aborted
              ? planCancelled()
              : error instanceof PlanningError
                ? error
                : new PlanningError('MODEL_PLAN_PROVIDER_FAILED', 502, 'Codex 未完成本次规划。');
            if (ledgerReservation) {
              if (!turnDispatched && fault.code === 'MODEL_PLAN_INVALID_OUTPUT') {
                markLedgerTurnDispatched(activeLedger.ledgerPath, ledgerReservation.entryId, id);
                turnDispatched = true;
              }
              try {
                if (!turnDispatched) {
                  releaseLedgerCall(activeLedger.ledgerPath, ledgerReservation.entryId, id, {
                    reason: aborted ? 'pre-turn-cancelled' : 'pre-turn-rejected',
                    errorCode: fault.code,
                  });
                } else {
                  settleLedgerCall(activeLedger.ledgerPath, ledgerReservation.entryId, {
                    outcome: aborted ? 'cancelled' : 'error',
                    errorCode: fault.code,
                    errorStatus: fault.status,
                    errorMessage: fault.message,
                  });
                }
              } catch {}
            }
            return replyError(fault, id);
          } finally {
            clearDetachTimer(entry);
            entry.settled = true;
            entry.finalSeq ??= ++entry.nextSeq;
            active = false;
            if (!shouldRetainCall && calls.get(id) === entry) {
              calls.delete(id);
            }
          }
        };
        const started: SharedPlan = {
          requestId: id,
          taskId,
          input: plan.input,
          model,
          formatKey: plan.formatKey,
          controller,
          readyModuleIds,
          stageCount: 0,
          progressCount: 0,
          nextSeq: 0,
          events,
          eventListeners,
          readers: 0,
          settled: false,
          resumable,
          explicitlyCancelled: false,
          reply: Promise.resolve({
            status: 503,
            body: { ok: false, requestId: id, code: 'MODEL_PLAN_LEDGER_ERROR', message: '持久账本未初始化。' },
          }),
        };
        call = started;
        calls.set(id, started);
        started.reply = runSharedPlan(started);
      }

      await deliverPlan(res, call, streamNdjson, resumable, afterSeq, detachGraceMs);
    } catch (error) {
      const { status, body } = replyError(error, requestId);
      req.resume();
      send(res, status, body);
    }
    return true;
  };
  return Object.assign(handler, {
    warmPoolStats: () => warmPool.stats(),
    async close(): Promise<void> {
      for (const call of calls.values()) {
        clearDetachTimer(call);
        if (!call.settled) call.controller.abort();
      }
      if (ownedWarmPool) {
        await ownedWarmPool.close();
      }
    },
  });
}
