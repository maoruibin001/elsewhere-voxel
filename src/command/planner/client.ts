import {
  isModelOutputFor, isModelResult, isRecord, isRoute, type ModelPlanResponse, type ModelPlanStatus,
} from './protocol.ts';

const unavailable = { configured: false, code: 'MODEL_PLAN_UNAVAILABLE' } as const;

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

export async function requestModelPlan(requestId: string, input: string): Promise<ModelPlanResponse> {
  const failure = { ok: false, requestId, code: 'MODEL_PLAN_UNAVAILABLE', message: '未能取得真实模型规划。' } as const;
  try {
    const response = await fetch('/api/model-plan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ requestId, input }),
      signal: AbortSignal.timeout(31_000),
    });
    const data: unknown = await response.json();
    if (!isRecord(data) || (data.requestId !== undefined && data.requestId !== requestId)) return failure;
    if (!response.ok && data.ok === false && typeof data.code === 'string' && typeof data.message === 'string') {
      return { ok: false, requestId, code: data.code, message: data.message };
    }
    if (!response.ok || data.ok !== true || data.requestId !== requestId ||
        !isRoute(data.route) || !isModelResult(data.result)) {
      return failure;
    }
    const success = { ok: true as const, requestId, route: data.route, result: data.result };
    if (!Object.hasOwn(data, 'rawOutput')) return success;
    return isModelOutputFor(data.rawOutput, data.result) ? { ...success, rawOutput: data.rawOutput } : failure;
  } catch {
    return failure;
  }
}
