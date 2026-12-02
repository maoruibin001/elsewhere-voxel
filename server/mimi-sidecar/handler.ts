import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  isModelImageMode, isModelQueryMode, isRecord, readModelWireFormat, type ModelImageMode,
  type ModelPlanResponse, type ModelPlanStatus, type ModelQueryMode, type ModelWireFormat,
} from '../../src/command/planner/protocol.ts';
import { maxReferenceImageBytes, maxReferenceImages } from '../../src/command/planner/reference-images.ts';
import { readCodexConfig, type CodexConfig } from './config.ts';
import { runCodexPlan } from './codex.ts';
import { planCancelled, PlanningError } from './errors.ts';
import { readReferenceImages, type ReferenceImage } from './reference-images.ts';

const MAX_REQUEST_BYTES = 4_096;
const MAX_IMAGE_REQUEST_BYTES = maxReferenceImages * maxReferenceImageBytes + 16_384;
const requestFields = new Set(['requestId', 'input', 'accepts', 'editContext', 'imageMode', 'query']);

interface PlanRequest {
  requestId: string;
  input: string;
  format: ModelWireFormat;
  formatKey: string;
  query?: ModelQueryMode;
  image?: { readonly mode: ModelImageMode; readonly references: readonly ReferenceImage[] };
}

interface Reply {
  status: number;
  body: ModelPlanResponse;
}

interface SharedPlan {
  readonly input: string;
  readonly formatKey: string;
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

function invalidRequest() {
  return new PlanningError('MODEL_PLAN_INVALID_REQUEST', 400, '规划请求格式不正确。');
}

async function readRequestBytes(req: IncomingMessage, limit: number): Promise<Buffer<ArrayBuffer>> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false }) as AsyncIterable<Buffer>) {
    total += chunk.length;
    if (total > limit) {
      throw new PlanningError('MODEL_PLAN_INVALID_REQUEST', 413, '规划请求太长。');
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function readPlanRequest(req: IncomingMessage): Promise<PlanRequest> {
  const contentType = req.headers['content-type'] ?? '';
  const type = contentType.split(';', 1)[0].trim().toLowerCase();
  const multipart = type === 'multipart/form-data';
  if (!multipart && type !== 'application/json') {
    throw new PlanningError('MODEL_PLAN_INVALID_REQUEST', 415, '请发送 JSON 或参考图规划请求。');
  }
  const bytes = await readRequestBytes(req, multipart ? MAX_IMAGE_REQUEST_BYTES : MAX_REQUEST_BYTES);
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
  try { data = JSON.parse(text); } catch { throw invalidRequest(); }
  if (!isRecord(data) || Object.keys(data).some(key => !requestFields.has(key)) ||
      typeof data.requestId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/.test(data.requestId) ||
      typeof data.input !== 'string' || data.input.length > 140) throw invalidRequest();
  const { requestId, imageMode, query } = data;
  const input = data.input.trim();
  const format = readModelWireFormat(data.accepts, data.editContext);
  if (format === undefined || (!input && imageMode !== 'analyze') ||
      (query !== undefined && (!isModelQueryMode(query) || multipart))) throw invalidRequest();
  if (!multipart) {
    if (imageMode !== undefined) throw invalidRequest();
    return { requestId, input, format, query, formatKey: JSON.stringify({ format, query }) };
  }
  if (!isModelImageMode(imageMode) || (imageMode === 'author' && format === false)) throw invalidRequest();
  const references = await readReferenceImages(parts);
  const formatKey = JSON.stringify({ format, imageMode, references: references.map(({ mime, digest }) => [mime, digest]) });
  return { requestId, input, format, formatKey, image: { mode: imageMode, references } };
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
      if (call && (call.input !== plan.input || call.formatKey !== plan.formatKey)) {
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
          input: plan.input, formatKey: plan.formatKey, controller, readers: 0, settled: false,
          reply: runCodexPlan(config, id, plan.input, env, plan.format, controller.signal, plan.image, plan.query)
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
