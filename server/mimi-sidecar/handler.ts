import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  isRecord, readModelWireFormat, type ModelPlanResponse, type ModelPlanStatus, type ModelWireFormat,
} from '../../src/command/planner/protocol.ts';
import { readCodexConfig, type CodexConfig } from './config.ts';
import { runCodexPlan } from './codex.ts';
import { planCancelled, PlanningError } from './errors.ts';

const MAX_REQUEST_BYTES = 4_096;

interface PlanRequest {
  requestId: string;
  input: string;
  format: ModelWireFormat;
  formatKey: string;
}

interface Reply {
  status: number;
  body: ModelPlanResponse;
}

interface SharedPlan {
  readonly plan: PlanRequest;
  readonly controller: AbortController;
  readonly reply: Promise<Reply>;
  readers: number;
  settled: boolean;
}

function send(res: ServerResponse, status: number, body: ModelPlanStatus | ModelPlanResponse): void {
  if (res.destroyed) return;
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  }).end(JSON.stringify(body));
}

async function deliverPlan(res: ServerResponse, call: SharedPlan): Promise<void> {
  call.readers++;
  let attached = true;
  function detach() {
    if (!attached) return;
    attached = false;
    call.readers--;
    if (call.readers === 0 && !call.settled) call.controller.abort();
  }
  res.once('close', detach);
  try {
    const { status, body } = await call.reply;
    send(res, status, body);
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

async function readPlanRequest(req: IncomingMessage): Promise<PlanRequest> {
  if (req.headers['content-type']?.split(';', 1)[0]?.trim().toLowerCase() !== 'application/json') {
    throw new PlanningError('MODEL_PLAN_INVALID_REQUEST', 415, '请发送 JSON 规划请求。');
  }
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false }) as AsyncIterable<Buffer>) {
    total += chunk.length;
    if (total > MAX_REQUEST_BYTES) {
      throw new PlanningError('MODEL_PLAN_INVALID_REQUEST', 413, '规划请求太长。');
    }
    chunks.push(chunk);
  }
  let data: unknown;
  try { data = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch {}
  if (isRecord(data) &&
      Object.keys(data).length === 2 + Number(Object.hasOwn(data, 'accepts')) + Number(Object.hasOwn(data, 'editContext')) &&
      typeof data.requestId === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/.test(data.requestId) &&
      typeof data.input === 'string' && data.input.trim().length > 0 && data.input.length <= 140) {
    const format = readModelWireFormat(data.accepts, data.editContext);
    if (format !== undefined) return { requestId: data.requestId, input: data.input.trim(), format, formatKey: JSON.stringify(format) };
  }
  throw new PlanningError('MODEL_PLAN_INVALID_REQUEST', 400, '规划请求格式不正确。');
}

export function createModelPlanHandler(env: NodeJS.ProcessEnv = process.env) {
  let config: CodexConfig | undefined;
  let readiness: ModelPlanStatus;
  let configError: unknown;
  try {
    config = readCodexConfig(env);
    readiness = { configured: true, model: config.model, provider: 'openai' };
  } catch (error) {
    configError = error;
    readiness = { configured: false, code: error instanceof PlanningError ? error.code : 'MODEL_PLAN_BAD_CONFIG' };
  }

  let launched = 0;
  let active = false;
  const calls = new Map<string, SharedPlan>();

  return async (req: IncomingMessage, res: ServerResponse): Promise<boolean> => {
    const pathname = (req.url ?? '').split('?', 1)[0];
    if (pathname !== '/api/model-plan' && pathname !== '/api/model-plan/status') return false;
    if (pathname === '/api/model-plan/status' && req.method === 'GET') {
      send(res, 200, readiness);
      return true;
    }

    let requestId: string | undefined;
    try {
      if (req.method !== 'POST' || pathname !== '/api/model-plan') {
        throw new PlanningError('MODEL_PLAN_INVALID_REQUEST', 405, '该规划地址不支持此方法。');
      }
      const plan = await readPlanRequest(req);
      if (res.destroyed || req.socket.destroyed) return true;
      requestId = plan.requestId;
      if (!config) throw configError;

      let call = calls.get(requestId);
      if (call && (call.plan.input !== plan.input || call.plan.formatKey !== plan.formatKey)) {
        throw new PlanningError('MODEL_PLAN_REQUEST_CONFLICT', 409, '该请求编号已用于另一条指令。');
      }
      if (!call) {
        if (active) throw new PlanningError('MODEL_PLAN_BUSY', 503, '正在处理另一条真实模型指令。');
        if (launched >= config.requestLimit) {
          throw new PlanningError('MODEL_PLAN_BUDGET_EXHAUSTED', 429, '本次运行的真实模型请求上限已用完。');
        }
        const id = plan.requestId;
        active = true;
        launched++;
        const controller = new AbortController();
        const started: SharedPlan = {
          plan, controller, readers: 0, settled: false,
          reply: runCodexPlan(config, id, plan.input, env, plan.format, controller.signal)
            .then(({ route, result, rawOutput }): Reply => ({
              status: 200, body: { ok: true, requestId: id, route, result, rawOutput },
            }))
            .catch((error: unknown): Reply => replyError(error, id))
            .then(reply => {
              started.settled = true;
              active = false;
              return controller.signal.aborted ? replyError(planCancelled(), id) : reply;
            }),
        };
        call = started;
        calls.set(id, call);
      }

      await deliverPlan(res, call);
    } catch (error) {
      const { status, body } = replyError(error, requestId);
      req.resume();
      send(res, status, body);
    }
    return true;
  };
}
