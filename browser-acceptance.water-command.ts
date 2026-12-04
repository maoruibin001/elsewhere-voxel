import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { chromium } from 'playwright';
import type { ModelWaterContext, ModelWaterIntent } from './src/contracts/services/planner.ts';

type WaterView = { account: { readonly worldRevision: number; readonly totalUnits: number } | null;
  sources: readonly string[]; surfaces: readonly string[] };
type GameWindow = Window & { elsewhereObservation?: { revision: number }; elsewhereWaterView?: () => WaterView };
type RequestPlan = { requestId: string; input: string; accepts?: string; query?: 'allow' | 'only'; water?: ModelWaterContext };
const [stageArg, outArg] = process.argv.slice(2);
assert.ok(stageArg && outArg, 'Use: node browser-acceptance.water-command.ts STAGE OUTPUT');
const stage = resolve(stageArg), out = resolve(outArg);
const candidate = JSON.parse(await readFile(join(stage, 'candidate-manifest.json'), 'utf8'));
assert.equal(candidate.trackedClean, true);
await mkdir(out, { recursive: true });
const server = spawn(process.execPath, ['serve.mjs'], {
  cwd: stage, env: { ...process.env, EW_PROBE_PORT: '0' }, stdio: ['ignore', 'pipe', 'inherit'],
});
const lines = createInterface({ input: server.stdout! });
let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;

try {
  const [port] = await once(lines, 'line', { signal: AbortSignal.timeout(10_000) });
  const origin = `http://127.0.0.1:${Number(port)}`;
  browser = await chromium.launch({ channel: 'chrome', headless: process.env.EW_ACCEPTANCE_HEADED !== '1' });
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  page.setDefaultTimeout(30_000);
  const errors: string[] = [];
  const requests: RequestPlan[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route(origin + '/api/model-plan', async route => {
    const request = route.request().postDataJSON() as RequestPlan;
    assert.ok(request.water);
    requests.push(request);
    const scope = { color: null, message: null,
      ...(request.accepts && { structure: null }),
      ...(request.accepts === 'structure-edit-v1' && { edit: null }),
      ...(request.query === 'allow' && { query: null }) };
    let result;
    let raw;
    if (request.input === '把它移到那边') {
      const message = '你想移动哪处水源？';
      result = { kind: 'clarification', message };
      raw = { ...scope, action: 'clarify', message, water: null };
    } else {
      const water: ModelWaterIntent = request.input.includes('引一处水源') ? { kind: 'place-here', depthMeters: 0.5 }
        : { kind: 'remove', sourceRef: request.input.includes('第 32') ? 'w32' : request.water.sources[0]?.ref ?? 'w1' };
      result = { kind: 'water', water };
      raw = { ...scope, action: 'water', water: water.kind === 'place-here'
        ? { kind: 'place-here', depthMeters: water.depthMeters, inletMetersPerSecond: null } : water };
    }
    await route.fulfill({ json: { ok: true, requestId: request.requestId, route: {
      kind: 'codex', provider: 'openai', model: 'fixture-water', threadId: 'fixture-water-thread',
      turnId: 'fixture-turn-' + requests.length,
    }, result, rawOutput: JSON.stringify(raw) } });
  });
  await page.goto(origin, { waitUntil: 'domcontentloaded' });
  const log = page.getByRole('log');
  const input = page.getByLabel('世界指令');
  const send = page.getByRole('button', { name: '发送', exact: true });
  async function submit(words: string) { await input.fill(words); await send.click(); }
  async function readWater(revision: number, wet: boolean) {
    await page.waitForFunction(({ revision, wet }) => {
      const game = window as GameWindow;
      const water = game.elsewhereWaterView?.();
      if (game.elsewhereObservation?.revision !== revision || !water) return false;
      return wet ? water.account?.worldRevision === revision && water.surfaces.length > 0 : water.account === null;
    }, { revision, wet });
    return page.evaluate(() => (window as GameWindow).elsewhereWaterView!());
  }
  const canvas = page.locator('#world');
  async function screenshot(name: string) {
    return createHash('sha256').update(await canvas.screenshot({ path: join(out, name) })).digest('hex');
  }
  assert.equal(await page.locator('#command-route').inputValue(), 'codex');
  await readWater(0, false);
  const before = await screenshot('01-dry.png');
  await submit('把它移到那边');
  await log.getByText('你想移动哪处水源？', { exact: true }).waitFor();
  await readWater(0, false);
  await submit('在我这里引一处水源');
  await log.getByText('已在发令的位置引水。', { exact: true }).waitFor();
  const built = await readWater(1, true);
  assert.equal(built.sources.length, 1);
  assert.ok(built.account!.totalUnits > 0);
  const wet = await screenshot('02-source-visible.png');
  assert.notEqual(before, wet);

  await submit('移除第 32 处水源');
  await log.getByText('未能取得真实模型规划。', { exact: true }).waitFor();
  const refused = await readWater(1, true);
  assert.deepEqual(refused.sources, built.sources);

  const frameMs = await page.evaluate(() => new Promise<number[]>(resolve => {
    const values: number[] = [];
    let previous: number | undefined;
    function next(timestamp: number) {
      if (previous !== undefined) values.push(timestamp - previous);
      previous = timestamp;
      if (values.length === 240) resolve(values);
      else requestAnimationFrame(next);
    }
    requestAnimationFrame(next);
  }));
  const totalTime = frameMs.reduce((sum, value) => sum + value, 0);
  const ordered = frameMs.slice().sort((a, b) => a - b);
  const p95 = ordered[Math.ceil(ordered.length * 0.95) - 1];
  const p99 = ordered[Math.ceil(ordered.length * 0.99) - 1];

  await submit('移除这里的水源');
  await log.getByText('已移除水源，已有的水仍会流动。', { exact: true }).waitFor();
  const removed = await readWater(2, true);
  assert.deepEqual(removed.sources, []);
  assert.ok(removed.account!.totalUnits > 0);
  await screenshot('03-residual-water.png');
  await page.reload({ waitUntil: 'domcontentloaded' });
  const reopened = await readWater(2, true);
  assert.equal(reopened.account!.totalUnits, removed.account!.totalUnits);
  assert.deepEqual(reopened.sources, []);
  assert.deepEqual(requests.slice(0, 2).map(request => request.water?.sources.length), [0, 0]);
  for (const request of requests.slice(2)) {
    assert.deepEqual(request.water?.sources.map(({ ref }) => ref), ['w1']);
    assert.ok(!JSON.stringify(request.water).includes(built.sources[0]));
  }
  assert.deepEqual(errors, []);
  await writeFile(join(out, 'readback.json'), JSON.stringify({ candidate: candidate.gameSha, sdkSha256: candidate.sdkDigest,
    chrome: browser.version(), scope: 'ordinary game with local Codex response fixture', realModelCalls: 0,
    before, wet, requests, built, refused, removed, reopened, render: { fps: 240_000 / totalTime, p95, p99, frameMs }, errors,
  }, null, 2) + '\n');
} finally {
  await browser?.close();
  lines.close();
  server.kill('SIGTERM');
}
