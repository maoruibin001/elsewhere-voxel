import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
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
    assert.equal((await fetch(origin + '/api/model-plan/other')).status, 404);
  });
});

const transport = `
export function createModelPlanHandler() {
  let posts = 0;
  return async function(req, res) {
    if (req.url === '/api/model-plan/status') {
      res.end(JSON.stringify({ configured: true, posts }));
    } else if (req.url === '/api/model-plan') {
      posts++;
      res.end(JSON.stringify({ ok: true, posts }));
    } else {
      return false;
    }
    return true;
  };
}
`;

test('only the exact same-origin browser POST and local status reach a shared transport', async () => {
  await fixture(async (origin) => {
    const plan = origin + '/api/model-plan';
    const deniedHeaders: Record<string, string>[] = [
      {}, { Origin: 'https://external.invalid' }, { Origin: origin, 'Sec-Fetch-Site': 'cross-site' },
    ];
    for (const headers of deniedHeaders) {
      const denied = await fetch(plan, { method: 'POST', headers, body: '{}' });
      assert.equal(denied.status, 403);
      assert.equal((await denied.json()).code, 'MODEL_PLAN_ORIGIN_DENIED');
      assert.equal(denied.headers.get('access-control-allow-origin'), null);
    }

    const badHost = await new Promise<number | undefined>((resolve, reject) => {
      const req = request(origin + '/api/model-plan/status', { headers: { Host: 'external.invalid' } }, (res) => {
        res.resume();
        resolve(res.statusCode);
      });
      req.once('error', reject);
      req.end();
    });
    assert.equal(badHost, 403);
    const wrongMethod = await fetch(plan);
    assert.equal(wrongMethod.status, 405);
    assert.equal(wrongMethod.headers.get('allow'), 'POST');

    for (const posts of [1, 2]) {
      const same = await fetch(plan, { method: 'POST', headers: { Origin: origin }, body: '{}' });
      assert.equal(same.status, 200);
      assert.deepEqual(await same.json(), { ok: true, posts });
    }
    const status = await fetch(origin + '/api/model-plan/status');
    assert.deepEqual(await status.json(), { configured: true, posts: 2 });
    assert.equal(status.headers.get('cache-control'), 'no-store');
  }, transport);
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
