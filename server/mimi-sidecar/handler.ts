import type { IncomingMessage, ServerResponse } from 'node:http';
import type { LggPlan } from '../../src/contracts/command.ts';
import type {
  ModelCatalogStatus, ModelFireWeatherContext, ModelSurfaceContext, ModelTeleportContext, ModelWaterContext,
} from '../../src/contracts/services/planner.ts';
import { fireWeatherAuthorizationFailure, readModelFireWeatherContext } from '../../src/command/planner/fire-weather-candidate.ts';
import {
  isModelId, isModelImageMode, isModelQueryMode, isRecord, readModelWireFormat, type ModelImageMode,
  type ModelPlanResponse, type ModelPlanStatus, type ModelQueryMode, type ModelWireFormat,
} from '../../src/command/planner/protocol.ts';
import { maxReferenceImageBytes, maxReferenceImages } from '../../src/command/planner/reference-images.ts';
import { maxSurfaceRequestCharacters, readModelSurfaceContext, surfaceAuthorizationFailure } from '../../src/command/planner/surface-candidate.ts';
import { readModelTeleportContext, teleportAuthorizationFailure } from '../../src/command/planner/teleport-candidate.ts';
import { readModelWaterContext } from '../../src/command/planner/water-candidate.ts';
import { readCodexConfig, type CodexConfig } from './config.ts';
import { runCodexCatalog, runCodexPlan } from './codex.ts';
import { unapprovedModel } from './catalog.ts';
import { planCancelled, PlanningError } from './errors.ts';
import { readReferenceImages, type ReferenceImage } from './reference-images.ts';

const MAX_REQUEST_BYTES = 4_096;
const MAX_WORLD_ACTION_REQUEST_BYTES = 24_576;
const MAX_IMAGE_REQUEST_BYTES = maxReferenceImages * maxReferenceImageBytes + 16_384;
const requestFields = new Set([
  'requestId', 'input', 'accepts', 'editContext', 'imageMode', 'query', 'model',
  'water', 'teleport', 'surface', 'fireWeather',
]);

interface PlanRequest {
  requestId: string;
  input: string;
  format: ModelWireFormat;
  formatKey: string;
  query?: ModelQueryMode;
  model?: string;
  water?: ModelWaterContext;
  teleport?: ModelTeleportContext;
  surface?: ModelSurfaceContext;
  fireWeather?: ModelFireWeatherContext;
  image?: { readonly mode: ModelImageMode; readonly references: readonly ReferenceImage[] };
}

interface Reply {
  status: number;
  body: ModelPlanResponse;
}

interface SharedPlan {
  readonly requestId: string;
  readonly input: string;
  readonly model: string;
  readonly formatKey: string;
  readonly controller: AbortController;
  readonly reply: Promise<Reply>;
  coarsePlan?: LggPlan;
  readonly coarseListeners: Set<(plan: LggPlan) => void>;
  readers: number;
  settled: boolean;
}

function send(res: ServerResponse, status: number, body: ModelPlanStatus | ModelPlanResponse | ModelCatalogStatus): void {
  if (res.destroyed) return;
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  }).end(JSON.stringify(body));
}

async function deliverPlan(res: ServerResponse, call: SharedPlan, streamNdjson: boolean): Promise<void> {
  call.readers++;
  let attached = true;
  let listener: ((plan: LggPlan) => void) | undefined;
  function detach() {
    if (!attached) return;
    attached = false;
    if (listener) call.coarseListeners.delete(listener);
    call.readers--;
    if (call.readers === 0 && !call.settled) call.controller.abort();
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
    const writeChunk = (payload: object) => {
      if (!res.destroyed) res.write(JSON.stringify(payload) + '\n');
    };
    if (call.coarsePlan) {
      writeChunk({ kind: 'coarse-plan', requestId: call.requestId, plan: call.coarsePlan });
    } else if (!call.settled) {
      listener = (plan: LggPlan) => writeChunk({ kind: 'coarse-plan', requestId: call.requestId, plan });
      call.coarseListeners.add(listener);
    }
    const { status, body } = await call.reply;
    if (listener) call.coarseListeners.delete(listener);
    writeChunk({ kind: 'final', status, body });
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
      (data.water === undefined && data.teleport === undefined && data.surface === undefined && data.fireWeather === undefined))) {
    throw requestTooLarge();
  }
  if (!isRecord(data) || Object.keys(data).some(key => !requestFields.has(key)) ||
      typeof data.requestId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/.test(data.requestId) ||
      typeof data.input !== 'string' || data.input.length > maxSurfaceRequestCharacters) throw invalidRequest();
  const { requestId, imageMode, query, model } = data;
  const input = data.input.trim();
  const format = readModelWireFormat(data.accepts, data.editContext);
  const water = data.water === undefined ? undefined : readModelWaterContext(data.water);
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
      (data.water !== undefined && (!water || multipart || query === 'only'))) throw invalidRequest();
  if (!multipart) {
    if (imageMode !== undefined) throw invalidRequest();
    return { requestId, input, format, query, model, water, teleport, surface, fireWeather,
      formatKey: JSON.stringify({ format, query, water, teleport, surface, fireWeather }) };
  }
  if (!isModelImageMode(imageMode) || (imageMode === 'author' && format === false)) throw invalidRequest();
  const references = await readReferenceImages(parts);
  const formatKey = JSON.stringify({ format, imageMode, references: references.map(({ mime, digest }) => [mime, digest]) });
  return { requestId, input, format, formatKey, model, image: { mode: imageMode, references } };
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
  let catalog: { expires: number; result: Promise<{ status: number; body: ModelCatalogStatus }> } | undefined;

  async function readCatalog() {
    if (!config) {
      const fault = configError instanceof PlanningError ? configError :
        new PlanningError('MODEL_PLAN_BAD_CONFIG', 503, '真实模型配置无效。');
      return { status: fault.status, body: { ok: false as const, code: fault.code, message: fault.message } };
    }
    if (catalog && catalog.expires > performance.now()) return catalog.result;
    const next = { expires: Infinity, result: runCodexCatalog(config, env).then(body => ({ status: 200, body }), error => {
      const fault = error instanceof PlanningError ? error :
        new PlanningError('MODEL_PLAN_CATALOG_UNAVAILABLE', 503, '无法读取当前 Codex 模型目录。');
      return { status: fault.status, body: { ok: false as const, code: fault.code, message: fault.message } };
    }) };
    catalog = next;
    const reply = await next.result;
    next.expires = performance.now() + (reply.body.ok ? 15_000 : 3_000);
    return reply;
  }

  return async (req: IncomingMessage, res: ServerResponse): Promise<boolean> => {
    const [pathname, params] = (req.url ?? '').split('?', 2);
    if (pathname !== '/api/model-plan' && pathname !== '/api/model-plan/status') return false;
    if (pathname === '/api/model-plan/status' && req.method === 'GET') {
      if (params === 'models=1') {
        const reply = await readCatalog();
        send(res, reply.status, reply.body);
      } else {
        send(res, 200, readiness);
      }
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
      const model = plan.model ?? config.model;

      let call = calls.get(requestId);
      if (call && (call.input !== plan.input || call.formatKey !== plan.formatKey || call.model !== model)) {
        throw new PlanningError('MODEL_PLAN_REQUEST_CONFLICT', 409, '该请求编号已用于另一条指令。');
      }
      if (!call) {
        if (!config.approvedModels.has(model)) throw unapprovedModel();
        if (active) throw new PlanningError('MODEL_PLAN_BUSY', 503, '正在处理另一条真实模型指令。');
        if (launched >= config.requestLimit) {
          throw new PlanningError('MODEL_PLAN_BUDGET_EXHAUSTED', 429, '本次运行的真实模型请求上限已用完。');
        }
        const id = plan.requestId;
        active = true;
        launched++;
        const controller = new AbortController();
        const coarseListeners = new Set<(plan: LggPlan) => void>();
        const started: SharedPlan = {
          requestId: id, input: plan.input, model, formatKey: plan.formatKey, controller, coarseListeners, readers: 0, settled: false,
          reply: runCodexPlan(config, id, plan.input, env, plan.format, controller.signal, plan.image, plan.query,
            plan.model, plan.water, plan.teleport, plan.surface, plan.fireWeather, earlyPlan => {
              if (started.settled || started.coarsePlan) return;
              started.coarsePlan = earlyPlan;
              for (const fn of coarseListeners) {
                try { fn(earlyPlan); } catch {}
              }
            })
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

      const streamNdjson = Boolean(req.headers.accept?.includes('application/x-ndjson'));
      await deliverPlan(res, call, streamNdjson);
    } catch (error) {
      const { status, body } = replyError(error, requestId);
      req.resume();
      send(res, status, body);
    }
    return true;
  };
}
