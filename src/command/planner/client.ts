import type { LggPlan } from '../../contracts/command.ts';
import type { ModelCatalogStatus, ModelReasoningEffort } from '../../contracts/services/planner.ts';
import { fireWeatherAuthorizationFailure, readModelFireWeatherContext } from './fire-weather-candidate.ts';
import {
  isModelId, isModelImageMode, isModelOutputFor, isModelQueryMode, isModelReasoningEffort, isModelServiceTier, isRecord, isRoute, maxModelProtocolBytes, readModelResult, readModelSceneContext, readModelWireFormat,
  type ModelPlanResponse, type ModelPlanStatus,
} from './protocol.ts';
import { isReferenceImageBlob, maxReferenceImages } from './reference-images.ts';
import {
  defaultAllowedStreamMaterials, parseStreamCoarsePlan, parseStreamModule, readPlanStageEvent, type ModelPlanStreamOptions,
} from './structure-stream.ts';
import { readModelSurfaceContext, surfaceAuthorizationFailure } from './surface-candidate.ts';
import { readModelTeleportContext, teleportAuthorizationFailure } from './teleport-candidate.ts';
import { readModelWaterContext } from './water-candidate.ts';

const unavailable = { configured: false, code: 'MODEL_PLAN_UNAVAILABLE' } as const;
const maxHttpReplyBytes = 2 * maxModelProtocolBytes;
const catalogUnavailable = { ok: false, code: 'MODEL_PLAN_CATALOG_UNAVAILABLE', message: '无法读取当前 Codex 模型目录。' } as const;

async function readPlanResponse(response: Response): Promise<unknown> {
  if (!response.body) return undefined;
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let total = 0;
  let json = '';
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) return JSON.parse(json + decoder.decode());
      total += chunk.value.byteLength;
      if (total > maxHttpReplyBytes) {
        await reader.cancel();
        return undefined;
      }
      json += decoder.decode(chunk.value, { stream: true });
    }
  } finally {
    reader.releaseLock();
  }
}

export async function getModelPlanStatus(): Promise<ModelPlanStatus> {
  try {
    const response = await fetch('/api/model-plan/status', { cache: 'no-store', signal: AbortSignal.timeout(3_000) });
    const data: unknown = await response.json();
    if (isRecord(data) && data.configured === false && typeof data.code === 'string') {
      return { configured: false, code: data.code };
    }
    if (!response.ok || !isRecord(data) || data.configured !== true ||
        typeof data.model !== 'string' || data.provider !== 'openai') {
      return unavailable;
    }
    return { configured: true, provider: 'openai', model: data.model };
  } catch {
    return unavailable;
  }
}

export async function getModelCatalog(): Promise<ModelCatalogStatus> {
  try {
    const response = await fetch('/api/model-plan/status?models=1', { cache: 'no-store', signal: AbortSignal.timeout(12_000) });
    const data = await readPlanResponse(response);
    if (!isRecord(data)) return catalogUnavailable;
    if (data.ok === false && typeof data.code === 'string' && typeof data.message === 'string') {
      return { ok: false, code: data.code, message: data.message };
    }
    if (!response.ok || data.ok !== true || !isModelId(data.defaultModel) ||
        (data.defaultReasoningEffort !== undefined && !isModelReasoningEffort(data.defaultReasoningEffort)) ||
        (data.defaultServiceTier !== undefined && data.defaultServiceTier !== 'priority') ||
        !Array.isArray(data.models) || !data.models.length || data.models.length > 100) return catalogUnavailable;
    const models: Extract<ModelCatalogStatus, { ok: true }>['models'][number][] = [];
    const seen = new Set<string>();
    for (const item of data.models) {
      if (!isRecord(item) || !isModelId(item.model) || seen.has(item.model) ||
          typeof item.label !== 'string' || !item.label.trim() || item.label.length > 80 ||
          /[\p{Cc}\p{Cf}\p{Cs}]/u.test(item.label) || typeof item.supportsImages !== 'boolean' ||
          (item.supportsFast !== undefined && item.supportsFast !== true) ||
          (item.supportedReasoningEfforts !== undefined && (!Array.isArray(item.supportedReasoningEfforts) ||
            !item.supportedReasoningEfforts.every(isModelReasoningEffort))) ||
          (item.defaultReasoningEffort !== undefined && !isModelReasoningEffort(item.defaultReasoningEffort))) {
        return catalogUnavailable;
      }
      seen.add(item.model);
      const supportedReasoningEfforts = item.supportedReasoningEfforts as readonly ModelReasoningEffort[] | undefined;
      models.push({
        model: item.model,
        label: item.label,
        supportsImages: item.supportsImages,
        ...(item.supportsFast === true && { supportsFast: true as const }),
        ...(supportedReasoningEfforts && { supportedReasoningEfforts }),
        ...(item.defaultReasoningEffort !== undefined && { defaultReasoningEffort: item.defaultReasoningEffort }),
      });
    }
    return {
      ok: true,
      defaultModel: data.defaultModel,
      ...(data.defaultReasoningEffort !== undefined && { defaultReasoningEffort: data.defaultReasoningEffort }),
      ...(data.defaultServiceTier === 'priority' && { defaultServiceTier: 'priority' as const }),
      models,
    };
  } catch {
    return catalogUnavailable;
  }
}

export interface PlannerClientTiming {
  readonly idleTimeoutMs: number;
  readonly maxTotalTimeoutMs: number;
  readonly maxResumes: number;
  readonly resumeBackoffMs: number;
}

const defaultClientTiming: PlannerClientTiming = {
  idleTimeoutMs: 65_000,
  maxTotalTimeoutMs: 195_000,
  maxResumes: 3,
  resumeBackoffMs: 150,
};

let activeClientTiming: PlannerClientTiming = defaultClientTiming;

export function configurePlannerClientTimingForTest(overrides: Partial<PlannerClientTiming>): () => void {
  const previous = activeClientTiming;
  activeClientTiming = { ...previous, ...overrides };
  return () => { activeClientTiming = previous; };
}

function createClientProgressWatchdog(timing: PlannerClientTiming, cancellation?: AbortSignal) {
  const idleMs = Math.max(1, timing.idleTimeoutMs);
  const maxTotalMs = Math.max(idleMs, timing.maxTotalTimeoutMs);
  const startedAt = performance.now();
  const controller = new AbortController();
  let timedOut = false;
  let disposed = false;
  let idleTimer: ReturnType<typeof setTimeout> | undefined;

  const totalTimer = setTimeout(() => {
    if (disposed || controller.signal.aborted) return;
    timedOut = true;
    controller.abort(new DOMException('Planner total timeout', 'TimeoutError'));
  }, maxTotalMs);

  const onCancel = () => {
    if (!controller.signal.aborted) controller.abort(cancellation?.reason);
  };
  if (cancellation) {
    if (cancellation.aborted) controller.abort(cancellation.reason);
    else cancellation.addEventListener('abort', onCancel, { once: true });
  }

  function armIdle(): void {
    if (idleTimer !== undefined) clearTimeout(idleTimer);
    if (disposed || controller.signal.aborted) return;
    const remaining = Math.max(1, Math.ceil(maxTotalMs - (performance.now() - startedAt)));
    idleTimer = setTimeout(() => {
      if (disposed || controller.signal.aborted) return;
      timedOut = true;
      controller.abort(new DOMException('Planner idle timeout', 'TimeoutError'));
    }, Math.min(idleMs, remaining));
  }

  armIdle();

  return {
    signal: controller.signal,
    touchProgress() {
      if (!disposed && !controller.signal.aborted) armIdle();
    },
    isTimedOut() {
      return timedOut;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      if (idleTimer !== undefined) clearTimeout(idleTimer);
      clearTimeout(totalTimer);
      cancellation?.removeEventListener('abort', onCancel);
    },
  };
}

function waitAbortable(ms: number, signal: AbortSignal): Promise<boolean> {
  if (signal.aborted) return Promise.resolve(false);
  if (ms <= 0) return Promise.resolve(true);
  return new Promise(resolve => {
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve(true);
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve(false);
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

function isValidTaskProgress(value: unknown, requestId: string): boolean {
  if (!isRecord(value) || value.requestId !== requestId) return false;
  if (typeof value.phase !== 'string' || typeof value.completedModules !== 'number' ||
      !Number.isSafeInteger(value.completedModules) || value.completedModules < 0) return false;
  if (value.totalModules !== undefined && (typeof value.totalModules !== 'number' ||
      !Number.isSafeInteger(value.totalModules) || value.totalModules < 1)) return false;
  return true;
}

export async function requestModelPlan(requestId: string, input: string, options?: ModelPlanStreamOptions): Promise<ModelPlanResponse> {
  const failure = { ok: false, requestId, code: 'MODEL_PLAN_UNAVAILABLE', message: '未能取得真实模型规划。' } as const;
  const cancelled = { ok: false, requestId, code: 'MODEL_PLAN_CANCELLED', message: '已取消本次模型规划。' } as const;
  const cancellation = options?.signal;
  if (cancellation?.aborted) return cancelled;
  const format = readModelWireFormat(options?.accepts, options?.editContext);
  const image = options?.imageInput;
  const query = options?.query;
  const model = options?.model;
  const serviceTier = options?.serviceTier;
  const reasoningEffort = options?.reasoningEffort;
  const water = options?.water === undefined ? undefined : readModelWaterContext(options.water);
  const sceneContext = options?.sceneContext === undefined ? undefined : readModelSceneContext(options.sceneContext);
  const teleport = options?.teleport === undefined ? undefined : readModelTeleportContext(options.teleport, input);
  const surface = readModelSurfaceContext(options?.surface, input);
  const fireWeather = readModelFireWeatherContext(options?.fireWeather, input);
  if ((options?.fireWeather !== undefined && !fireWeather) || (fireWeather && (image || query === 'only' ||
      options?.water !== undefined || options?.teleport !== undefined || options?.surface !== undefined ||
      options?.editContext !== undefined))) {
    return { ok: false, requestId, ...fireWeatherAuthorizationFailure };
  }
  if ((options?.surface !== undefined && !surface) || (surface && (image || query === 'only' ||
      options?.water !== undefined || options?.teleport !== undefined || options?.editContext !== undefined))) {
    return { ok: false, requestId, ...surfaceAuthorizationFailure };
  }
  if (options?.teleport !== undefined && (!teleport || image || query === 'only')) {
    return { ok: false, requestId, ...teleportAuthorizationFailure };
  }
  if (format === undefined || (query !== undefined && (!isModelQueryMode(query) || image)) ||
      (model !== undefined && !isModelId(model)) ||
      (serviceTier !== undefined && !isModelServiceTier(serviceTier)) ||
      (reasoningEffort !== undefined && !isModelReasoningEffort(reasoningEffort)) ||
      (options?.water !== undefined && (!water || image || query === 'only')) ||
      (options?.sceneContext !== undefined && (!sceneContext || query === 'only'))) {
    return { ok: false, requestId, code: 'MODEL_PLAN_INVALID_REQUEST', message: '规划请求格式不正确。' };
  }
  const plan = {
    requestId, input, accepts: options?.accepts, editContext: typeof format === 'object' ? format.editContext : undefined,
    imageMode: image?.mode, query, model, serviceTier, reasoningEffort, water, teleport, surface, fireWeather,
    ...(sceneContext ? { sceneContext } : {}),
  };
  let body: string | FormData;
  if (image) {
    if (!isModelImageMode(image.mode) || !Array.isArray(image.references) || !image.references.length ||
        image.references.length > maxReferenceImages || !Array.from(image.references).every(isReferenceImageBlob) ||
        (image.mode === 'author' && (format === false || !input.trim()))) {
      return { ok: false, requestId, code: 'MODEL_PLAN_INVALID_IMAGE', message: '参考图不符合规范，请重新添加图片。' };
    }
    const form = new FormData();
    form.append('plan', JSON.stringify(plan));
    for (const reference of image.references) form.append('reference', reference, reference.type === 'image/png' ? 'reference.png' : 'reference.jpg');
    body = form;
  } else {
    body = JSON.stringify(plan);
  }
  const timing = activeClientTiming;
  const watchdog = createClientProgressWatchdog(timing, cancellation);
  const signal = watchdog.signal;
  const onCoarsePlan = options?.onCoarsePlan;
  const onModuleReady = options?.onModuleReady;
  const onPlanStage = options?.onPlanStage;
  const wantsStream = Boolean(onCoarsePlan || onModuleReady || onPlanStage);
  let sentResumableRequest = false;
  let cancelNotified = false;
  const notifyServerCancel = () => {
    if (!sentResumableRequest || cancelNotified) return;
    cancelNotified = true;
    void fetch('/api/model-plan/cancel', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ requestId }),
      keepalive: true,
    }).catch(() => {});
  };
  const onCancellationAbort = () => { notifyServerCancel(); };
  cancellation?.addEventListener('abort', onCancellationAbort, { once: true });

  let httpOk = false;
  let data: unknown;
  let streamProtocol: 'legacy' | 'resumable' | undefined;
  let boundTaskId: string | undefined;
  let lastSeq = 0;
  let deliveredCoarsePlan: LggPlan | undefined;
  const deliveredModuleIds = new Set<string>();
  const maxAttempts = wantsStream ? 1 + Math.max(0, timing.maxResumes) : 1;

  try {
    let gotFinal = false;
    for (let attempt = 0; attempt < maxAttempts && !gotFinal; attempt++) {
      if (cancellation?.aborted) {
        notifyServerCancel();
        return cancelled;
      }
      if (signal.aborted) break;
      const headers: Record<string, string> = {};
      if (typeof body === 'string') headers['Content-Type'] = 'application/json';
      if (wantsStream) {
        headers['Accept'] = 'application/x-ndjson';
        headers['X-Elsewhere-Task-Resume'] = '1';
        headers['X-Elsewhere-After-Seq'] = String(lastSeq);
        sentResumableRequest = true;
      }
      let response: Response;
      try {
        response = await fetch('/api/model-plan', {
          method: 'POST',
          ...(Object.keys(headers).length ? { headers } : {}),
          body,
          signal,
        });
      } catch {
        if (cancellation?.aborted) {
          notifyServerCancel();
          return cancelled;
        }
        if (watchdog.isTimedOut()) return { ok: false, requestId, code: 'MODEL_PLAN_TIMEOUT', message: '等待真实模型响应超时。' };
        if (wantsStream && attempt + 1 < maxAttempts) {
          const waited = await waitAbortable(timing.resumeBackoffMs, signal);
          if (waited) continue;
          if (cancellation?.aborted) {
            notifyServerCancel();
            return cancelled;
          }
          if (watchdog.isTimedOut()) return { ok: false, requestId, code: 'MODEL_PLAN_TIMEOUT', message: '等待真实模型响应超时。' };
        }
        return failure;
      }
      if (cancellation?.aborted) {
        notifyServerCancel();
        return cancelled;
      }
      httpOk = response.ok;
      if (wantsStream && response.headers.get('content-type')?.includes('application/x-ndjson') && response.body) {
        const reader = response.body.getReader();
        const decoder = new TextDecoder('utf-8', { fatal: true });
        let total = 0;
        let rest = '';
        let streamErrored = false;
        try {
          for (;;) {
            let chunk: ReadableStreamReadResult<Uint8Array>;
            try {
              chunk = await reader.read();
            } catch {
              streamErrored = true;
              break;
            }
            if (signal.aborted) {
              if (cancellation?.aborted) {
                notifyServerCancel();
                return cancelled;
              }
              return watchdog.isTimedOut()
                ? { ok: false, requestId, code: 'MODEL_PLAN_TIMEOUT', message: '等待真实模型响应超时。' }
                : failure;
            }
            if (chunk.done) {
              rest += decoder.decode();
            } else {
              total += chunk.value.byteLength;
              if (total > maxHttpReplyBytes) {
                await reader.cancel();
                return failure;
              }
              rest += decoder.decode(chunk.value, { stream: true });
            }
            for (let nl = rest.indexOf('\n'); nl >= 0; nl = rest.indexOf('\n')) {
              if (signal.aborted) {
                if (cancellation?.aborted) {
                  notifyServerCancel();
                  return cancelled;
                }
                return watchdog.isTimedOut()
                  ? { ok: false, requestId, code: 'MODEL_PLAN_TIMEOUT', message: '等待真实模型响应超时。' }
                  : failure;
              }
              const line = rest.slice(0, nl).trim();
              rest = rest.slice(nl + 1);
              if (line) {
                let packet: unknown;
                try { packet = JSON.parse(line); } catch { return failure; }
                if (!isRecord(packet)) continue;
                const hasSeq = packet.seq !== undefined;
                const hasTaskId = packet.taskId !== undefined;
                let packetSeq: number | undefined;
                let packetTaskId: string | undefined;
                if (hasSeq || hasTaskId) {
                  if (streamProtocol === 'legacy') continue;
                  if (!hasSeq || !hasTaskId || packet.requestId !== requestId) continue;
                  if (typeof packet.taskId !== 'string' || !packet.taskId) continue;
                  if (boundTaskId !== undefined && packet.taskId !== boundTaskId) continue;
                  if (typeof packet.seq !== 'number' || !Number.isSafeInteger(packet.seq) || packet.seq <= 0) continue;
                  if (packet.seq <= lastSeq) continue;
                  packetSeq = packet.seq;
                  packetTaskId = packet.taskId;
                } else {
                  if (streamProtocol === 'resumable') continue;
                  if (packet.requestId !== undefined && packet.requestId !== requestId) continue;
                }
                const commitAcceptedPacket = () => {
                  if (packetTaskId !== undefined && packetSeq !== undefined) {
                    streamProtocol = 'resumable';
                    if (boundTaskId === undefined) boundTaskId = packetTaskId;
                    lastSeq = packetSeq;
                  } else {
                    streamProtocol = 'legacy';
                  }
                  watchdog.touchProgress();
                };
                if (packet.kind === 'task-progress') {
                  if (packetSeq !== undefined && packetTaskId !== undefined && isValidTaskProgress(packet.progress, requestId)) {
                    commitAcceptedPacket();
                  }
                } else if (packet.kind === 'plan-stage' && packet.requestId === requestId) {
                  const validStage = readPlanStageEvent(packet.event);
                  if (validStage) {
                    commitAcceptedPacket();
                    if (onPlanStage) { try { onPlanStage(validStage); } catch {} }
                  }
                } else if (packet.kind === 'coarse-plan' && packet.requestId === requestId && !deliveredCoarsePlan) {
                  try {
                    const validCoarse = parseStreamCoarsePlan(packet.plan);
                    deliveredCoarsePlan = validCoarse;
                    commitAcceptedPacket();
                    if (onCoarsePlan) { try { onCoarsePlan(validCoarse); } catch {} }
                  } catch {}
                } else if (packet.kind === 'module-ready' && packet.requestId === requestId && deliveredCoarsePlan) {
                  try {
                    const validModule = parseStreamModule(packet.module, deliveredCoarsePlan, defaultAllowedStreamMaterials);
                    if (!deliveredModuleIds.has(validModule.moduleId)) {
                      deliveredModuleIds.add(validModule.moduleId);
                      commitAcceptedPacket();
                      if (onModuleReady) { try { onModuleReady(validModule); } catch {} }
                    }
                  } catch {}
                } else if (
                  packet.kind === 'final' &&
                  typeof packet.status === 'number' &&
                  Number.isInteger(packet.status) &&
                  packet.status >= 100 &&
                  packet.status <= 599 &&
                  isRecord(packet.body) &&
                  typeof packet.body.ok === 'boolean' &&
                  (packet.body.requestId === undefined || packet.body.requestId === requestId)
                ) {
                  commitAcceptedPacket();
                  httpOk = packet.status === 200;
                  data = packet.body;
                  gotFinal = true;
                }
              }
            }
            if (chunk.done || gotFinal) break;
          }
        } finally {
          reader.releaseLock();
        }
        if (cancellation?.aborted) {
          notifyServerCancel();
          return cancelled;
        }
        if (watchdog.isTimedOut()) {
          return { ok: false, requestId, code: 'MODEL_PLAN_TIMEOUT', message: '等待真实模型响应超时。' };
        }
        if (!gotFinal) {
          if (attempt + 1 < maxAttempts) {
            const waited = await waitAbortable(timing.resumeBackoffMs, signal);
            if (waited) continue;
            if (cancellation?.aborted) {
              notifyServerCancel();
              return cancelled;
            }
            if (watchdog.isTimedOut()) {
              return { ok: false, requestId, code: 'MODEL_PLAN_TIMEOUT', message: '等待真实模型响应超时。' };
            }
          }
          if (streamErrored) return failure;
        }
      } else {
        data = await readPlanResponse(response);
        gotFinal = true;
      }
    }
    if (cancellation?.aborted) {
      notifyServerCancel();
      return cancelled;
    }
    if (watchdog.isTimedOut()) return { ok: false, requestId, code: 'MODEL_PLAN_TIMEOUT', message: '等待真实模型响应超时。' };
    if (!isRecord(data) || (data.requestId !== undefined && data.requestId !== requestId)) return failure;
    if (!httpOk && data.ok === false && typeof data.code === 'string' && typeof data.message === 'string') {
      return { ok: false, requestId, code: data.code, message: data.message };
    }
    if (!httpOk || data.ok !== true || data.requestId !== requestId || !isRoute(data.route)) return failure;
    if (model && data.route.model !== model) {
      return { ok: false, requestId, code: 'MODEL_PLAN_ROUTE_UNVERIFIED', message: '回执中的实际模型与本次所选模型不同。' };
    }
    if (serviceTier === 'priority' && data.route.serviceTier !== 'priority') {
      return { ok: false, requestId, code: 'MODEL_PLAN_ROUTE_UNVERIFIED', message: '回执中的 Fast 档位与本次请求不一致。' };
    }
    if (serviceTier === 'default' && data.route.serviceTier === 'priority') {
      return { ok: false, requestId, code: 'MODEL_PLAN_ROUTE_UNVERIFIED', message: '回执中的档位与本次请求不一致。' };
    }
    if (reasoningEffort && data.route.requestedReasoningEffort !== reasoningEffort) {
      return { ok: false, requestId, code: 'MODEL_PLAN_ROUTE_UNVERIFIED', message: '回执中的思考强度与本次请求不一致。' };
    }
    const result = readModelResult(data.result, format, image?.mode, query, water, teleport, surface, fireWeather);
    if (!result) return failure;
    const success = { ok: true as const, requestId, route: data.route, result };
    if (!Object.hasOwn(data, 'rawOutput')) {
      return image || query || model || serviceTier || reasoningEffort || water || teleport || surface || fireWeather ||
        result.kind === 'structure' || result.kind === 'edit' || result.kind === 'world-batch' ? failure : success;
    }
    return isModelOutputFor(data.rawOutput, result, format, image?.mode, query, water, teleport, surface, fireWeather)
      ? { ...success, rawOutput: data.rawOutput } : failure;
  } catch {
    if (cancellation?.aborted) {
      notifyServerCancel();
      return cancelled;
    }
    if (watchdog.isTimedOut()) return { ok: false, requestId, code: 'MODEL_PLAN_TIMEOUT', message: '等待真实模型响应超时。' };
    return failure;
  } finally {
    cancellation?.removeEventListener('abort', onCancellationAbort);
    watchdog.dispose();
  }
}
