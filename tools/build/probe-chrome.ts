import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, writeFile } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import { release, platform, arch } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright';
import { stageGame } from './stage.ts';
import { modulesForStage } from './runtime-paths.ts';
import { sha256, verifySdk } from './verify-sdk.ts';

const { values } = parseArgs({ options: { stage: { type: 'string' }, out: { type: 'string' } } });
const stage = values.stage ? resolve(values.stage) : await stageGame();
const output = resolve(values.out ?? 'test-results/B-empty');
const identity = verifySdk();
const mounts = modulesForStage(stage);

const server = spawn(process.execPath, ['serve.mjs'], {
  cwd: stage, env: { ...process.env, EW_PROBE_PORT: '0' }, stdio: ['ignore', 'pipe', 'inherit'],
});
const portOutput = createInterface({ input: server.stdout! });
let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;

try {
  const [port] = await once(portOutput, 'line', { signal: AbortSignal.timeout(10_000) }) as [string];
  const origin = `http://127.0.0.1:${Number(port)}`;
  browser = await chromium.launch({ channel: 'chrome', headless: false });
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  const problems: string[] = [];
  const observations: Promise<{ path: string; digest: string }>[] = [];
  const fatalPageError = new Promise<never>((_, reject) => {
    page.once('pageerror', reject);
  });
  void fatalPageError.catch(() => {});
  page.on('response', (response) => {
    const url = new URL(response.url());
    if (url.origin !== origin) return;
    if (response.status() >= 400) problems.push(`${response.status()} ${url.pathname}`);
    if (response.ok() && /(?:\.m?js|\.wasm|\/shaders\/manifest\.json)$/.test(url.pathname)) {
      observations.push(response.body().then((body) => ({
        path: url.pathname, digest: createHash('sha256').update(body).digest('hex'),
      })));
    }
  });
  await page.goto(origin + '/runtime/empty.html', { waitUntil: 'domcontentloaded' });
  await Promise.race([
    page.locator('#probe-status[data-state]').waitFor({ timeout: 40_000 }),
    fatalPageError,
  ]).catch((error) => {
    throw new Error(`Probe did not finish: ${String(error)}; ${problems.join(', ')}`, { cause: error });
  });
  assert.equal(await page.locator('#probe-status').getAttribute('data-state'), 'ready',
    (await page.locator('#probe-status').textContent()) ?? '');
  const readbackText = await page.locator('#probe-readback').textContent();
  assert.ok(readbackText);
  const readback = JSON.parse(readbackText);

  const session = await browser.newBrowserCDPSession();
  const system = await session.send('SystemInfo.getInfo');
  const candidate = await (await page.request.get(origin + '/candidate-manifest.json')).json();
  assert.equal(candidate.sdkDigest, identity.sdkDigest);
  assert.equal(candidate.engineSha, identity.engineSha);
  assert.equal(candidate.modelingGitlink, identity.modelingGitlink);
  assert.equal(candidate.lockDigest, identity.lockDigest);
  assert.deepEqual(candidate.wasmDigests, identity.wasmDigests);
  assert.deepEqual(candidate.sdkJsDigests, identity.sdkJsDigests);

  const loaded = Object.fromEntries((await Promise.all(observations))
    .sort((a, b) => a.path.localeCompare(b.path))
    .map(({ path, digest }) => [path, digest]));
  for (const [path, digest] of Object.entries(loaded)) {
    const localPath = path.startsWith('/sdk/') ? join(mounts.sdkRoot, path.slice(5))
      : path.startsWith('/modules/') ? join(mounts.modulesRoot, path.slice(9))
        : join(stage, path.slice(1));
    assert.equal(digest, sha256(localPath), `Browser resource differs from served file: ${path}`);
    const expected = candidate.jsDigests[path] ?? candidate.wasmDigests[path] ?? candidate.sdkJsDigests[path];
    if (expected) assert.equal(digest, expected, `Browser resource differs from manifest: ${path}`);
  }
  assert.equal(loaded['/shaders/manifest.json'], candidate.shaderDigest);
  assert.ok(Object.keys(loaded).some((path) => path.endsWith('/rapier.wasm') ||
    (path in identity.sdkJsDigests && path.endsWith('/rapier-simd.mjs'))),
  'Rapier standalone WASM or pinned SIMD module network read missing');
  assert.ok(Object.keys(loaded).some((path) => path.endsWith('/modeling_kernel.wasm')), 'Modeling WASM network read missing');
  assert.deepEqual(problems, []);

  const browserIdentity = { version: browser.version(), platform: platform(), osRelease: release(), arch: arch(), gpu: system.gpu };
  await mkdir(output, { recursive: true });
  await page.screenshot({ path: join(output, 'empty-webgpu.png') });
  await writeFile(join(output, 'readback.json'), JSON.stringify(readback, null, 2) + '\n');
  await writeFile(join(output, 'candidate.json'), JSON.stringify({
    ...candidate, browserBackend: readback.backend, browser: browserIdentity, actualLoaded: loaded,
  }, null, 2) + '\n');
  assert.equal(readback.backend, 'webgpu');
  assert.deepEqual(readback.resolution, [1280, 720]);
  assert.equal(readback.measuredFrameCount, 240);
  assert.deepEqual(readback.kernelModuleIds, ['empty-probe', 'forgeax-runtime']);
  assert.deepEqual(readback.fixedTicks, Array.from({ length: 300 }, (_, index) => index + 1));
  assert.ok(readback.p95Ms <= 20, `p95 frame time: ${readback.p95Ms} ms`);
  assert.ok(readback.p99Ms <= 33, `p99 frame time: ${readback.p99Ms} ms`);
  assert.ok(readback.fps >= 59.5, `60 Hz target: ${readback.fps} FPS measured`);
  console.log(JSON.stringify({
    output, gameSha: candidate.gameSha, backend: readback.backend, fps: readback.fps,
    p50Ms: readback.p50Ms, p95Ms: readback.p95Ms, p99Ms: readback.p99Ms,
  }));
} finally {
  await browser?.close();
  server.kill('SIGTERM');
}
