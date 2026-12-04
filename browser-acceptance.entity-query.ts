import { openSceneSettings, selectCommandLane } from './browser-acceptance.model-ui.ts';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { chromium } from 'playwright';

interface Observation { readonly revision: number; readonly house: { readonly id: string; readonly floors: number } }
type GameWindow = Window & { elsewhereObservation?: Observation };
const [stageArg, outArg] = process.argv.slice(2);
assert.ok(stageArg && outArg, 'Use: node browser-acceptance.entity-query.ts STAGE OUTPUT');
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
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  const page = await browser.newPage({ viewport: { width: 1320, height: 900 } });
  const allRequests: string[] = [];
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route(origin + '/api/model-plan', async route => {
    const request = route.request().postDataJSON();
    allRequests.push(request.requestId);
    assert.equal(request.query, 'allow');
    assert.equal(request.accepts, 'structure-v1');
    const query = { filters: { role: '墙体', area: '草原' }, order: 'distance', limit: 2,
      ...(request.input.includes('过期') ? { worldRevision: 0 } : {}) };
    const wireQuery = { ...query, filters: { ...query.filters, name: null, source: null } };
    await route.fulfill({ json: { ok: true, requestId: request.requestId, route: { kind: 'codex', provider: 'openai',
      model: 'local-acceptance-fixture', threadId: 'fixture-thread', turnId: `fixture-turn-${allRequests.length}` },
    result: { kind: 'query', query },
    rawOutput: JSON.stringify({ action: 'query', color: null, message: null, structure: null, query: wireQuery, ...(request.water && { water: null }) }) } });
  });
  await page.goto(origin, { waitUntil: 'domcontentloaded' });
  const field = page.getByLabel('世界指令');
  async function submit(input: string) {
    await field.fill(input);
    await page.getByRole('button', { name: '发送', exact: true }).click();
  }
  async function revision(expected: number) {
    await page.waitForFunction(value => (window as GameWindow).elsewhereObservation?.revision === value, expected);
    return page.evaluate(() => (window as GameWindow).elsewhereObservation!);
  }
  await revision(0);
  await selectCommandLane(page, 'local');
  await submit('造一间小屋');
  const firstWorld = await revision(1);
  await openSceneSettings(page);
  await page.getByText('查找场景对象', { exact: true }).click();
  const panel = page.getByRole('region', { name: '对象查询' });
  const rows = panel.locator('li button');
  const next = panel.getByRole('button', { name: '下一页', exact: true });
  const previous = panel.getByRole('button', { name: '上一页', exact: true });
  const resync = panel.getByRole('button', { name: '重新同步', exact: true });
  await panel.getByLabel('角色').fill('墙体');
  await panel.getByLabel('区域').fill('草原');
  await panel.getByLabel('排序').selectOption('distance');
  await panel.getByLabel('每页').fill('2');
  await panel.getByRole('button', { name: '搜索对象' }).click();
  await panel.getByText('共 4 个对象，显示 1–2。', { exact: true }).waitFor();
  const first = await rows.allTextContents();
  assert.match(first[0], /南墙.*house-1 \/ wall-south/u);
  await next.click();
  await panel.getByText('共 4 个对象，显示 3–4。', { exact: true }).waitFor();
  const second = await rows.allTextContents();
  assert.equal(new Set([...first, ...second]).size, 4);
  await previous.click();
  assert.deepEqual(await rows.allTextContents(), first);
  await rows.first().click();
  await panel.getByText(/^已选择 南墙/u).waitFor();
  await page.screenshot({ path: join(out, '01-live-paged-walls.png') });
  await submit('给刚才那间加一层');
  const changed = await revision(2);
  assert.equal(changed.house.id, firstWorld.house.id);
  assert.equal(changed.house.floors, 2);
  await resync.waitFor();
  assert.equal(await next.isDisabled(), true);
  assert.equal(await rows.first().isDisabled(), true);
  await openSceneSettings(page);
  await resync.click();
  assert.deepEqual(await rows.allTextContents(), first);

  await selectCommandLane(page, 'codex');
  await submit('找出草原里的墙，按距离排列');
  await page.getByRole('log').getByText('查到 4 个对象。', { exact: true }).waitFor();
  assert.deepEqual(await rows.allTextContents(), first);
  const modelQueryWorld = await revision(2);
  await submit('找出过期世界里的墙，按距离排列');
  await page.getByRole('log').getByText('未能取得真实模型规划。', { exact: true }).waitFor();
  assert.deepEqual(await rows.allTextContents(), first);
  const forgedQueryWorld = await revision(2);
  assert.deepEqual(modelQueryWorld.house, forgedQueryWorld.house);
  assert.equal(allRequests.length, 2);
  assert.deepEqual(errors, []);
  await page.screenshot({ path: join(out, '02-model-query.png') });
  await writeFile(join(out, 'readback.json'), JSON.stringify({ candidate: candidate.gameSha, sdkSha256: candidate.sdkDigest,
    chrome: browser.version(), scope: 'ordinary game and live geometry with local planner reply fixture', realModelCalls: 0,
    firstWorld, changed, modelQueryWorld, forgedQueryWorld, first, second, allRequests, errors }, null, 2) + '\n');
} finally {
  await browser?.close();
  lines.close();
  server.kill('SIGTERM');
}
