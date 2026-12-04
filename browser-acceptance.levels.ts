import { openSceneSettings, selectCommandLane } from './browser-acceptance.model-ui.ts';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { chromium } from 'playwright';
import type { LevelSessionTarget } from './src/contracts/services/levels.ts';

interface Observation {
  readonly level: LevelSessionTarget;
  readonly viewMode: 'player' | 'overview';
  readonly overview?: { readonly horizontalFovRadians: number };
  readonly revision: number;
  readonly house?: { readonly id: string };
  readonly count: number;
  readonly structureSurfaces: number;
  readonly player: { readonly x: number; readonly y: number; readonly z: number };
}

interface TestWindow { readonly elsewhereObservation?: Observation }

const [stageArg, outArg] = process.argv.slice(2);
assert.ok(stageArg && outArg, 'Use: node browser-acceptance.levels.ts STAGE OUTPUT');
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
  const origin = 'http://127.0.0.1:' + Number(port);
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  const page = await browser.newPage({ viewport: { width: 1320, height: 900 } });
  const pageErrors: string[] = [];
  page.on('pageerror', error => pageErrors.push(error.message));
  let breakTarget = false;
  let refusedAssets = 0;
  await page.route(origin + '/doorway.meshbin', route => {
    if (!breakTarget) return route.continue();
    refusedAssets++;
    return route.fulfill({ status: 503, contentType: 'text/plain', body: 'isolated asset availability fixture' });
  });
  await page.goto(origin, { waitUntil: 'domcontentloaded' });
  const choice = page.getByLabel('场景与存档槽');
  const field = page.getByLabel('世界指令', { exact: true });
  const log = page.getByRole('log');
  const status = page.locator('#level-status');
  const canvas = page.locator('#world');
  const references = page.locator('.reference-image-list img');
  const switchSamples: { label: string; elapsedMs: number }[] = [];
  const observe = () => page.evaluate(() => (window as unknown as TestWindow).elsewhereObservation!);
  async function active(storageSlot: string) {
    await page.waitForFunction(slot => (window as unknown as TestWindow).elsewhereObservation?.level?.storageSlot === slot, storageSlot);
    return observe();
  }
  async function enter(key: string, storageSlot: string, label: string) {
    const started = performance.now();
    await openSceneSettings(page);
    await choice.selectOption(key);
    try {
      await page.getByText('已进入' + label, { exact: true }).waitFor({ timeout: 25_000 });
    } catch (error) {
      const feedback = await status.textContent();
      throw new Error('The target was not published by the ordinary chooser: ' + feedback, { cause: error });
    }
    const state = await active(storageSlot);
    switchSamples.push({ label, elapsedMs: performance.now() - started });
    return state;
  }
  async function checkpoint(name: string) {
    await openSceneSettings(page);
    const panel = page.locator('#checkpoint-panel');
    if (!(await panel.evaluate((element: HTMLDetailsElement) => element.open))) await panel.locator('summary').click();
    await page.getByLabel('检查点名称').fill(name);
    await page.getByRole('button', { name: '保存检查点', exact: true }).click();
    await page.getByText(`已保存检查点「${name}」。`, { exact: true }).waitFor();
  }
  const checkpoints = () => page.locator('#checkpoint-target option').allTextContents();
  async function imageIdentity() {
    if (await references.count() === 0) return undefined;
    return references.first().evaluate(async image => {
      const source = await fetch((image as HTMLImageElement).src);
      const sha = await crypto.subtle.digest('SHA-256', await source.arrayBuffer());
      return Array.from(new Uint8Array(sha), byte => byte.toString(16).padStart(2, '0')).join('');
    });
  }
  async function attachReference(color: string) {
    const png = await page.evaluate(fill => {
      const icon = document.createElement('canvas');
      icon.width = icon.height = 24;
      const context = icon.getContext('2d')!;
      context.fillStyle = fill;
      context.fillRect(0, 0, 24, 24);
      return icon.toDataURL('image/png').split(',')[1];
    }, color);
    await page.locator('[data-chat-images] input[type="file"]').setInputFiles({
      name: 'slot-reference.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64'),
    });
    await page.getByText('已添加 1 张参考图。', { exact: true }).waitFor();
    const identity = await imageIdentity();
    assert.ok(identity);
    return identity;
  }

  const yardKey = 'gravel-court@1/';
  const yardSlot = 'level:gravel-court@1:';
  const prairie = await active('prairie');
  const prairieImage = await attachReference('#64997a');
  await canvas.focus();
  await page.keyboard.press('F6');
  await page.getByText('全景视图', { exact: true }).waitFor();
  await canvas.hover();
  await page.mouse.wheel(0, -100);
  await page.waitForFunction(() => ((window as unknown as TestWindow).elsewhereObservation?.overview?.horizontalFovRadians ?? Infinity) < Math.PI / 2);
  const yardA = await enter(yardKey + 'A', yardSlot + 'A', '碎石庭院 · A 档');
  assert.equal(await imageIdentity(), undefined);
  assert.equal(yardA.viewMode, 'player');
  assert.equal(yardA.revision, 0);
  assert.ok(yardA.structureSurfaces > 0);
  assert.equal(yardA.player.x, -0.5);
  assert.equal(yardA.player.z, 2);
  assert.ok(Math.abs(yardA.player.y - 0.54) < 0.03);
  const dialogue = page.locator('details[data-chat-panel]');
  await field.focus();
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => document.activeElement === document.getElementById('world') &&
    !document.querySelector<HTMLDetailsElement>('details[data-chat-panel]')?.open);
  const chatFocusAfterSwitch = await page.evaluate(() => ({ target: document.activeElement?.id, connected: document.activeElement?.isConnected }));
  assert.deepEqual(chatFocusAfterSwitch, { target: 'world', connected: true });
  await dialogue.locator(':scope > summary').press('Enter');
  await canvas.focus();
  await page.keyboard.press('F6');
  await page.waitForFunction(() => (window as unknown as TestWindow).elsewhereObservation?.overview?.horizontalFovRadians === Math.PI / 2);
  await page.keyboard.press('F6');
  await page.waitForFunction(() => (window as unknown as TestWindow).elsewhereObservation?.viewMode === 'player');
  await page.keyboard.down('KeyW');
  try {
    await page.waitForFunction(z => ((window as unknown as TestWindow).elsewhereObservation?.player.z ?? 0) > z + 0.25, yardA.player.z);
  } finally {
    await page.keyboard.up('KeyW');
  }
  const moving = await observe();
  assert.ok(moving.player.y > 0.48);
  await checkpoint('庭院 A 检查点');
  await selectCommandLane(page, 'local');
  await field.fill('造一间小屋');
  await page.getByRole('button', { name: '发送', exact: true }).click();
  await page.getByText('已保存 · 版本 1', { exact: true }).waitFor();
  const edited = await observe();
  assert.ok(edited.house?.id);
  await log.getByText('小屋 1已经建好，沿小路穿过门洞就能进去。', { exact: true }).waitFor();
  const messagesA = await log.locator('p').allTextContents();
  const imageA = await attachReference('#b63730');
  await field.fill('A 档草稿');
  await page.screenshot({ path: join(out, '01-yard-a-edited.png') });

  breakTarget = true;
  await openSceneSettings(page);
  await choice.selectOption(yardKey + 'B');
  await page.getByText('固定 Modeling 门框资产未找到', { exact: true }).waitFor();
  breakTarget = false;
  const afterFailed = await active(yardSlot + 'A');
  assert.equal(refusedAssets, 1);
  assert.equal(await choice.inputValue(), yardKey + 'A');
  assert.equal(afterFailed.revision, edited.revision);
  assert.deepEqual(afterFailed.house, edited.house);
  assert.equal(await field.inputValue(), 'A 档草稿');
  assert.deepEqual(await log.locator('p').allTextContents(), messagesA);
  assert.equal(await imageIdentity(), imageA);

  const yardB = await enter(yardKey + 'B', yardSlot + 'B', '碎石庭院 · B 档');
  assert.equal(yardB.revision, 0);
  assert.equal(yardB.count, 0);
  assert.equal(yardB.structureSurfaces, yardA.structureSurfaces);
  assert.deepEqual(await checkpoints(), []);
  assert.equal(await field.inputValue(), '');
  const messagesB = await log.locator('p').allTextContents();
  assert.equal(messagesB.length, 1);
  assert.equal(await imageIdentity(), undefined);
  const imageB = await attachReference('#3569ac');
  assert.equal(new Set([prairieImage, imageA, imageB]).size, 3);
  await field.fill('B 档草稿');
  await checkpoint('庭院 B 检查点');
  await page.screenshot({ path: join(out, '02-yard-b-independent.png') });

  const returned = await enter(yardKey + 'A', yardSlot + 'A', '碎石庭院 · A 档');
  assert.equal(returned.revision, 1);
  assert.deepEqual(returned.house, edited.house);
  assert.deepEqual(await checkpoints(), ['庭院 A 检查点']);
  assert.equal(await field.inputValue(), 'A 档草稿');
  assert.deepEqual(await log.locator('p').allTextContents(), messagesA);
  assert.equal(await imageIdentity(), imageA);
  await page.screenshot({ path: join(out, '03-yard-a-restored.png') });
  await enter(yardKey + 'B', yardSlot + 'B', '碎石庭院 · B 档');
  assert.equal(await imageIdentity(), imageB);
  assert.equal(await field.inputValue(), 'B 档草稿');
  await enter('prairie@1/default', 'prairie', '草原');
  assert.equal(await imageIdentity(), prairieImage);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await active('prairie');
  const reopened = await enter(yardKey + 'B', yardSlot + 'B', '碎石庭院 · B 档');
  assert.equal(reopened.revision, 0);
  assert.deepEqual(await checkpoints(), ['庭院 B 检查点']);
  assert.deepEqual(await log.locator('p').allTextContents(), messagesB);
  assert.equal(await imageIdentity(), undefined);
  assert.deepEqual(pageErrors, []);
  await writeFile(join(out, 'readback.json'), JSON.stringify({
    scope: 'ordinary play and level chooser in real Chrome WebGPU, IndexedDB slots, plus a single interrupted asset fetch fixture',
    candidate: candidate.gameSha, sdkSha256: candidate.sdkDigest, chrome: browser.version(),
    prairie, yardA, moving, edited, refusedAssets, afterFailed, yardB, returned, reopened, switchSamples, pageErrors,
    conversations: { messagesA, messagesB, restoredDraftA: 'A 档草稿', separateDraftB: 'B 档草稿', chatFocusAfterSwitch },
    referenceImages: { prairie: prairieImage, yardA: imageA, yardB: imageB, samePageRestored: true },
  }, null, 2) + '\n');
} finally {
  await browser?.close();
  lines.close();
  server.kill('SIGTERM');
}
