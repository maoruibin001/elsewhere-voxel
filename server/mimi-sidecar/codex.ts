import { spawn } from 'node:child_process';
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import type {
  ModelCatalogStatus, ModelFireWeatherContext, ModelReasoningEffort, ModelServiceTier, ModelSurfaceContext, ModelTeleportContext, ModelWaterContext,
} from '../../src/contracts/services/planner.ts';
import { fireWeatherAuthorizationFailure, readModelFireWeatherContext } from '../../src/command/planner/fire-weather-candidate.ts';
import {
  isRecord, maxModelProtocolBytes, parseModelOutput, type ModelImageMode, type ModelQueryMode, type ModelResult, type ModelRoute, type ModelWireFormat,
} from '../../src/command/planner/protocol.ts';
import { readModelSurfaceContext, surfaceAuthorizationFailure, surfacePlayerRequest } from '../../src/command/planner/surface-candidate.ts';
import { readModelTeleportContext, teleportAuthorizationFailure } from '../../src/command/planner/teleport-candidate.ts';
import type { CodexConfig } from './config.ts';
import { readCodexModels, unavailableModel, unapprovedModel } from './catalog.ts';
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

async function* protocolLines(source: AsyncIterable<Buffer>) {
  let received = 0;
  let rest = '';
  const decoder = new StringDecoder('utf8');
  for await (const chunk of source) {
    received += chunk.length;
    if (received > maxModelProtocolBytes) throw providerFailed();
    rest += decoder.write(chunk);
    let newline = rest.indexOf('\n');
    while (newline >= 0) {
      const line = rest.slice(0, newline);
      rest = rest.slice(newline + 1);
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
}

interface ImageTurn {
  readonly mode: ModelImageMode;
  readonly references: readonly ReferenceImage[];
}

export interface RunCodexPlanOptions {
  readonly serviceTier?: ModelServiceTier;
  readonly reasoningEffort?: ModelReasoningEffort;
  readonly onTurnDispatch?: (threadId?: string) => void | Promise<void>;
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
  const deadline = AbortSignal.timeout(27_000);
  const signal = cancellation ? AbortSignal.any([cancellation, deadline]) : deadline;
  function aborted(): PlanningError {
    if (cancellation?.aborted && signal.reason === cancellation.reason) return planCancelled();
    return new PlanningError('MODEL_PLAN_TIMEOUT', 504, '真实模型规划超时。');
  }
  if (signal.aborted) throw aborted();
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
    );
    if (signal.aborted) throw aborted();
    return receipt;
  } catch (error) {
    if (dispatchFailed) throw error;
    if (signal.aborted) throw aborted();
    if (error instanceof PlanningError) throw error;
    throw providerFailed();
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

interface CodexProtocol {
  rpc(method: string, params: object): Promise<Record<string, unknown>>;
  read(): Promise<Record<string, unknown>>;
  captureEvents(): Record<string, unknown>[];
}

async function withCodexProtocol<T>(config: CodexConfig, env: NodeJS.ProcessEnv, cwd: string, signal: AbortSignal,
  action: (protocol: CodexProtocol) => Promise<T>): Promise<T> {
  const child = spawn(config.binary, launchFlags, {
    cwd, signal, killSignal: 'SIGKILL', stdio: ['pipe', 'pipe', 'ignore'],
    env: {
      PATH: env.PATH, HOME: env.HOME, USER: env.USER, LOGNAME: env.LOGNAME,
      LANG: env.LANG, TMPDIR: env.TMPDIR, CODEX_HOME: config.identityDirectory,
    },
  });
  let childError: Error | undefined;
  child.on('error', error => { childError = error; });
  child.stdin.on('error', error => { childError = error; });
  const closed = new Promise<void>(resolve => child.once('close', () => resolve()));
  const packets = protocolLines(child.stdout);
  let nextId = 0;
  let turnEvents: Record<string, unknown>[] | undefined;

  function write(packet: object): void {
    child.stdin.write(JSON.stringify(packet) + '\n');
  }

  async function read(): Promise<Record<string, unknown>> {
    const next = await packets.next();
    if (next.done || childError) throw providerFailed();
    if (next.value.id !== undefined && typeof next.value.method === 'string') throw providerFailed();
    return next.value;
  }

  async function rpc(method: string, params: object): Promise<Record<string, unknown>> {
    const id = ++nextId;
    write({ method, id, params });
    for (;;) {
      const packet = await read();
      if (packet.id === id) {
        if (packet.error || !isRecord(packet.result)) throw providerFailed();
        return packet.result;
      }
      turnEvents?.push(packet);
    }
  }

  try {
    await rpc('initialize', {
      clientInfo: { name: 'elsewhere_voxel_mimi', title: 'Elsewhere Voxel', version: '0.5' },
      capabilities: null,
    });
    write({ method: 'initialized' });

    const { account } = await rpc('account/read', { refreshToken: false });
    if (!isRecord(account) || account.type !== 'chatgpt') {
      throw new PlanningError('MODEL_PLAN_LOGIN_REQUIRED', 503, '请先在已授权的 MIMI 会话中登录 Codex。');
    }
    return await action({ rpc, read, captureEvents() { return turnEvents = []; } });
  } finally {
    turnEvents = undefined;
    child.stdin.end();
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    child.stdout.destroy();
    await packets.return(undefined);
    await closed;
  }
}

export async function runCodexCatalog(config: CodexConfig, env: NodeJS.ProcessEnv): Promise<ModelCatalogStatus> {
  const signal = AbortSignal.timeout(12_000);
  const directory = await mkdtemp(join(tmpdir(), 'elsewhere-mimi-models-'));
  try {
    const cwd = await realpath(directory);
    return await withCodexProtocol(config, env, cwd, signal, async ({ rpc }) => {
      const approved = config.useSubscriptionCatalog ? undefined : config.approvedModels;
      const available = await readCodexModels(rpc, approved);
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
    });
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
): Promise<CodexPlanReceipt> {
  const { instructions, outputSchema } = codexPlanningFormat(format, imageMode, query, water, teleport, surface, fireWeather);
  const userText = input || '仅分析这些参考图的构图、布局和可见细节。';
  const edit = typeof format === 'object' && !imageMode && query !== 'only';
  const playerText = fireWeather
    ? JSON.stringify({ playerRequest: userText, fireWeatherContext: fireWeather })
    : surface
      ? JSON.stringify({ playerRequest: surfacePlayerRequest(input), surfaceContext: surface })
      : edit || water || teleport
        ? JSON.stringify({
            playerRequest: userText, editContext: edit ? format.editContext : undefined, waterContext: water,
            teleportContext: teleport ? { targets: teleport.targets } : undefined,
          })
        : userText;

  return withCodexProtocol(config, env, cwd, signal, async ({ rpc, read, captureEvents }) => {
    let effort: ModelReasoningEffort | undefined = reasoningEffort ?? 'low';
    if (checkCatalogCapabilities) {
      const models = await readCodexModels(rpc, new Set([model]));
      const selected = models.get(model);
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
    let output: string | undefined;
    let cursor = 0;

    for (;;) {
      const packet = cursor < turnEvents.length ? turnEvents[cursor++]! : await read();
      const { method, params } = packet;
      if (!isRecord(params) || params.threadId !== threadId) continue;
      if (method === 'model/rerouted' && params.turnId === turnId) throw unverifiedRoute();
      if ((method === 'item/started' || method === 'item/completed') && params.turnId === turnId) {
        if (!isRecord(params.item)) throw providerFailed();
        const { type, text, phase } = params.item;
        if (type !== 'agentMessage' && type !== 'reasoning' && type !== 'userMessage') throw providerFailed();
        if (method === 'item/completed' && type === 'agentMessage' &&
            (phase === null || phase === 'final_answer') && typeof text === 'string') {
          output = text;
        }
      }
      if (method === 'turn/completed' && isRecord(params.turn) && params.turn.id === turnId) {
        verifyTurnRoute(params.turn, model, serviceTier, reasoningEffort);
        verifiedTurnServiceTier = readEchoedServiceTier(params.turn) ?? verifiedTurnServiceTier;
        if (params.turn.status !== 'completed' || output === undefined) throw providerFailed();
        const result = parseModelOutput(output, format, imageMode, query, water, teleport, surface, fireWeather);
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
          rawOutput: output,
          ...(verifiedThreadServiceTier && { verifiedThreadServiceTier }),
          ...(verifiedTurnServiceTier && { verifiedTurnServiceTier }),
        };
      }
    }
  });
}
