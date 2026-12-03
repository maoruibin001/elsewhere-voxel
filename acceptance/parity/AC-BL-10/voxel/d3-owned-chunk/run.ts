import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { chromium } from 'playwright';

const [stageDir, outputDir] = process.argv.slice(2);
assert.ok(stageDir && outputDir);
const stage = resolve(stageDir), output = resolve(outputDir);
const candidate = JSON.parse(await readFile(join(stage, 'candidate-manifest.json'), 'utf8'));
assert.equal(candidate.trackedClean, true);
await mkdir(output, { recursive: true });
const server = spawn(process.execPath, ['serve.mjs'], { cwd: stage, env: { ...process.env, EW_PROBE_PORT: '0' },
  stdio: ['ignore', 'pipe', 'inherit'] });
const lines = createInterface({ input: server.stdout! });
const errors: string[] = [];
let browser;
try {
  const [port] = await once(lines, 'line', { signal: AbortSignal.timeout(10_000) });
  browser = await chromium.launch({ channel: 'chrome', headless: false });
  const page = await browser.newPage({ viewport: { width: 560, height: 320 } });
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', entry => { if (entry.type() === 'error') errors.push(entry.text()); });
  await page.route('**/favicon.ico', route => route.fulfill({ status: 204 }));
  await page.goto('http://127.0.0.1:' + Number(port) + '/perf/runner/browser.html');
  await page.evaluate(async () => {
    const { openOwnedChunkProbe } = await import('/src/render/internal/chunk-owned-surface-probe.js' as string);
    Object.assign(window, { ownedChunkProbe: await openOwnedChunkProbe() });
  });
  async function read(name: string, preview: boolean) {
    const result = await page.evaluate(preview => Reflect.get(window, 'ownedChunkProbe').read(preview), preview);
    await page.locator('canvas').screenshot({ path: join(output, name + '.png') });
    return result;
  }
  const baseline = await read('01-baseline', false);
  const preview = await read('02-left-brass', true);
  const cancelled = await read('03-cancelled', false);
  await page.evaluate(() => Reflect.get(window, 'ownedChunkProbe').dispose());
  await writeFile(join(output, 'readback.json'), JSON.stringify({
    candidate: candidate.gameSha, sdk: candidate.sdkDigest, chrome: browser.version(), scope: 'isolated real native two-column probe',
    realModelCalls: 0, baseline, preview, cancelled, errors,
  }, null, 2) + '\n');
  assert.equal(baseline.left.owner.partId, 'left-pillar');
  assert.equal(baseline.right.owner.partId, 'right-pillar');
  assert.notEqual(baseline.left.slot, baseline.right.slot);
  assert.equal(baseline.materialHandles[0], baseline.materialHandles[1]);
  assert.equal(preview.materialHandles[1], baseline.materialHandles[1]);
  assert.notEqual(preview.materialHandles[0], baseline.materialHandles[0]);
  assert.notDeepEqual(preview.left.pixel, baseline.left.pixel);
  assert.deepEqual(preview.right, baseline.right);
  assert.deepEqual(cancelled.rgba, baseline.rgba);
  assert.deepEqual(cancelled.materialHandles, baseline.materialHandles);
  for (const frame of [baseline, preview, cancelled]) {
    assert.equal(frame.geometry.frameId, frame.frameId);
    assert.equal(frame.geometry.candidateId, baseline.geometry.candidateId);
    assert.equal(frame.geometry.topologyRevision, baseline.geometry.topologyRevision);
    assert.equal(frame.geometry.revision, baseline.geometry.revision);
    assert.equal(frame.geometry.consumed, true);
    assert.equal(frame.leftCapsule[0]?.entity, baseline.body);
    assert.equal(frame.rightCapsule[0]?.entity, baseline.body);
    assert.deepEqual(frame.dryCapsule, []);
    assert.deepEqual(frame.leftCapsule, baseline.leftCapsule);
    assert.deepEqual(frame.rightCapsule, baseline.rightCapsule);
    assert.deepEqual(frame.collisionRegions, baseline.collisionRegions);
    assert.deepEqual(frame.left.owner, baseline.left.owner);
    assert.deepEqual(frame.right.owner, baseline.right.owner);
  }
  assert.deepEqual(errors, []);
} catch (error) {
  await writeFile(join(output, 'error.json'), JSON.stringify({ errors, error: error instanceof Error ? error.stack : String(error) }, null, 2) + '\n');
  throw error;
} finally {
  await browser?.close();
  server.kill('SIGTERM');
  lines.close();
}
