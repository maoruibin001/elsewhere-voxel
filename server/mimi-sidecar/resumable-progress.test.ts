import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { chmod, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import test, { type TestContext } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { createBoundedProgressDeadline, runCodexPlan } from './codex.ts';
import { readCodexConfig } from './config.ts';
import { createModelPlanHandler, type ModelPlanHandlerOptions } from './handler.ts';
import { configurePlannerClientTimingForTest, requestModelPlan } from '../../src/command/planner/client.ts';

/**
 * Courtyard post-station ("有院墙和两间木屋的驿站") fixture matching the active wire schema.
 */
export const courtyardInnStructure = {
  plan: {
    planId: 'courtyard-two-hut-inn',
    bounds: { min: [-12, 0, -10], max: [12, 12, 10] },
    modules: [
      { moduleId: 'yard-front-wall', bounds: { min: [-12, 0, 9], max: [12, 6, 10] }, dependsOn: [] },
      { moduleId: 'yard-back-wall', bounds: { min: [-12, 0, -10], max: [12, 6, -9] }, dependsOn: [] },
      { moduleId: 'yard-left-wall', bounds: { min: [-12, 0, -9], max: [-11, 6, 9] }, dependsOn: ['yard-front-wall'] },
      { moduleId: 'yard-right-wall', bounds: { min: [11, 0, -9], max: [12, 6, 9] }, dependsOn: ['yard-front-wall'] },
      { moduleId: 'west-hut-floor', bounds: { min: [-10, 0, -7], max: [-2, 1, 3] }, dependsOn: ['yard-left-wall'] },
      { moduleId: 'west-hut-walls', bounds: { min: [-10, 1, -7], max: [-2, 9, 3] }, dependsOn: ['west-hut-floor'] },
      { moduleId: 'west-hut-roof', bounds: { min: [-10, 9, -7], max: [-2, 11, 3] }, dependsOn: ['west-hut-walls'] },
      { moduleId: 'east-hut-floor', bounds: { min: [2, 0, -7], max: [10, 1, 3] }, dependsOn: ['yard-right-wall'] },
      { moduleId: 'east-hut-walls', bounds: { min: [2, 1, -7], max: [10, 9, 3] }, dependsOn: ['east-hut-floor'] },
      { moduleId: 'east-hut-roof', bounds: { min: [2, 9, -7], max: [10, 11, 3] }, dependsOn: ['east-hut-walls'] },
    ],
  },
  modules: [
    {
      moduleId: 'yard-front-wall', revision: 1, description: {
        kind: 'grid-box-v1' as const, materialId: 'stone',
        cutout: { min: [-3, 0, 9], max: [3, 5, 10] },
      },
    },
    { moduleId: 'yard-back-wall', revision: 1, description: { kind: 'grid-box-v1' as const, materialId: 'stone' } },
    { moduleId: 'yard-left-wall', revision: 1, description: { kind: 'grid-box-v1' as const, materialId: 'stone' } },
    { moduleId: 'yard-right-wall', revision: 1, description: { kind: 'grid-box-v1' as const, materialId: 'stone' } },
    { moduleId: 'west-hut-floor', revision: 1, description: { kind: 'grid-box-v1' as const, materialId: 'stone' } },
    {
      moduleId: 'west-hut-walls', revision: 1, description: {
        kind: 'grid-box-v1' as const, materialId: 'stone',
        cutout: { min: [-9, 1, -6], max: [-3, 8, 3] },
      },
    },
    { moduleId: 'west-hut-roof', revision: 1, description: { kind: 'grid-box-v1' as const, materialId: 'stone' } },
    { moduleId: 'east-hut-floor', revision: 1, description: { kind: 'grid-box-v1' as const, materialId: 'stone' } },
    {
      moduleId: 'east-hut-walls', revision: 1, description: {
        kind: 'grid-box-v1' as const, materialId: 'stone',
        cutout: { min: [3, 1, -6], max: [9, 8, 3] },
      },
    },
    { moduleId: 'east-hut-roof', revision: 1, description: { kind: 'grid-box-v1' as const, materialId: 'stone' } },
  ],
};

const defaultModel = 'approved-fixture-model';
const innPrompt = '在我前面建一座有院墙和两间木屋的驿站';

async function createInnCodexFixture(
  t: TestContext,
  mode: 'progressive-inn' | 'stalled' | 'endless-trickle' | 'gated-inn',
  stepDelayMs = 45,
  requestLimit = '1',
) {
  const identityDirectory = await realpath(await mkdtemp(join(tmpdir(), 'elsewhere-inn-fixture-')));
  t.after(() => rm(identityDirectory, { recursive: true, force: true }));
  const spawnLogPath = join(identityDirectory, 'provider-spawns.log');
  const binary = join(identityDirectory, 'codex-inn-fixture.mjs');
  await writeFile(binary, '#!' + process.execPath + '\n' + `
    import { appendFileSync, existsSync } from 'node:fs';
    import { join } from 'node:path';
    import { createInterface } from 'node:readline';
    import { setTimeout } from 'node:timers/promises';

    const mode = ${JSON.stringify(mode)};
    const identity = ${JSON.stringify(identityDirectory)};
    const spawnLogPath = ${JSON.stringify(spawnLogPath)};
    const stepDelayMs = ${JSON.stringify(stepDelayMs)};
    const inn = ${JSON.stringify(courtyardInnStructure)};
    appendFileSync(spawnLogPath, 'spawn:' + process.pid + '\\n');
    const send = value => process.stdout.write(JSON.stringify(value) + '\\n');
    if (mode === 'stalled') setInterval(() => {}, 1_000);

    for await (const line of createInterface({ input: process.stdin })) {
      const { id, method, params } = JSON.parse(line);
      if (mode === 'stalled') continue;
      const respond = result => send({ id, result });
      if (method === 'initialize') respond({ userAgent: 'inn-fixture' });
      if (method === 'account/read') respond({ account: { type: 'chatgpt' } });
      if (method === 'model/list') {
        respond({
          data: [{
            model: ${JSON.stringify(defaultModel)},
            displayName: 'Fixture Sol',
            inputModalities: ['text'],
            additionalSpeedTiers: ['fast'],
            supportedReasoningEfforts: [{ reasoningEffort: 'low' }, { reasoningEffort: 'medium' }],
          }],
        });
      }
      if (method === 'thread/start') {
        respond({
          model: params.model,
          modelProvider: 'openai',
          cwd: params.cwd,
          serviceTier: params.serviceTier,
          approvalPolicy: 'never',
          sandbox: { type: 'readOnly', networkAccess: false },
          thread: { id: 'inn-thread-1', ephemeral: true },
        });
      }
      if (method === 'turn/start') {
        const ref = { threadId: params.threadId, turnId: 'inn-turn-' + params.clientUserMessageId };
        respond({ turn: { id: ref.turnId, serviceTierForTurn: params.serviceTierForTurn } });
        send({ method: 'item/started', params: { ...ref, item: { type: 'reasoning' } } });
        send({ method: 'item/completed', params: { ...ref, item: { type: 'reasoning' } } });

        if (mode === 'endless-trickle') {
          send({ method: 'item/agentMessage/delta', params: { ...ref, delta: '{"action":"structure","color":null,"message":null,' } });
          for (let i = 0; i < 100; i++) {
            await setTimeout(stepDelayMs);
            send({ method: 'item/agentMessage/delta', params: { ...ref, delta: ' ' } });
          }
          continue;
        }

        const payload = { action: 'structure', color: null, message: null, structure: inn };
        const text = JSON.stringify(payload);
        const modulesKeyPos = text.indexOf('"modules":[', text.indexOf('"dependsOn"'));
        const coarsePrefix = text.slice(0, modulesKeyPos + '"modules":['.length);
        send({ method: 'item/agentMessage/delta', params: { ...ref, delta: coarsePrefix } });

        let cursor = coarsePrefix.length;
        for (let i = 0; i < inn.modules.length; i++) {
          await setTimeout(stepDelayMs);
          if (mode === 'gated-inn' && i === 3) {
            while (!existsSync(join(identity, 'release-remaining'))) {
              await setTimeout(10);
            }
          }
          const modStr = JSON.stringify(inn.modules[i]);
          const nextEnd = cursor + modStr.length + (i + 1 < inn.modules.length ? 1 : 0);
          send({ method: 'item/agentMessage/delta', params: { ...ref, delta: text.slice(cursor, nextEnd) } });
          cursor = nextEnd;
        }
        send({ method: 'item/agentMessage/delta', params: { ...ref, delta: text.slice(cursor) } });
        send({ method: 'item/completed', params: { ...ref, item: { type: 'agentMessage', phase: 'final_answer', text } } });
        send({ method: 'turn/completed', params: { threadId: ref.threadId, turn: { id: ref.turnId, status: 'completed', model: params.model, serviceTierForTurn: params.serviceTierForTurn } } });
      }
    }
  `, 'utf8');
  await chmod(binary, 0o700);
  const env = {
    EW_MIMI_CODEX_HOME: identityDirectory,
    EW_MIMI_CODEX_BIN: binary,
    EW_MIMI_MODEL: defaultModel,
    EW_MIMI_REQUEST_LIMIT: requestLimit,
  };
  async function readSpawnCount(): Promise<number> {
    try {
      const content = await readFile(spawnLogPath, 'utf8');
      return content.split('\n').filter(Boolean).length;
    } catch {
      return 0;
    }
  }
  return { env, identityDirectory, readSpawnCount };
}

interface ObservedPacket {
  readonly streamIndex: number;
  readonly seq: number;
  readonly taskId: string;
  readonly requestId: string;
  readonly kind: string;
}

function createInMemoryFetchAdapter(
  handler: ReturnType<typeof createModelPlanHandler>,
  options: { dropFirstStreamAfterLines?: number } = {},
) {
  let planPostCount = 0;
  let cancelPostCount = 0;
  const observedAfterSeqs: string[] = [];
  const observedPackets: ObservedPacket[] = [];

  const mockFetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.pathname + input.search : input.url;
    const method = (init?.method ?? 'GET').toUpperCase();
    const rawHeaders = new Headers(init?.headers);
    const headers: Record<string, string> = {};
    rawHeaders.forEach((v, k) => { headers[k.toLowerCase()] = v; });

    let streamIndex = 0;
    if (url === '/api/model-plan' && method === 'POST') {
      planPostCount++;
      streamIndex = planPostCount;
      if (headers['x-elsewhere-after-seq'] !== undefined) {
        observedAfterSeqs.push(headers['x-elsewhere-after-seq']);
      }
    } else if (url === '/api/model-plan/cancel' && method === 'POST') {
      cancelPostCount++;
    }

    const reqStream = new PassThrough() as PassThrough & {
      url: string;
      method: string;
      headers: Record<string, string>;
      socket: { destroyed: boolean };
    };
    reqStream.url = url;
    reqStream.method = method;
    reqStream.headers = headers;
    reqStream.socket = { destroyed: false };

    const bodyText = typeof init?.body === 'string' ? init.body : '';
    reqStream.end(bodyText);

    const shouldDropThisStream =
      url === '/api/model-plan' &&
      planPostCount === 1 &&
      options.dropFirstStreamAfterLines !== undefined;

    let responseStatus = 200;
    let responseHeaders: Record<string, string> = {};
    let headResolved = false;
    let resolveHead!: () => void;
    const headReady = new Promise<void>(resolve => { resolveHead = resolve; });

    const resEmitter = new EventEmitter();
    let resDestroyed = false;
    let linesSent = 0;
    let streamController: ReadableStreamDefaultController<Uint8Array> | undefined;
    const encoder = new TextEncoder();

    const readable = new ReadableStream<Uint8Array>({
      start(controller) {
        streamController = controller;
      },
      cancel() {
        if (!resDestroyed) {
          resDestroyed = true;
          resEmitter.emit('close');
        }
      },
    });

    const onSignalAbort = () => {
      if (!resDestroyed) {
        resDestroyed = true;
        resEmitter.emit('close');
        try { streamController?.error(new DOMException('Aborted', 'AbortError')); } catch {}
      }
    };
    init?.signal?.addEventListener('abort', onSignalAbort, { once: true });

    const fakeRes = {
      get destroyed() { return resDestroyed; },
      writeHead(status: number, hdrs: Record<string, string> = {}) {
        responseStatus = status;
        responseHeaders = hdrs;
        if (!headResolved) {
          headResolved = true;
          resolveHead();
        }
        return fakeRes;
      },
      write(chunk: string | Uint8Array) {
        if (resDestroyed) return false;
        const text = typeof chunk === 'string' ? chunk : new TextDecoder().decode(chunk);
        if (streamIndex > 0) {
          for (const line of text.split('\n').filter(Boolean)) {
            try {
              const pkt = JSON.parse(line) as Partial<ObservedPacket>;
              if (typeof pkt.seq === 'number' && typeof pkt.taskId === 'string' &&
                  typeof pkt.requestId === 'string' && typeof pkt.kind === 'string') {
                observedPackets.push({
                  streamIndex,
                  seq: pkt.seq,
                  taskId: pkt.taskId,
                  requestId: pkt.requestId,
                  kind: pkt.kind,
                });
              }
            } catch {}
          }
        }
        try { streamController?.enqueue(encoder.encode(text)); } catch {}
        if (shouldDropThisStream) {
          linesSent += text.split('\n').filter(Boolean).length;
          if (linesSent >= options.dropFirstStreamAfterLines!) {
            resDestroyed = true;
            resEmitter.emit('close');
            try { streamController?.close(); } catch {}
          }
        }
        return true;
      },
      end(chunk?: string | Uint8Array) {
        if (chunk !== undefined && !resDestroyed) {
          const text = typeof chunk === 'string' ? chunk : new TextDecoder().decode(chunk);
          try { streamController?.enqueue(encoder.encode(text)); } catch {}
        }
        if (!headResolved) {
          headResolved = true;
          resolveHead();
        }
        if (!resDestroyed) {
          resDestroyed = true;
          resEmitter.emit('close');
          try { streamController?.close(); } catch {}
        }
        return fakeRes;
      },
      once(event: string, listener: (...args: unknown[]) => void) {
        resEmitter.once(event, listener);
        return fakeRes;
      },
      off(event: string, listener: (...args: unknown[]) => void) {
        resEmitter.off(event, listener);
        return fakeRes;
      },
    };

    void handler(reqStream as unknown as IncomingMessage, fakeRes as unknown as ServerResponse);
    await headReady;
    if (init?.signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    return new Response(readable, { status: responseStatus, headers: responseHeaders });
  };

  return {
    mockFetch,
    get planPostCount() { return planPostCount; },
    get cancelPostCount() { return cancelPostCount; },
    get observedAfterSeqs() { return observedAfterSeqs.slice(); },
    get observedPackets() { return observedPackets.slice(); },
  };
}

test('bounded progress watchdog fails stalled turns at idleTimeoutMs, lets active progress exceed idleTimeoutMs, and caps endless trickling at maxTotalTimeoutMs', async t => {
  const stallWatchdog = createBoundedProgressDeadline({ idleTimeoutMs: 60, maxTotalTimeoutMs: 400 });
  await wait(110);
  assert.equal(stallWatchdog.signal.aborted, true);
  assert.equal(stallWatchdog.isCancelled(), false);
  stallWatchdog.dispose();

  const { env: stalledEnv } = await createInnCodexFixture(t, 'stalled');
  await assert.rejects(
    runCodexPlan(
      readCodexConfig(stalledEnv), 'inn-stall-1', innPrompt, stalledEnv, true,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      { watchdogOptions: { idleTimeoutMs: 120, maxTotalTimeoutMs: 600 } },
    ),
    { code: 'MODEL_PLAN_TIMEOUT', status: 504 },
  );

  const { env: progressiveEnv, readSpawnCount: readProgressiveSpawns } = await createInnCodexFixture(t, 'progressive-inn', 80);
  const progressPhases: string[] = [];
  const streamedModuleIds: string[] = [];
  let coarseId: string | undefined;
  const startedAt = performance.now();
  const receipt = await runCodexPlan(
    readCodexConfig(progressiveEnv), 'inn-progressive-1', innPrompt, progressiveEnv, true,
    undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
    {
      onCoarsePlan: plan => { coarseId = plan.planId; },
      onModuleReady: mod => { streamedModuleIds.push(mod.moduleId); },
      onProgress: prog => { progressPhases.push(prog.phase); },
      watchdogOptions: { idleTimeoutMs: 700, maxTotalTimeoutMs: 6_000 },
    },
  );
  const elapsed = performance.now() - startedAt;
  assert.ok(elapsed > 700, `Expected elapsed (${elapsed}ms) to exceed idleTimeoutMs (700ms)`);
  assert.equal(coarseId, 'courtyard-two-hut-inn');
  assert.equal(streamedModuleIds.length, courtyardInnStructure.modules.length);
  assert.equal(new Set(streamedModuleIds).size, courtyardInnStructure.modules.length);
  assert.ok(progressPhases.includes('coarse-ready'));
  assert.ok(progressPhases.includes('modules-streaming'));
  assert.equal(receipt.result.kind, 'structure');
  assert.equal(await readProgressiveSpawns(), 1);

  const { env: trickleEnv } = await createInnCodexFixture(t, 'endless-trickle', 50);
  const tricklePhases: string[] = [];
  await assert.rejects(
    runCodexPlan(
      readCodexConfig(trickleEnv), 'inn-trickle-1', innPrompt, trickleEnv, true,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      {
        onProgress: prog => { tricklePhases.push(prog.phase); },
        watchdogOptions: { idleTimeoutMs: 600, maxTotalTimeoutMs: 1_100 },
      },
    ),
    { code: 'MODEL_PLAN_TIMEOUT', status: 504 },
  );
  assert.ok(tricklePhases.includes('drafting'), `Expected trickle fixture to reach drafting before hard cap: ${JSON.stringify(tricklePhases)}`);
});

test('courtyard inn auto-resumes after mid-stream disconnect with monotonic seq, single A6 charge, 409 tier conflict, and zero duplicates', async t => {
  const { env, readSpawnCount } = await createInnCodexFixture(t, 'progressive-inn', 35, '1');
  const handlerOptions: ModelPlanHandlerOptions = {
    idleTimeoutMs: 1_200,
    maxTotalTimeoutMs: 8_000,
    detachGraceMs: 3_000,
  };
  const handler = createModelPlanHandler(env, handlerOptions);
  const adapter = createInMemoryFetchAdapter(handler, { dropFirstStreamAfterLines: 8 });
  const originalFetch = globalThis.fetch;
  const resetTiming = configurePlannerClientTimingForTest({
    idleTimeoutMs: 1_500,
    maxTotalTimeoutMs: 8_000,
    maxResumes: 3,
    resumeBackoffMs: 15,
  });
  globalThis.fetch = adapter.mockFetch as typeof fetch;
  try {
    const timeline: string[] = [];
    const receivedModules: string[] = [];
    const reply = await requestModelPlan('inn-resume-1', innPrompt, {
      accepts: 'structure-v1',
      serviceTier: 'priority',
      reasoningEffort: 'medium',
      onPlanStage(ev) { timeline.push(`stage:${ev.stage}`); },
      onCoarsePlan(plan) { timeline.push(`coarse:${plan.planId}`); },
      onModuleReady(mod) {
        timeline.push(`module:${mod.moduleId}`);
        receivedModules.push(mod.moduleId);
      },
    });
    assert.ok(reply.ok, JSON.stringify(reply));
    assert.equal(reply.result.kind, 'structure');
    assert.equal(reply.route.serviceTier, 'priority');
    assert.equal(reply.route.requestedReasoningEffort, 'medium');

    assert.equal(await readSpawnCount(), 1, 'Expected exactly 1 provider spawn (no restart on reconnect)');
    assert.equal(adapter.planPostCount, 2, `Expected exactly 2 POSTs (initial + 1 auto-resume), got ${adapter.planPostCount}`);
    const stream1Packets = adapter.observedPackets.filter(p => p.streamIndex === 1);
    const stream2Packets = adapter.observedPackets.filter(p => p.streamIndex === 2);
    assert.equal(stream1Packets.length, 8);
    assert.ok(stream2Packets.length > 0);
    assert.deepEqual(stream1Packets.map(p => p.seq), [1, 2, 3, 4, 5, 6, 7, 8]);
    assert.equal(adapter.observedAfterSeqs[0], '0');
    assert.equal(adapter.observedAfterSeqs[1], '8');
    assert.equal(stream2Packets[0]?.seq, 9);
    for (let i = 1; i < stream2Packets.length; i++) {
      assert.equal(stream2Packets[i]!.seq, stream2Packets[i - 1]!.seq + 1);
    }
    assert.equal(stream2Packets.at(-1)?.kind, 'final');
    assert.equal(new Set(adapter.observedPackets.map(p => p.taskId)).size, 1);

    const coarseIdx = timeline.indexOf('coarse:courtyard-two-hut-inn');
    const firstModIdx = timeline.findIndex(item => item.startsWith('module:'));
    assert.ok(coarseIdx >= 0 && firstModIdx > coarseIdx, `Coarse must precede modules: ${JSON.stringify(timeline)}`);
    assert.deepEqual(receivedModules, courtyardInnStructure.modules.map(m => m.moduleId));

    // Retry idempotency with identical tier & effort
    const retry = await requestModelPlan('inn-resume-1', innPrompt, {
      accepts: 'structure-v1',
      serviceTier: 'priority',
      reasoningEffort: 'medium',
    });
    assert.deepEqual(retry, reply);
    assert.equal(await readSpawnCount(), 1);

    // Same requestId with different serviceTier fails closed with 409 MODEL_PLAN_REQUEST_CONFLICT
    const tierConflict = await requestModelPlan('inn-resume-1', innPrompt, {
      accepts: 'structure-v1',
      serviceTier: 'default',
      reasoningEffort: 'medium',
    });
    assert.equal(tierConflict.ok, false);
    if (!tierConflict.ok) assert.equal(tierConflict.code, 'MODEL_PLAN_REQUEST_CONFLICT');

    // Same requestId with different input fails closed with 409 MODEL_PLAN_REQUEST_CONFLICT
    const inputConflict = await requestModelPlan('inn-resume-1', '造一间别的小屋', {
      accepts: 'structure-v1',
      serviceTier: 'priority',
      reasoningEffort: 'medium',
    });
    assert.equal(inputConflict.ok, false);
    if (!inputConflict.ok) assert.equal(inputConflict.code, 'MODEL_PLAN_REQUEST_CONFLICT');

    // Budget unchanged (EW_MIMI_REQUEST_LIMIT = 1): second distinct requestId is rejected with 429
    const overBudget = await requestModelPlan('inn-second-2', innPrompt, { accepts: 'structure-v1' });
    assert.equal(overBudget.ok, false);
    if (!overBudget.ok) assert.equal(overBudget.code, 'MODEL_PLAN_BUDGET_EXHAUSTED');
    assert.equal(await readSpawnCount(), 1);
  } finally {
    globalThis.fetch = originalFetch;
    resetTiming();
  }
});

test('client validates incremental seq, rejects foreign requestId/taskId packets, and suppresses late receipts after cancellation', async () => {
  const originalFetch = globalThis.fetch;
  const resetTiming = configurePlannerClientTimingForTest({
    idleTimeoutMs: 500,
    maxTotalTimeoutMs: 2_000,
    maxResumes: 1,
    resumeBackoffMs: 10,
  });
  const requestId = 'corr-test-1';
  const taskId = 'task-good-1';
  const rawOutput = JSON.stringify({ action: 'structure', color: null, message: null, structure: courtyardInnStructure });
  const route = { kind: 'codex', provider: 'openai', model: defaultModel, threadId: 't1', turnId: 'u1' };

  try {
    const mixedPackets = [
      { kind: 'plan-stage', seq: 1, requestId, taskId, event: { stage: 'turn-started', model: defaultModel } },
      { kind: 'coarse-plan', seq: 2, requestId: 'foreign-req', taskId, plan: courtyardInnStructure.plan },
      { kind: 'coarse-plan', seq: 2, requestId, taskId, plan: courtyardInnStructure.plan },
      { kind: 'module-ready', seq: 2, requestId, taskId, module: courtyardInnStructure.modules[0] },
      { kind: 'module-ready', seq: 3, requestId, taskId: 'task-foreign-99', module: courtyardInnStructure.modules[0] },
      { kind: 'module-ready', seq: 3, requestId, taskId, module: courtyardInnStructure.modules[0] },
      { kind: 'module-ready', seq: 4, requestId, taskId, module: courtyardInnStructure.modules[1] },
      {
        kind: 'final', seq: 5, requestId, taskId, status: 200,
        body: { ok: true, requestId, route, result: { kind: 'structure', ...courtyardInnStructure }, rawOutput },
      },
    ];
    globalThis.fetch = (async () => new Response(mixedPackets.map(p => JSON.stringify(p) + '\n').join(''), {
      headers: { 'Content-Type': 'application/x-ndjson' },
    })) as typeof fetch;

    const seenModules: string[] = [];
    let coarseCount = 0;
    const okRes = await requestModelPlan(requestId, innPrompt, {
      accepts: 'structure-v1',
      onCoarsePlan() { coarseCount++; },
      onModuleReady(mod) { seenModules.push(mod.moduleId); },
    });
    assert.ok(okRes.ok, JSON.stringify(okRes));
    assert.equal(coarseCount, 1);
    assert.deepEqual(seenModules, ['yard-front-wall', 'yard-back-wall']);

    const abort = new AbortController();
    let cancelHit = false;
    globalThis.fetch = (async (url: string | URL) => {
      if (String(url) === '/api/model-plan/cancel') {
        cancelHit = true;
        return Response.json({ ok: true, requestId, cancelled: true });
      }
      const latePackets = [
        { kind: 'plan-stage', seq: 1, requestId, taskId, event: { stage: 'turn-started', model: defaultModel } },
        { kind: 'coarse-plan', seq: 2, requestId, taskId, plan: courtyardInnStructure.plan },
        { kind: 'module-ready', seq: 3, requestId, taskId, module: courtyardInnStructure.modules[0] },
        {
          kind: 'final', seq: 4, requestId, taskId, status: 200,
          body: { ok: true, requestId, route, result: { kind: 'structure', ...courtyardInnStructure }, rawOutput },
        },
      ];
      return new Response(latePackets.map(p => JSON.stringify(p) + '\n').join(''), {
        headers: { 'Content-Type': 'application/x-ndjson' },
      });
    }) as typeof fetch;

    const lateEvents: string[] = [];
    const cancelledRes = await requestModelPlan(requestId, innPrompt, {
      accepts: 'structure-v1',
      signal: abort.signal,
      onCoarsePlan() {
        lateEvents.push('coarse');
        abort.abort();
      },
      onModuleReady(mod) { lateEvents.push(`late-module:${mod.moduleId}`); },
    });
    assert.equal(cancelledRes.ok, false);
    if (!cancelledRes.ok) assert.equal(cancelledRes.code, 'MODEL_PLAN_CANCELLED');
    assert.deepEqual(lateEvents, ['coarse']);
    assert.equal(cancelHit, true);
  } finally {
    globalThis.fetch = originalFetch;
    resetTiming();
  }
});

test('explicit cancellation via client abort kills resumable sidecar task immediately and retains terminal MODEL_PLAN_CANCELLED on reconnect', async t => {
  const { env, readSpawnCount } = await createInnCodexFixture(t, 'gated-inn', 20, '2');
  const handler = createModelPlanHandler(env, {
    idleTimeoutMs: 1_200,
    maxTotalTimeoutMs: 6_000,
    detachGraceMs: 5_000,
  });
  const adapter = createInMemoryFetchAdapter(handler);
  const originalFetch = globalThis.fetch;
  const resetTiming = configurePlannerClientTimingForTest({
    idleTimeoutMs: 1_500,
    maxTotalTimeoutMs: 6_000,
    maxResumes: 2,
    resumeBackoffMs: 10,
  });
  globalThis.fetch = adapter.mockFetch as typeof fetch;
  try {
    const abort = new AbortController();
    const seen: string[] = [];
    const cancelled = await requestModelPlan('inn-cancel-1', innPrompt, {
      accepts: 'structure-v1',
      signal: abort.signal,
      onCoarsePlan() { seen.push('coarse'); },
      onModuleReady(mod) {
        seen.push(mod.moduleId);
        if (mod.moduleId === 'yard-back-wall') abort.abort();
      },
    });
    assert.equal(cancelled.ok, false);
    if (!cancelled.ok) assert.equal(cancelled.code, 'MODEL_PLAN_CANCELLED');
    assert.equal(adapter.cancelPostCount >= 1, true);
    assert.deepEqual(seen, ['coarse', 'yard-front-wall', 'yard-back-wall']);
    assert.equal(await readSpawnCount(), 1);

    const rejoin = await requestModelPlan('inn-cancel-1', innPrompt, { accepts: 'structure-v1' });
    assert.equal(rejoin.ok, false);
    if (!rejoin.ok) assert.equal(rejoin.code, 'MODEL_PLAN_CANCELLED');
    assert.equal(await readSpawnCount(), 1);
  } finally {
    globalThis.fetch = originalFetch;
    resetTiming();
  }
});

test('malformed high-seq packets do not poison resume checkpoint or watchdog, preserve valid final clarification, keep legacy streams working, and reject partial bindings', async () => {
  const originalFetch = globalThis.fetch;
  const resetTiming = configurePlannerClientTimingForTest({
    idleTimeoutMs: 500,
    maxTotalTimeoutMs: 2_000,
    maxResumes: 1,
    resumeBackoffMs: 10,
  });
  const requestId = 'bad-seq-guard-1';
  const taskId = 'task-guard-1';
  const clarifyMessage = '请问驿站的大门朝哪边开？';
  const rawOutput = JSON.stringify({ action: 'clarify', color: null, message: clarifyMessage, structure: null });
  const route = { kind: 'codex', provider: 'openai', model: defaultModel, threadId: 't-guard', turnId: 'u-guard' };
  const validClarificationBody = {
    ok: true,
    requestId,
    route,
    result: { kind: 'clarification', message: clarifyMessage },
    rawOutput,
  };

  try {
    const poisonedPackets = [
      { kind: 'plan-stage', seq: 1, requestId, taskId, event: { stage: 'drafting' } },
      { kind: 'task-progress', seq: 400, requestId, taskId, progress: { bad: true } },
      { kind: 'final', seq: 2, requestId, taskId, status: 200, body: validClarificationBody },
    ];
    globalThis.fetch = (async () => new Response(poisonedPackets.map(p => JSON.stringify(p) + '\n').join(''), {
      headers: { 'Content-Type': 'application/x-ndjson' },
    })) as typeof fetch;

    const poisonedStages: string[] = [];
    const poisonedRes = await requestModelPlan(requestId, innPrompt, {
      accepts: 'structure-v1',
      onPlanStage(ev) { poisonedStages.push(ev.stage); },
    });
    assert.equal(poisonedRes.ok, true, JSON.stringify(poisonedRes));
    if (poisonedRes.ok) assert.deepEqual(poisonedRes.result, { kind: 'clarification', message: clarifyMessage });
    assert.deepEqual(poisonedStages, ['drafting']);

    const seenAfterSeqs: string[] = [];
    let attempt = 0;
    globalThis.fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
      attempt++;
      const headers = new Headers(init?.headers);
      seenAfterSeqs.push(headers.get('x-elsewhere-after-seq') ?? '');
      const lines = attempt === 1
        ? [
          { kind: 'plan-stage', seq: 1, requestId, taskId, event: { stage: 'drafting' } },
          { kind: 'task-progress', seq: 400, requestId, taskId, progress: { bad: true } },
        ]
        : [
          { kind: 'final', seq: 2, requestId, taskId, status: 200, body: validClarificationBody },
        ];
      return new Response(lines.map(p => JSON.stringify(p) + '\n').join(''), {
        headers: { 'Content-Type': 'application/x-ndjson' },
      });
    }) as typeof fetch;

    const resumedRes = await requestModelPlan(requestId, innPrompt, {
      accepts: 'structure-v1',
      onPlanStage() {},
    });
    assert.equal(resumedRes.ok, true, JSON.stringify(resumedRes));
    assert.deepEqual(seenAfterSeqs, ['0', '1']);

    const legacyPackets = [
      { kind: 'plan-stage', requestId, event: { stage: 'drafting' } },
      { kind: 'final', status: 200, body: validClarificationBody },
    ];
    globalThis.fetch = (async () => new Response(legacyPackets.map(p => JSON.stringify(p) + '\n').join(''), {
      headers: { 'Content-Type': 'application/x-ndjson' },
    })) as typeof fetch;

    const legacyStages: string[] = [];
    const legacyRes = await requestModelPlan(requestId, innPrompt, {
      accepts: 'structure-v1',
      onPlanStage(ev) { legacyStages.push(ev.stage); },
    });
    assert.equal(legacyRes.ok, true, JSON.stringify(legacyRes));
    assert.deepEqual(legacyStages, ['drafting']);

    const partialBindingCases: readonly unknown[][] = [
      [
        { kind: 'plan-stage', seq: 1, requestId, event: { stage: 'drafting' } },
        { kind: 'final', seq: 2, requestId, status: 200, body: validClarificationBody },
      ],
      [
        { kind: 'plan-stage', taskId, requestId, event: { stage: 'drafting' } },
        { kind: 'final', taskId, requestId, status: 200, body: validClarificationBody },
      ],
      [
        { kind: 'final', seq: 2, taskId, status: 200, body: validClarificationBody },
      ],
    ];
    const resetNoResume = configurePlannerClientTimingForTest({ maxResumes: 0 });
    try {
      for (const packets of partialBindingCases) {
        globalThis.fetch = (async () => new Response(packets.map(p => JSON.stringify(p) + '\n').join(''), {
          headers: { 'Content-Type': 'application/x-ndjson' },
        })) as typeof fetch;
        const partialStages: string[] = [];
        const rejected = await requestModelPlan(requestId, innPrompt, {
          accepts: 'structure-v1',
          onPlanStage(ev) { partialStages.push(ev.stage); },
        });
        assert.equal(rejected.ok, false, `Partial binding should be rejected: ${JSON.stringify(packets)}`);
        if (!rejected.ok) assert.equal(rejected.code, 'MODEL_PLAN_UNAVAILABLE');
        assert.deepEqual(partialStages, []);
      }
    } finally {
      resetNoResume();
    }
  } finally {
    globalThis.fetch = originalFetch;
    resetTiming();
  }
});
