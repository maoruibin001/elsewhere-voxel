import type { ModelCatalogStatus, ModelReasoningEffort } from '../../contracts/services/planner.ts';
import { fireWeatherAuthorizationFailure, readModelFireWeatherContext } from './fire-weather-candidate.ts';
import {
  isModelId, isModelImageMode, isModelOutputFor, isModelQueryMode, isModelReasoningEffort, isModelServiceTier, isRecord, isRoute, maxModelProtocolBytes, readModelResult, readModelWireFormat,
  type ModelPlanOptions, type ModelPlanResponse, type ModelPlanStatus,
} from './protocol.ts';
import { isReferenceImageBlob, maxReferenceImages } from './reference-images.ts';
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

export async function requestModelPlan(requestId: string, input: string, options?: ModelPlanOptions): Promise<ModelPlanResponse> {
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
      (options?.water !== undefined && (!water || image || query === 'only'))) {
    return { ok: false, requestId, code: 'MODEL_PLAN_INVALID_REQUEST', message: '规划请求格式不正确。' };
  }
  const plan = {
    requestId, input, accepts: options?.accepts, editContext: typeof format === 'object' ? format.editContext : undefined,
    imageMode: image?.mode, query, model, serviceTier, reasoningEffort, water, teleport, surface, fireWeather,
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
  const timeout = AbortSignal.timeout(31_000);
  const signal = cancellation ? AbortSignal.any([cancellation, timeout]) : timeout;
  try {
    const response = await fetch('/api/model-plan', {
      method: 'POST',
      headers: typeof body === 'string' ? { 'Content-Type': 'application/json' } : undefined,
      body,
      signal,
    });
    if (cancellation?.aborted) return cancelled;
    const data = await readPlanResponse(response);
    if (cancellation?.aborted) return cancelled;
    if (!isRecord(data) || (data.requestId !== undefined && data.requestId !== requestId)) return failure;
    if (!response.ok && data.ok === false && typeof data.code === 'string' && typeof data.message === 'string') {
      return { ok: false, requestId, code: data.code, message: data.message };
    }
    if (!response.ok || data.ok !== true || data.requestId !== requestId || !isRoute(data.route)) return failure;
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
        result.kind === 'structure' || result.kind === 'edit' ? failure : success;
    }
    return isModelOutputFor(data.rawOutput, result, format, image?.mode, query, water, teleport, surface, fireWeather)
      ? { ...success, rawOutput: data.rawOutput } : failure;
  } catch {
    return cancellation?.aborted ? cancelled : failure;
  }
}
