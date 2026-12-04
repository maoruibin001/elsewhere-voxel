import { openSceneSettings } from './browser-acceptance.model-ui.ts';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { chromium } from 'playwright';

interface Observation {
  readonly revision: number;
  readonly house?: { readonly id: string; readonly floors: number; readonly doorColor: string };
  readonly receipt?: { readonly modelRoute?: { readonly model: string; readonly turnId: string }; readonly requestId: string };
}
type GameWindow = Window & { elsewhereObservation?: Observation };
type ModelRequest = { requestId: string; input: string; model?: string; accepts?: string; query?: string; water?: unknown };
const [stageArg, outArg] = process.argv.slice(2);
assert.ok(stageArg && outArg, 'Use: node browser-acceptance.model-settings.ts STAGE OUTPUT');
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
  const errors: string[] = [];
  const requests: ModelRequest[] = [];
  const modelA = 'fixture-low-a', modelB = 'fixture-low-b';
  let bAvailable = true;
  let listed = 0;
  page.on('pageerror', error => errors.push(error.message));
  await page.route(url => url.origin === origin && url.pathname === '/api/model-plan/status' && url.searchParams.has('models'), route => {
    listed++;
    return route.fulfill({ json: { ok: true, defaultModel: modelA, models: [
      { model: modelA, label: '试用低成本 A', supportsImages: true },
      ...(bAvailable ? [{ model: modelB, label: '试用低成本 B', supportsImages: false }] : []),
    ] } });
  });
  await page.route(origin + '/api/model-plan', route => {
    const request = route.request().postDataJSON() as ModelRequest;
    requests.push(request);
    assert.ok(request.model === modelA || request.model === modelB);
    const action = request.input.includes('造') ? 'build' : request.input.includes('加一层') ? 'add-floor' : 'paint-door';
    const color = action === 'paint-door' ? '#315ebf' : null;
    const command = color ? { type: action, color } : { type: action };
    const model = request.input.includes('错误路由') ? modelA : request.model;
    return route.fulfill({ json: { ok: true, requestId: request.requestId, route: { kind: 'codex', provider: 'openai', model,
      threadId: 'fixture-thread', turnId: `fixture-turn-${requests.length}` }, result: { kind: 'command', command },
    rawOutput: JSON.stringify({ action, color, message: null, structure: null,
      ...(request.accepts === 'structure-edit-v1' && { edit: null }), ...(request.query === 'allow' && { query: null }), ...(request.water ? { water: null } : {}) }) } });
  });
  await page.goto(origin, { waitUntil: 'domcontentloaded' });
  const settings = page.locator('#model-settings');
  const menu = page.locator('#model-quick-settings');
  const choice = menu.getByLabel('可用模型');
  async function choose(model: string) {
    if (await menu.getAttribute('open') === null) await menu.locator('summary').click();
    await choice.selectOption(model);
    await menu.locator('summary').click();
  }
  const field = page.getByLabel('世界指令');
  const send = page.getByRole('button', { name: '发送', exact: true });
  async function revision(expected: number) {
    await page.waitForFunction(value => (window as GameWindow).elsewhereObservation?.revision === value, expected);
    return page.evaluate(() => (window as GameWindow).elsewhereObservation!);
  }
  async function submit(input: string) { await field.fill(input); await send.click(); }
  await revision(0);
  await openSceneSettings(page);
  await settings.getByText('高级模型设置', { exact: true }).click();
  await settings.getByText('已选择 试用低成本 A。', { exact: true }).waitFor();
  assert.equal(await choice.inputValue(), modelA);
  await choose(modelB);
  const fileChooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: '添加参考图' }).click();
  const reference = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 32;
    const context = canvas.getContext('2d')!;
    context.fillStyle = '#307e57';
    context.fillRect(0, 0, 32, 32);
    return canvas.toDataURL('image/png').split(',')[1];
  });
  await (await fileChooser).setFiles({ name: 'reference.png', mimeType: 'image/png', buffer: Buffer.from(reference, 'base64') });
  await page.getByText('已添加 1 张参考图。', { exact: true }).waitFor();
  await submit('分析这张图');
  await page.getByRole('log').getByText('所选模型不支持参考图，请在模型设置里切换。', { exact: true }).waitFor();
  assert.equal(requests.length, 0);
  await revision(0);
  await page.screenshot({ path: join(out, '00-image-capability-required.png') });
  await page.getByRole('button', { name: '清空参考图' }).click();
  await submit('造一间小屋');
  const first = await revision(1);
  assert.equal(first.receipt?.modelRoute?.model, modelB);
  await choose(modelA);
  await submit('给刚才那间加一层');
  const second = await revision(2);
  assert.equal(second.house?.id, first.house?.id);
  assert.equal(second.house?.floors, 2);
  assert.equal(second.receipt?.modelRoute?.model, modelA);

  await choose(modelB);
  await submit('测试错误路由，把门刷成蓝色');
  await page.getByRole('log').getByText('回执中的实际模型与本次所选模型不同。', { exact: true }).waitFor();
  assert.deepEqual((await revision(2)).house, second.house);
  bAvailable = false;
  await openSceneSettings(page);
  await settings.getByRole('button', { name: '刷新模型' }).click();
  await settings.getByText('先前模型不可用，请明确选择一个可用模型。', { exact: true }).waitFor();
  assert.equal(await choice.inputValue(), '');
  assert.equal(await send.isDisabled(), true);
  assert.equal(requests.length, 3);
  await page.screenshot({ path: join(out, '01-model-no-fallback.png') });

  await choose(modelA);
  await submit('把门刷成蓝色');
  const third = await revision(3);
  assert.equal(third.house?.doorColor, '#315ebf');
  assert.equal(third.receipt?.modelRoute?.model, modelA);
  assert.deepEqual(requests.map(request => request.model), [modelB, modelA, modelB, modelA]);
  assert.equal(listed, 2);
  assert.deepEqual(errors, []);
  await page.screenshot({ path: join(out, '02-explicit-model-reselected.png') });
  await writeFile(join(out, 'readback.json'), JSON.stringify({ candidate: candidate.gameSha, sdkSha256: candidate.sdkDigest,
    chrome: browser.version(), realModelCalls: 0, scope: 'ordinary model settings and local provider reply fixture',
    requests, listed, imageUnsupportedRequests: 0, first, second, third, errors }, null, 2) + '\n');
} finally {
  await browser?.close();
  lines.close();
  server.kill('SIGTERM');
}
