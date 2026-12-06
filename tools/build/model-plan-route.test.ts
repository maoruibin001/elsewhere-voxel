import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { chmod, mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { loadModelPlanRoute } from './model-plan-route.ts';

function invokeRoute(
  route: Awaited<ReturnType<typeof loadModelPlanRoute>>,
  options: {
    url: string;
    method: string;
    port?: number;
    headers?: Record<string, string>;
    body?: string;
    onChunk?: (text: string) => void;
  },
) {
  const pathname = new URL(options.url, 'http://127.0.0.1').pathname;
  const handler = route(pathname);
  if (!handler) {
    return Promise.resolve({ matched: false as const, status: 404, headers: {} as Record<string, string>, text: '' });
  }
  const req = new PassThrough() as PassThrough & {
    url: string;
    method: string;
    headers: Record<string, string>;
    socket: { localPort?: number; destroyed: boolean };
  };
  req.url = options.url;
  req.method = options.method;
  req.headers = Object.fromEntries(Object.entries(options.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
  req.socket = { localPort: options.port ?? 29341, destroyed: false };
  req.end(options.body ?? '');

  const ee = new EventEmitter();
  let status = 200;
  const outHeaders: Record<string, string> = {};
  let headersSent = false;
  let writableEnded = false;
  let destroyed = false;
  let text = '';

  const res = {
    get headersSent() { return headersSent; },
    get writableEnded() { return writableEnded; },
    get destroyed() { return destroyed; },
    setHeader(name: string, value: string) {
      outHeaders[name.toLowerCase()] = value;
    },
    writeHead(code: number, hdrs: Record<string, string> = {}) {
      status = code;
      headersSent = true;
      for (const [k, v] of Object.entries(hdrs)) outHeaders[k.toLowerCase()] = v;
      return res;
    },
    write(chunk: string | Uint8Array) {
      if (destroyed) return false;
      const piece = typeof chunk === 'string' ? chunk : new TextDecoder().decode(chunk);
      text += piece;
      options.onChunk?.(piece);
      return true;
    },
    end(chunk?: string | Uint8Array) {
      if (chunk !== undefined && !destroyed) {
        const piece = typeof chunk === 'string' ? chunk : new TextDecoder().decode(chunk);
        text += piece;
        options.onChunk?.(piece);
      }
      headersSent = true;
      writableEnded = true;
      if (!destroyed) {
        destroyed = true;
        ee.emit('close');
      }
      return res;
    },
    destroy() {
      if (!destroyed) {
        destroyed = true;
        ee.emit('close');
      }
    },
    once(event: string, listener: (...args: unknown[]) => void) {
      ee.once(event, listener);
      return res;
    },
    off(event: string, listener: (...args: unknown[]) => void) {
      ee.off(event, listener);
      return res;
    },
  };

  return handler(req as unknown as IncomingMessage, res as unknown as ServerResponse).then(() => ({
    matched: true as const,
    status,
    headers: outHeaders,
    text,
  }));
}

test('model-plan-route dispatches /api/model-plan/cancel with Host/Origin/method guards, interrupts active synthetic STDIO turn, and unblocks next request', async (t) => {
  const stage = await realpath(await mkdtemp(join(tmpdir(), 'elsewhere-route-unit-')));
  t.after(() => rm(stage, { recursive: true, force: true }));
  const binary = join(stage, 'codex-route-fixture.mjs');
  await writeFile(binary, '#!' + process.execPath + '\n' + `
    import { createInterface } from 'node:readline';
    import { setTimeout } from 'node:timers/promises';

    const send = value => process.stdout.write(JSON.stringify(value) + '\\n');
    for await (const line of createInterface({ input: process.stdin })) {
      const { id, method, params } = JSON.parse(line);
      const respond = result => send({ id, result });
      if (method === 'initialize') respond({ userAgent: 'route-fixture' });
      if (method === 'account/read') respond({ account: { type: 'chatgpt' } });
      if (method === 'thread/start') {
        respond({
          model: params.model, modelProvider: 'openai', cwd: params.cwd, serviceTier: params.serviceTier,
          approvalPolicy: 'never', sandbox: { type: 'readOnly', networkAccess: false },
          thread: { id: 'route-thread-1', ephemeral: true },
        });
      }
      if (method === 'turn/start') {
        const ref = { threadId: params.threadId, turnId: 'route-turn-' + params.clientUserMessageId };
        respond({ turn: { id: ref.turnId } });
        send({ method: 'item/started', params: { ...ref, item: { type: 'reasoning' } } });
        send({ method: 'item/completed', params: { ...ref, item: { type: 'reasoning' } } });
        if (params.clientUserMessageId === 'route-build-1') {
          await setTimeout(10_000);
          continue;
        }
        const text = JSON.stringify({
          action: 'structure', color: null, message: null,
          structure: {
            plan: {
              planId: 'stone-bridge-1',
              bounds: { min: [-2, 0, -2], max: [2, 2, 2] },
              modules: [{ moduleId: 'bridge-deck', bounds: { min: [-2, 0, -2], max: [2, 2, 2] }, dependsOn: [] }],
            },
            modules: [{ moduleId: 'bridge-deck', revision: 1, description: { kind: 'grid-box-v1', materialId: 'stone' } }],
          },
        });
        send({ method: 'item/completed', params: { ...ref, item: { type: 'agentMessage', phase: 'final_answer', text } } });
        send({ method: 'turn/completed', params: { threadId: ref.threadId, turn: { id: ref.turnId, status: 'completed', model: params.model } } });
      }
    }
  `, 'utf8');
  await chmod(binary, 0o700);

  await mkdir(join(stage, '.server'));
  const handlerUrl = pathToFileURL(join(process.cwd(), 'server/mimi-sidecar/handler.ts')).href;
  await writeFile(join(stage, '.server/model-plan.mjs'), `
    import { createModelPlanHandler as createRealHandler } from ${JSON.stringify(handlerUrl)};
    export function createModelPlanHandler() {
      return createRealHandler({
        EW_MIMI_CODEX_HOME: ${JSON.stringify(stage)},
        EW_MIMI_CODEX_BIN: ${JSON.stringify(binary)},
        EW_MIMI_MODEL: 'approved-fixture-model',
        EW_MIMI_REQUEST_LIMIT: '2',
      }, { idleTimeoutMs: 2_000, maxTotalTimeoutMs: 12_000, detachGraceMs: 5_000 });
    }
  `, 'utf8');

  const route = await loadModelPlanRoute(stage);
  const port = 29341;
  const host = `127.0.0.1:${port}`;
  const origin = `http://${host}`;

  // Unknown subpath remains unmatched (404)
  assert.equal(route('/api/model-plan/other'), undefined);

  // Method guard on cancel
  const getCancel = await invokeRoute(route, {
    url: '/api/model-plan/cancel',
    method: 'GET',
    port,
    headers: { Host: host, Origin: origin },
  });
  assert.equal(getCancel.status, 405);
  assert.equal(getCancel.headers.allow, 'POST');

  // Host / Origin / Sec-Fetch-Site guards on cancel
  const deniedHeaderCases: readonly Record<string, string>[] = [
    { Host: host },
    { Host: host, Origin: 'https://external.invalid' },
    { Host: 'external.invalid', Origin: origin },
    { Host: host, Origin: origin, 'Sec-Fetch-Site': 'cross-site' },
  ];
  for (const headers of deniedHeaderCases) {
    const denied = await invokeRoute(route, {
      url: '/api/model-plan/cancel',
      method: 'POST',
      port,
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ requestId: 'route-build-1' }),
    });
    assert.equal(denied.status, 403);
    assert.equal(JSON.parse(denied.text).code, 'MODEL_PLAN_ORIGIN_DENIED');
  }

  // Start same-origin streaming build, wait for plan-stage, then cancel immediately
  let resolveStage!: () => void;
  const stageReady = new Promise<void>(resolve => { resolveStage = resolve; });
  const buildPromise = invokeRoute(route, {
    url: '/api/model-plan',
    method: 'POST',
    port,
    headers: {
      Host: host,
      Origin: origin,
      'Content-Type': 'application/json',
      Accept: 'application/x-ndjson',
      'X-Elsewhere-Task-Resume': '1',
      'X-Elsewhere-After-Seq': '0',
    },
    body: JSON.stringify({ requestId: 'route-build-1', input: '在我前面建一座有院墙和两间木屋的驿站', accepts: 'structure-v1' }),
    onChunk(chunk) {
      if (chunk.includes('"plan-stage"')) resolveStage();
    },
  });

  await stageReady;

  const cancelResult = await invokeRoute(route, {
    url: '/api/model-plan/cancel',
    method: 'POST',
    port,
    headers: { Host: host, Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ requestId: 'route-build-1' }),
  });
  assert.equal(cancelResult.status, 200);
  const cancelBody = JSON.parse(cancelResult.text);
  assert.equal(cancelBody.ok, true);
  assert.equal(cancelBody.cancelled, true);
  assert.equal(cancelBody.requestId, 'route-build-1');

  const buildResult = await buildPromise;
  const packets = buildResult.text.split('\n').filter(Boolean).map(line => JSON.parse(line));
  const finalPkt = packets.find(p => p.kind === 'final');
  assert.ok(finalPkt);
  assert.equal(finalPkt.status, 409);
  assert.equal(finalPkt.body.code, 'MODEL_PLAN_CANCELLED');
  assert.equal(packets.some(p => p.kind === 'module-ready'), false);

  // Immediately send next same-origin request -> must succeed (200), not 503 MODEL_PLAN_BUSY
  const nextResult = await invokeRoute(route, {
    url: '/api/model-plan',
    method: 'POST',
    port,
    headers: { Host: host, Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ requestId: 'route-build-2', input: '再造一座石桥', accepts: 'structure-v1' }),
  });
  assert.equal(nextResult.status, 200);
  const nextBody = JSON.parse(nextResult.text);
  assert.equal(nextBody.ok, true);
  assert.equal(nextBody.requestId, 'route-build-2');
});
