import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, readFile, writeFile, rename } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { chromium } from 'playwright';

const [stagePath, outPath] = process.argv.slice(2);
assert.ok(stagePath && outPath);
const stage = resolve(stagePath), output = resolve(outPath);
const candidate = JSON.parse(await readFile(join(stage, 'candidate-manifest.json'), 'utf8'));
assert.equal(candidate.trackedClean, true);
await mkdir(output, { recursive: true });
const server = spawn(process.execPath, ['serve.mjs'], {
  cwd: stage, env: { ...process.env, EW_PROBE_PORT: '0' }, stdio: ['ignore', 'pipe', 'inherit'],
});
const lines = createInterface({ input: server.stdout! });
const errors: string[] = [];
let browser;
try {
  const [port] = await once(lines, 'line', { signal: AbortSignal.timeout(10_000) });
  browser = await chromium.launch({ channel: 'chrome', headless: process.env.EW_ACCEPTANCE_HEADED !== '1' });
  const context = await browser.newContext({ viewport: { width: 560, height: 320 },
    recordVideo: { dir: output, size: { width: 560, height: 320 } } });
  const page = await context.newPage();
  page.on('pageerror', error => errors.push(error.stack ?? error.message));
  page.on('console', message => { if (message.type() === 'error' || message.type() === 'warning') errors.push(message.text()); });
  await page.route('**/favicon.ico', route => route.fulfill({status: 204}));
  await page.goto('http://127.0.0.1:' + Number(port) + '/perf/runner/browser.html');
  const proof = await page.evaluate(async () => {
    const { startSurfaceRenderProbe } = await import('/src/render/internal/surface-render-probe.js' as string);
    const fixture = await startSurfaceRenderProbe();
    try { return await fixture.run((name: string) => {
      document.body.dataset.stage = name;
      return new Promise<void>(resolve => setTimeout(resolve, 780));
    }); }
    finally { fixture.dispose(); }
  });
  for (const stage of proof.stages) {
    if (stage.png) await writeFile(join(output, stage.name + '.png'), Buffer.from(stage.png));
    delete stage.png;
  }
  const ordered = proof.nativeMs.slice().sort((a: number,b: number) => a-b);
  const summary = { n: ordered.length, p50: ordered[Math.ceil(.5*ordered.length)-1], p95: ordered[Math.ceil(.95*ordered.length)-1] };
  await writeFile(join(output, 'readback.json'), JSON.stringify({ candidate: candidate.gameSha, sdk: candidate.sdkDigest,
    chrome: browser.version(), scope: 'isolated native WebGPU two-slot rendering diagnostic', realModelCalls: 0,
    summary, errors, ...proof }, null, 2) + '\n');
  const video = page.video();
  await context.close();
  if (video) await rename(await video.path(), join(output, 'session.webm'));
  assert.deepEqual(errors, []);
} catch (error) {
  await writeFile(join(output, 'error.json'), JSON.stringify({ errors, error: error instanceof Error ? error.stack : String(error) }, null, 2) + '\n');
  throw error;
} finally {
  await browser?.close();
  server.kill('SIGTERM');
  lines.close();
}
