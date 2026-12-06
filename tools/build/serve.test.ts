import assert from 'node:assert/strict';
import { once } from 'node:events';
import { chmod, mkdtemp, mkdir, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { createStageServer } from './serve.ts';

async function fixture(run: (origin: string) => Promise<void>, sidecar?: string) {
  const stage = await mkdtemp(join(tmpdir(), 'elsewhere-stage-route-'));
  const sdkRoot = join(stage, 'sdk-files');
  const modulesRoot = join(stage, 'node-modules');
  let server: Awaited<ReturnType<typeof createStageServer>> | undefined;
  try {
    await mkdir(sdkRoot);
    await mkdir(modulesRoot);
    await writeFile(join(stage, 'mounts.json'), JSON.stringify({ sdkRoot, modulesRoot }));
    await writeFile(join(stage, 'import-map.json'), '{"imports":{}}');
    await writeFile(join(stage, 'index.html'), '<script type="importmap">@@IMPORTS@@</script>');
    await writeFile(join(stage, 'serve.mjs'), 'SERVER_ENTRY_MARKER');
    await writeFile(join(stage, 'game.mjs'), 'export const game = true;');
    if (sidecar) {
      await mkdir(join(stage, '.server'));
      const bundledHandler = join(stage, '.server/model-plan.mjs');
      await writeFile(bundledHandler, sidecar);
      await symlink(bundledHandler, join(stage, 'fake-public-file.js'));
    }

    server = await createStageServer(stage);
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    await run(`http://127.0.0.1:${address.port}`);
  } finally {
    const listeningServer = server;
    if (listeningServer) {
      await new Promise<void>((resolve) => {
        listeningServer.close(() => resolve());
        listeningServer.closeAllConnections();
      });
    }
    await rm(stage, { recursive: true, force: true });
  }
}

test('an unbundled model transport fails closed while the normal root and browser assets still load', async () => {
  await fixture(async (origin) => {
    const root = await fetch(origin);
    assert.equal(root.status, 200);
    assert.match(await root.text(), /"imports":\{\}/);
    const game = await fetch(origin + '/game.mjs');
    assert.equal(await game.text(), 'export const game = true;');

    const status = await fetch(origin + '/api/model-plan/status');
    assert.equal(status.status, 503);
    assert.equal(status.headers.get('cache-control'), 'no-store');
    assert.equal((await status.json()).configured, false);

    const post = await fetch(origin + '/api/model-plan', {
      method: 'POST', headers: { Origin: origin }, body: '{}',
    });
    assert.equal(post.status, 503);
    assert.deepEqual(await post.json(), {
      ok: false, code: 'MODEL_PLAN_UNAVAILABLE', message: '本地模型规划服务暂不可用。',
    });

    const cancel = await fetch(origin + '/api/model-plan/cancel', {
      method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: '{"requestId":"req-1"}',
    });
    assert.equal(cancel.status, 503);
    assert.deepEqual(await cancel.json(), {
      ok: false, code: 'MODEL_PLAN_UNAVAILABLE', message: '本地模型规划服务暂不可用。',
    });

    assert.equal((await fetch(origin + '/api/model-plan/other')).status, 404);
  });
});

const transport = `
export function createModelPlanHandler() {
  let posts = 0;
  let cancels = 0;
  return async function(req, res) {
    if (req.url === '/api/model-plan/status') {
      res.end(JSON.stringify({ configured: true, posts, cancels }));
    } else if (req.url === '/api/model-plan') {
      posts++;
      res.end(JSON.stringify({ ok: true, posts }));
    } else if (req.url === '/api/model-plan/cancel') {
      cancels++;
      res.end(JSON.stringify({ ok: true, cancels }));
    } else {
      return false;
    }
    return true;
  };
}
`;

test('only the exact same-origin browser POST (plan/cancel) and local status reach a shared transport', async () => {
  await fixture(async (origin) => {
    const plan = origin + '/api/model-plan';
    const cancel = origin + '/api/model-plan/cancel';
    const deniedHeaders: Record<string, string>[] = [
      {}, { Origin: 'https://external.invalid' }, { Origin: origin, 'Sec-Fetch-Site': 'cross-site' },
    ];
    for (const endpoint of [plan, cancel]) {
      for (const headers of deniedHeaders) {
        const denied = await fetch(endpoint, { method: 'POST', headers, body: '{}' });
        assert.equal(denied.status, 403);
        assert.equal((await denied.json()).code, 'MODEL_PLAN_ORIGIN_DENIED');
        assert.equal(denied.headers.get('access-control-allow-origin'), null);
      }
      const wrongMethod = await fetch(endpoint);
      assert.equal(wrongMethod.status, 405);
      assert.equal(wrongMethod.headers.get('allow'), 'POST');
    }

    const badHostStatus = await new Promise<number | undefined>((resolve, reject) => {
      const req = request(origin + '/api/model-plan/status', { headers: { Host: 'external.invalid' } }, (res) => {
        res.resume();
        resolve(res.statusCode);
      });
      req.once('error', reject);
      req.end();
    });
    assert.equal(badHostStatus, 403);

    const badHostCancel = await new Promise<number | undefined>((resolve, reject) => {
      const req = request(cancel, {
        method: 'POST',
        headers: { Host: 'external.invalid', Origin: origin, 'Content-Type': 'application/json' },
      }, (res) => {
        res.resume();
        resolve(res.statusCode);
      });
      req.once('error', reject);
      req.end('{}');
    });
    assert.equal(badHostCancel, 403);

    for (const posts of [1, 2]) {
      const same = await fetch(plan, { method: 'POST', headers: { Origin: origin }, body: '{}' });
      assert.equal(same.status, 200);
      assert.deepEqual(await same.json(), { ok: true, posts });
    }
    const cancelled = await fetch(cancel, { method: 'POST', headers: { Origin: origin }, body: '{}' });
    assert.equal(cancelled.status, 200);
    assert.deepEqual(await cancelled.json(), { ok: true, cancels: 1 });
    assert.equal(cancelled.headers.get('cache-control'), 'no-store');

    const status = await fetch(origin + '/api/model-plan/status');
    assert.deepEqual(await status.json(), { configured: true, posts: 2, cancels: 1 });
    assert.equal(status.headers.get('cache-control'), 'no-store');
  }, transport);
});

test('built stage same-origin cancel interrupts active synthetic STDIO build immediately and unblocks next request while rejecting foreign origins', async (t) => {
  const identityDir = await realpath(await mkdtemp(join(tmpdir(), 'elsewhere-stage-cancel-stdio-')));
  t.after(() => rm(identityDir, { recursive: true, force: true }));
  const binary = join(identityDir, 'codex-cancel-fixture.mjs');
  await writeFile(binary, '#!' + process.execPath + '\n' + `
    import { createInterface } from 'node:readline';
    import { setTimeout } from 'node:timers/promises';

    const send = value => process.stdout.write(JSON.stringify(value) + '\\n');
    for await (const line of createInterface({ input: process.stdin })) {
      const { id, method, params } = JSON.parse(line);
      const respond = result => send({ id, result });
      if (method === 'initialize') respond({ userAgent: 'stage-cancel-fixture' });
      if (method === 'account/read') respond({ account: { type: 'chatgpt' } });
      if (method === 'thread/start') {
        respond({
          model: params.model, modelProvider: 'openai', cwd: params.cwd, serviceTier: params.serviceTier,
          approvalPolicy: 'never', sandbox: { type: 'readOnly', networkAccess: false },
          thread: { id: 'stage-thread-1', ephemeral: true },
        });
      }
      if (method === 'turn/start') {
        const ref = { threadId: params.threadId, turnId: 'stage-turn-' + params.clientUserMessageId };
        respond({ turn: { id: ref.turnId } });
        send({ method: 'item/started', params: { ...ref, item: { type: 'reasoning' } } });
        send({ method: 'item/completed', params: { ...ref, item: { type: 'reasoning' } } });
        if (params.clientUserMessageId === 'stage-build-1') {
          // Hold turn open after plan-stage so same-origin cancel interrupts it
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

  const handlerUrl = pathToFileURL(join(process.cwd(), 'server/mimi-sidecar/handler.ts')).href;
  const sidecarModule = `
    import { createModelPlanHandler as createRealHandler } from ${JSON.stringify(handlerUrl)};
    export function createModelPlanHandler() {
      return createRealHandler({
        EW_MIMI_CODEX_HOME: ${JSON.stringify(identityDir)},
        EW_MIMI_CODEX_BIN: ${JSON.stringify(binary)},
        EW_MIMI_MODEL: 'approved-fixture-model',
        EW_MIMI_REQUEST_LIMIT: '2',
      }, { idleTimeoutMs: 2_000, maxTotalTimeoutMs: 12_000, detachGraceMs: 5_000 });
    }
  `;

  await fixture(async (origin) => {
    const streamRes = await fetch(origin + '/api/model-plan', {
      method: 'POST',
      headers: {
        Origin: origin,
        'Content-Type': 'application/json',
        Accept: 'application/x-ndjson',
        'X-Elsewhere-Task-Resume': '1',
        'X-Elsewhere-After-Seq': '0',
      },
      body: JSON.stringify({ requestId: 'stage-build-1', input: '在我前面建一座有院墙和两间木屋的驿站', accepts: 'structure-v1' }),
    });
    assert.equal(streamRes.status, 200);
    assert.ok(streamRes.body);
    const reader = streamRes.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    const packets: Array<{ kind?: string; status?: number; body?: { ok?: boolean; code?: string } }> = [];
    let sawPlanStage = false;

    while (!sawPlanStage) {
      const { value, done } = await reader.read();
      assert.equal(done, false, 'Stream ended before plan-stage arrived');
      buffer += decoder.decode(value, { stream: true });
      for (let nl = buffer.indexOf('\n'); nl >= 0; nl = buffer.indexOf('\n')) {
        const line = buffer.slice(0, nl).trim();
        buffer = buffer.slice(nl + 1);
        if (!line) continue;
        const pkt = JSON.parse(line);
        packets.push(pkt);
        if (pkt.kind === 'plan-stage') sawPlanStage = true;
      }
    }

    const foreignCancel = await fetch(origin + '/api/model-plan/cancel', {
      method: 'POST',
      headers: { Origin: 'https://evil.invalid', 'Content-Type': 'application/json' },
      body: JSON.stringify({ requestId: 'stage-build-1' }),
    });
    assert.equal(foreignCancel.status, 403);
    assert.equal((await foreignCancel.json()).code, 'MODEL_PLAN_ORIGIN_DENIED');

    const cancelRes = await fetch(origin + '/api/model-plan/cancel', {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ requestId: 'stage-build-1' }),
    });
    assert.equal(cancelRes.status, 200);
    const cancelBody = await cancelRes.json();
    assert.equal(cancelBody.ok, true);
    assert.equal(cancelBody.cancelled, true);
    assert.equal(cancelBody.requestId, 'stage-build-1');

    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      for (let nl = buffer.indexOf('\n'); nl >= 0; nl = buffer.indexOf('\n')) {
        const line = buffer.slice(0, nl).trim();
        buffer = buffer.slice(nl + 1);
        if (line) packets.push(JSON.parse(line));
      }
    }
    reader.releaseLock();
    const finalPkt = packets.find(p => p.kind === 'final');
    assert.ok(finalPkt, `Expected final packet on cancelled stream, got ${JSON.stringify(packets)}`);
    assert.equal(finalPkt.status, 409);
    assert.equal(finalPkt.body?.code, 'MODEL_PLAN_CANCELLED');
    assert.equal(packets.some(p => p.kind === 'module-ready'), false);

    const nextRes = await fetch(origin + '/api/model-plan', {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ requestId: 'stage-build-2', input: '再造一座石桥', accepts: 'structure-v1' }),
    });
    assert.equal(nextRes.status, 200);
    const nextBody = await nextRes.json();
    assert.equal(nextBody.ok, true);
    assert.equal(nextBody.requestId, 'stage-build-2');
  }, sidecarModule);
});

test('static requests cannot read the server entry or private bundle, even through a stage symlink', async () => {
  await fixture(async (origin) => {
    const paths = [
      '/serve.mjs', '/mounts.json', '/.server/model-plan.mjs', '/fake-public-file.js',
      '/server/mimi-sidecar/handler.ts',
    ];
    for (const path of paths) {
      const response = await fetch(origin + path);
      assert.equal(response.status, 404, path);
      assert.equal(await response.text(), '');
    }
  }, transport);
});

test('transport errors yield a bounded structured failure without exposing exception text', async () => {
  await fixture(async (origin) => {
    const response = await fetch(origin + '/api/model-plan', {
      method: 'POST', headers: { Origin: origin }, body: '{}',
    });
    assert.equal(response.status, 500);
    assert.deepEqual(await response.json(), {
      ok: false, code: 'MODEL_PLAN_INTERNAL_ERROR', message: '本地模型规划暂时失败。',
    });
  }, `export function createModelPlanHandler() {
    return async () => { throw new Error('fixture backend details'); };
  }`);
});
