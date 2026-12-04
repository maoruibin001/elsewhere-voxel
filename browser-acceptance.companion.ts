import { openSceneSettings } from './browser-acceptance.model-ui.ts';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { chromium, type Page } from 'playwright';

interface Observation {
  readonly revision: number;
  readonly house?: { readonly id: string; readonly floors: number; readonly doorColor: string };
  readonly receipt?: { readonly requestId: string; readonly origin: string; readonly modelRoute?: { readonly model: string } };
}
type GameWindow = Window & { elsewhereObservation?: Observation };

const [stageArg, outArg] = process.argv.slice(2);
assert.ok(stageArg && outArg, 'Use: node browser-acceptance.companion.ts STAGE OUTPUT');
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
  const context = await browser.newContext({ viewport: { width: 1320, height: 900 } });
  const requests: { requestId: string; input: string; accepts: string }[] = [];
  const errors: string[] = [];
  const failureEvents: string[] = [];
  const held = new Map<string, () => void>();
  context.on('page', page => page.on('pageerror', error => errors.push(error.message)));
  context.on('requestfailed', request => {
    if (request.url().endsWith('/api/model-plan')) failureEvents.push(request.failure()?.errorText ?? 'unknown');
  });
  const model = 'local-acceptance-fixture';
  await context.route(origin + '/api/model-plan', async route => {
    const request = route.request().postDataJSON();
    requests.push(request);
    assert.equal(request.accepts, 'structure-v1');
    const { input, requestId } = request;
    if (input.includes('取消') || input.includes('刷成蓝色') || input.includes('刷成绿色')) {
      await new Promise<void>(resolve => held.set(input, resolve));
    }
    const color = input.includes('刷成蓝色') ? '#315ebf' : input.includes('刷成绿色') ? '#307e57' : null;
    const action = input.includes('加一层') ? 'add-floor' : color ? 'paint-door' : 'build';
    const command = color ? { type: action, color } : { type: action };
    await route.fulfill({ json: { ok: true, requestId, route: { kind: 'codex', provider: 'openai', model,
      threadId: 'fixture-thread', turnId: `fixture-turn-${requests.indexOf(request) + 1}` }, result: { kind: 'command', command },
      rawOutput: JSON.stringify({ action, color, message: null, structure: null,
        ...(request.query === 'allow' && { query: null }), ...(request.water && { water: null }) }) } }).catch(() => {});
  });
  const main = await context.newPage();
  await main.goto(origin, { waitUntil: 'domcontentloaded' });
  async function revision(page: Page, expected: number) {
    await page.waitForFunction(value => (window as GameWindow).elsewhereObservation?.revision === value, expected);
    return page.evaluate(() => (window as GameWindow).elsewhereObservation!);
  }
  async function openLink(from: Page, name: string) {
    const [newPage] = await Promise.all([context.waitForEvent('page'), from.getByRole('link', { name, exact: true }).click()]);
    await newPage.waitForLoadState('domcontentloaded');
    return newPage;
  }
  await revision(main, 0);
  assert.equal(await main.locator('#command-route').inputValue(), 'codex');
  await main.getByLabel('世界指令').fill('造一间小屋');
  await main.getByRole('button', { name: '发送', exact: true }).click();
  const first = await revision(main, 1);
  assert.equal(first.house?.floors, 1);
  assert.equal(first.receipt?.modelRoute?.model, model);
  await main.getByLabel('世界指令').fill('主游戏尚未发送的草稿');

  await openSceneSettings(main);
  const peer = await openLink(main, '打开网页伙伴');
  await peer.bringToFront();
  const mainVisibility = await main.evaluate(() => document.visibilityState);
  const peerCommand = peer.getByLabel('世界指令');
  const peerStatus = peer.locator('#companion-status');
  await peer.getByText('已连接主游戏。', { exact: true }).waitFor();
  await peer.getByText('草原 · 世界版本 1', { exact: true }).waitFor();
  await peer.getByText('造一间小屋', { exact: true }).waitFor();
  async function sendFromCompanion(input: string) {
    const previous = await peer.locator('#companion-request').textContent();
    await peerCommand.fill(input);
    await peer.getByRole('button', { name: '发送', exact: true }).click();
    await peer.waitForFunction(text => document.querySelector('#companion-request')?.textContent !== text, previous);
    return (await peer.locator('#companion-request').textContent())!.split(' ').at(-1)!;
  }
  const addId = await sendFromCompanion('给刚才那间加一层');
  await peer.locator('#companion-receipt[data-status="committed"]').waitFor();
  await peer.getByText('草原 · 世界版本 2', { exact: true }).waitFor();
  const added = await revision(main, 2);
  assert.equal(added.house?.id, first.house?.id);
  assert.equal(added.house?.floors, 2);
  assert.equal(added.receipt?.requestId, addId);
  assert.equal(added.receipt?.origin, 'companion');
  assert.equal(added.receipt?.modelRoute?.model, model);
  assert.equal(await main.getByLabel('世界指令').inputValue(), '主游戏尚未发送的草稿');
  await peer.screenshot({ path: join(out, '01-companion-same-house.png') });

  const concurrentText = '把门刷成绿色';
  await main.getByLabel('世界指令').fill(concurrentText);
  await main.getByRole('button', { name: '发送', exact: true }).click();
  await eventually(() => held.has(concurrentText));
  const competingId = await sendFromCompanion('给刚才那间再加一层');
  await peer.locator('#companion-receipt[data-status="rejected"]').waitFor();
  const competingFeedback = await peer.locator('#companion-receipt').textContent();
  assert.equal(competingFeedback, '当前游戏正在处理操作，请稍后重试。');
  assert.equal((await revision(main, 2)).house?.id, first.house?.id);
  assert.equal(requests.some(request => request.requestId === competingId), false);
  await peer.screenshot({ path: join(out, '03-concurrent-edit-rejected.png') });
  held.get(concurrentText)?.();
  const raceWinner = await revision(main, 3);
  await peer.getByText('草原 · 世界版本 3', { exact: true }).waitFor();
  assert.equal(raceWinner.house?.id, first.house?.id);
  assert.equal(raceWinner.house?.floors, 2);
  assert.equal(raceWinner.house?.doorColor, '#307e57');

  const cancelText = '等待后主动取消';
  const canceledId = await sendFromCompanion(cancelText);
  await eventually(() => held.has(cancelText));
  await peer.getByRole('button', { name: '取消指令', exact: true }).click();
  await peer.locator('#companion-receipt[data-status="cancelled"]').waitFor();
  held.get(cancelText)?.();
  assert.equal((await revision(main, 3)).house?.floors, 2);

  const blueText = '把门刷成蓝色';
  const replayId = await sendFromCompanion(blueText);
  await eventually(() => held.has(blueText));
  await peer.goto(origin + '/runtime/empty.html', { waitUntil: 'domcontentloaded' });
  held.get(blueText)?.();
  const painted = await revision(main, 4);
  assert.equal(painted.receipt?.requestId, replayId);
  assert.equal(painted.house?.doorColor, '#315ebf');
  await main.close();
  await peer.goBack({ waitUntil: 'domcontentloaded' });
  await peer.getByText('等待同源主游戏连接。', { exact: true }).waitFor();
  assert.match(await peer.locator('#companion-request').textContent() ?? '', new RegExp(replayId, 'u'));
  const reopened = await openLink(peer, '打开主游戏');
  const durable = await revision(reopened, 4);
  await peer.getByText('草原 · 世界版本 4', { exact: true }).waitFor();
  await peer.locator('#companion-receipt[data-status="committed"]').waitFor();
  const recovered = await peer.locator('#companion-receipt').textContent();
  assert.equal(recovered, '已查到这次操作的存档回执。');
  assert.deepEqual(durable.house, painted.house);
  assert.equal(await peerStatus.textContent(), '已连接主游戏。');
  assert.equal(requests.length, 5);
  assert.deepEqual(requests.map(({ requestId }) => requestId),
    [first.receipt?.requestId, addId, raceWinner.receipt?.requestId, canceledId, replayId]);
  assert.deepEqual(errors, []);
  await peer.screenshot({ path: join(out, '02-reconnected-original-receipt.png') });
  await writeFile(join(out, 'readback.json'), JSON.stringify({ candidate: candidate.gameSha, sdkSha256: candidate.sdkDigest,
    chrome: browser.version(), mainVisibility, scope: 'ordinary main game and companion in Chrome with local model reply fixture',
    realModelCalls: 0, first, added, raceWinner, competingId, competingFeedback, painted, durable, recovered, requests, failureEvents, errors,
  }, null, 2) + '\n');
} finally {
  await browser?.close();
  lines.close();
  server.kill('SIGTERM');
}

async function eventually(condition: () => boolean) {
  const timeout = AbortSignal.timeout(12_000);
  while (!condition()) {
    timeout.throwIfAborted();
    await new Promise(resolve => setTimeout(resolve, 30));
  }
}
