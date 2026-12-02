import {
  isModelOutputFor, isRecord, isRoute, maxModelProtocolBytes, readModelResult, structureCapability,
  type ModelPlanOptions, type ModelPlanResponse, type ModelPlanStatus,
} from './protocol.ts';

const unavailable = { configured: false, code: 'MODEL_PLAN_UNAVAILABLE' } as const;
const maxHttpReplyBytes = 2 * maxModelProtocolBytes;

// Keep the private adapter compatible until C adds the optional signal to planner@1.
type RequestOptions = Partial<ModelPlanOptions> & { readonly signal?: AbortSignal };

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

export async function requestModelPlan(requestId: string, input: string, options?: RequestOptions): Promise<ModelPlanResponse> {
  const failure = { ok: false, requestId, code: 'MODEL_PLAN_UNAVAILABLE', message: '未能取得真实模型规划。' } as const;
  const cancelled = { ok: false, requestId, code: 'MODEL_PLAN_CANCELLED', message: '已取消本次模型规划。' } as const;
  const cancellation = options?.signal;
  if (cancellation?.aborted) return cancelled;
  const timeout = AbortSignal.timeout(31_000);
  const signal = cancellation ? AbortSignal.any([cancellation, timeout]) : timeout;
  const acceptsStructure = options?.accepts === structureCapability;
  try {
    const response = await fetch('/api/model-plan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(acceptsStructure ? { requestId, input, accepts: structureCapability } : { requestId, input }),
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
    const result = readModelResult(data.result, acceptsStructure);
    if (!result) return failure;
    const success = { ok: true as const, requestId, route: data.route, result };
    if (!Object.hasOwn(data, 'rawOutput')) return result.kind === 'structure' ? failure : success;
    return isModelOutputFor(data.rawOutput, result, acceptsStructure) ? { ...success, rawOutput: data.rawOutput } : failure;
  } catch {
    return cancellation?.aborted ? cancelled : failure;
  }
}
