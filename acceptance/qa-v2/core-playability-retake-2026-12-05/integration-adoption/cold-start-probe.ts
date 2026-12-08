import { chromium } from 'file:///Users/maoruibin/.codex/worktrees/elsewhere-core-integration-qa/elsewhere-voxel/node_modules/playwright/index.mjs';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createHash } from 'node:crypto';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const [stage, output, expectedSha, countArg] = process.argv.slice(2);
const count = Number(countArg);
assert.ok(Number.isInteger(count) && count >= 1 && count <= 30);
assert.ok(stage && output);
const candidate = JSON.parse(readFileSync(join(stage, 'candidate-manifest.json'), 'utf8'));
assert.equal(candidate.gameSha, expectedSha);
assert.equal(candidate.sdkDigest, '070659ea57569a07f0de394e738df0b7adb740025f6c152964b20c91c0b0d27b');
assert.equal(candidate.trackedClean, true);
for (const name of Object.keys(process.env)) {
  if (name.startsWith('EW_MIMI_')) delete process.env[name];
}
const { createStageServer } = await import(pathToFileURL(join(stage, 'serve.mjs')).href);
const server = await createStageServer(stage);
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const origin = 'http://127.0.0.1:' + server.address().port;
const digest = (input: Uint8Array) => createHash('sha256').update(input).digest('hex');
type Observation = { navigationMs: number; frameId: number; z: number; revision: number; inputTick: number };
type WorldWindow = Window & { elsewhereObservation?: { frame?: { frameId: number }; player?: { z: number }; revision: number; inputTick?: number } };
type Row = { sample: number; ready: Observation | null; moved: Observation | null; browser?: string; webgpu?: boolean; adapter?: { vendor: string; architecture: string; fallback: boolean }; shaderEndMs?: number; errors: string[] };
const rows: Row[] = [];
let modelPosts = 0;
const findReadiness = () => {
  const state = (window as WorldWindow).elsewhereObservation;
  const send = document.getElementById('send') as HTMLButtonElement | null;
  const frameId = state?.frame?.frameId;
  const z = state?.player?.z;
  return send && !send.disabled && frameId && typeof z === 'number' && state && Number.isFinite(state.inputTick)
    ? { navigationMs: performance.now(), frameId, z, revision: state.revision, inputTick: state.inputTick! } : null;
};
try {
  const gameResponse = await fetch(origin + '/game.mjs');
  assert.ok(gameResponse.ok);
  assert.equal(digest(new Uint8Array(await gameResponse.arrayBuffer())), candidate.jsDigests['/game.mjs']);
  for (let sample = 1; sample <= count; sample++) {
    const row: Row = { sample, ready: null, moved: null, errors: [] };
    let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
    try {
      browser = await chromium.launch({ channel: 'chrome', headless: true, timeout: 12000 });
      row.browser = browser.version();
      const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, serviceWorkers: 'block' });
      await context.route('**/*', route => {
        const request = route.request();
        if (request.method() === 'POST' && new URL(request.url()).pathname === '/api/model-plan') {
          modelPosts++;
          return route.abort();
        }
        return new URL(request.url()).origin === origin ? route.continue() : route.abort();
      });
      const page = await context.newPage();
      page.on('pageerror', error => row.errors.push(error.message));
      await page.goto(origin, { waitUntil: 'domcontentloaded', timeout: 25_000 });
      row.ready = await (await page.waitForFunction(findReadiness, undefined, { timeout: 25_000 })).jsonValue();
      assert.ok(row.ready && row.ready.revision === 0);
      await page.locator('#world').focus();
      await page.keyboard.down('w');
      try {
        row.moved = await (await page.waitForFunction(seed => {
          const state = (window as WorldWindow).elsewhereObservation;
          const pos = state?.player?.z;
          const frameId = state?.frame?.frameId;
          return typeof pos === 'number' && seed.z - pos > 0.05 && state && frameId &&
            typeof state.inputTick === 'number' && state.inputTick > seed.inputTick
            ? { navigationMs: performance.now(), frameId, z: pos, revision: state.revision, inputTick: state.inputTick }
            : null;
        }, row.ready, { timeout: 5000 })).jsonValue();
      } finally {
        await page.keyboard.up('w');
      }
      assert.ok(row.moved && row.moved.revision === 0 && row.moved.inputTick > row.ready.inputTick);
      const capability = await page.evaluate(async () => {
        const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<{ info: { vendor: string; architecture: string; isFallbackAdapter: boolean } } | null> } }).gpu;
        const adapter = await gpu?.requestAdapter();
        const shaderResource = performance.getEntriesByType('resource').find(entry => entry.name.endsWith('/shaders/manifest.json'));
        return { webgpu: Boolean(adapter), adapter: adapter && { vendor: adapter.info.vendor, architecture: adapter.info.architecture, fallback: adapter.info.isFallbackAdapter }, shaderEndMs: shaderResource?.startTime !== undefined ? shaderResource.startTime + shaderResource.duration : undefined };
      });
      row.webgpu = capability.webgpu;
      row.adapter = capability.adapter ?? undefined;
      row.shaderEndMs = capability.shaderEndMs;
      assert.ok(row.webgpu && !row.adapter?.fallback);
    } catch (error) {
      row.errors.push(String(error));
    } finally {
      await browser?.close();
    }
    rows.push(row);
    appendFileSync(join(output, 'samples.jsonl'), JSON.stringify(row) + '\n');
    console.log(sample, row.ready?.navigationMs ?? 'unready', row.moved?.navigationMs ?? 'unmoved', row.errors.length);
  }
  const sorted = rows.map(row => row.errors.length ? Infinity : row.moved?.navigationMs ?? Infinity).sort((a, b) => a - b);
  const p95 = sorted[Math.ceil(sorted.length * 0.95)-1];
  const summary = { candidate: candidate.gameSha, sdk: candidate.sdkDigest, stageManifestSha256: digest(readFileSync(join(stage, 'candidate-manifest.json'))), browserMode: 'headless small-sample diagnostic', samples: rows.length, successful: sorted.filter(Number.isFinite).length, p50Ms: sorted[Math.ceil(sorted.length * 0.5)-1], p95Ms: p95, maxMs: sorted.at(-1), within5000Ms: sorted.filter(x => x <= 5000).length, observedModelPostsBlocked: modelPosts, genuineModelCalls: 0, diagnosticThresholdMet: modelPosts === 0 && p95 <= 5000 };
  writeFileSync(join(output, 'summary.json'), JSON.stringify(summary, null, 2) + '\n');
  console.log(summary);
} finally {
  server.closeAllConnections();
  await new Promise<void>((resolve, reject) => server.close((error?: Error) => error ? reject(error) : resolve()));
}
