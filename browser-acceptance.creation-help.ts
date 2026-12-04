import { openSceneSettings } from './browser-acceptance.model-ui.ts';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { chromium } from 'playwright';

type GameWindow = Window & { elsewhereObservation?: { revision: number } };
const [stageArg, outArg] = process.argv.slice(2);
assert.ok(stageArg && outArg, 'Use: node browser-acceptance.creation-help.ts STAGE OUTPUT');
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
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  const page = await browser.newPage({ viewport: { width: 1320, height: 960 } });
  const errors: string[] = [];
  let modelRequests = 0;
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', request => {
    if (request.method() === 'POST' && new URL(request.url()).pathname === '/api/model-plan') modelRequests++;
  });
  await page.goto(`http://127.0.0.1:${Number(port)}`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => (window as GameWindow).elsewhereObservation?.revision === 0);
  const container = page.locator('#creation-help');
  await openSceneSettings(page);
  await container.getByText('创作帮助', { exact: true }).click();
  const panel = container.getByRole('region', { name: '创作帮助' });
  const field = panel.getByRole('searchbox', { name: '检索主题' });
  const search = panel.getByRole('button', { name: '搜索帮助' });
  const status = panel.getByRole('status');
  const cases = panel.getByRole('list', { name: '相关案例' });
  async function find(query: string) { await field.fill(query); await search.click(); }
  await find('部件结构');
  await panel.getByText('部件结构与几何规则', { exact: true }).waitFor();
  await find('入口');
  const firstCase = cases.getByRole('button', { name: '双柱雨棚', exact: true });
  await firstCase.click();
  const detail = panel.getByRole('article', { name: '案例详情' });
  await detail.getByRole('heading', { name: '双柱雨棚' }).waitFor();
  await detail.getByText('候选 · 待审核', { exact: true }).waitFor();
  const source = await detail.getByText(/elsewhere-voxel 原创白盒设计/).innerText();
  const match = await status.innerText();
  const index = await panel.getByText(/^帮助索引 /).innerText();
  await page.screenshot({ path: join(out, '01-relevant-case.png') });
  await detail.getByRole('button', { name: '返回案例列表' }).click();
  assert.equal(await firstCase.evaluate(element => element === element.ownerDocument.activeElement), true);
  await find('lgg_card');
  assert.equal(await status.innerText(), '此版本未启用该旧规划工具。可查看已启用的部件结构与案例帮助。');
  assert.equal(await cases.isVisible(), false);
  const disabled = await status.innerText();
  await page.screenshot({ path: join(out, '02-disabled-tool.png') });
  await find('传送规则');
  assert.equal(await status.innerText(), '当前已启用的帮助与案例里没有找到这个主题。');
  await find('新星月面邮局条例');
  assert.equal(await status.innerText(), '当前已启用的帮助与案例里没有找到这个主题。');
  assert.equal(await cases.isVisible(), false);
  const unknown = await status.innerText();
  await page.screenshot({ path: join(out, '03-unknown-topic.png') });
  const revision = await page.evaluate(() => (window as GameWindow).elsewhereObservation?.revision);
  assert.equal(revision, 0);
  assert.equal(modelRequests, 0);
  assert.deepEqual(errors, []);
  await writeFile(join(out, 'readback.json'), JSON.stringify({ candidate: candidate.gameSha, sdkSha256: candidate.sdkDigest,
    chrome: browser.version(), index, match, source, disabled, unknown, revision, modelRequests, errors }, null, 2) + '\n');
} finally {
  await browser?.close();
  lines.close();
  server.kill('SIGTERM');
}
