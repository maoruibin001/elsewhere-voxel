import { openSceneSettings, selectCommandLane } from './browser-acceptance.model-ui.ts';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { chromium, type Page } from 'playwright';

interface House { id: string; x: number; z: number; doorColor: string; floors: number }
interface World {
  revision: number;
  house: House;
  houses: House[];
  receipt?: { origin: string; type: string; status: string };
  inputTick: number;
}
type TestWindow = { elsewhereObservation?: World };

const [stageArg, outArg] = process.argv.slice(2);
assert.ok(stageArg && outArg, 'Use: node browser-acceptance.recipes.ts STAGE OUTPUT');
const stage = resolve(stageArg);
const out = resolve(outArg);
const candidate = JSON.parse(await readFile(join(stage, 'candidate-manifest.json'), 'utf8'));
assert.equal(candidate.trackedClean, true);
await mkdir(out, { recursive: true });
const server = spawn(process.execPath, ['serve.mjs'], {
  cwd: stage, env: { ...process.env, EW_PROBE_PORT: '0' }, stdio: ['ignore', 'pipe', 'inherit'],
});
const lines = createInterface({ input: server.stdout! });

const observe = (page: Page) => page.evaluate(() => (window as unknown as TestWindow).elsewhereObservation!);
async function revision(page: Page, expected: number) {
  await page.waitForFunction((value) => {
    return (window as unknown as TestWindow).elsewhereObservation?.revision === value;
  }, expected, { timeout: 25_000 });
  return observe(page);
}
async function emulateCommand(page: Page, text: string, expected: number) {
  await selectCommandLane(page, 'local');
  await page.getByRole('textbox', { name: '世界指令' }).fill(text);
  await page.getByRole('button', { name: '发送', exact: true }).click();
  return revision(page, expected);
}
async function recipeStatus(page: Page, expected: string) {
  await page.waitForFunction((text) => document.querySelector('#recipe-status')?.textContent?.includes(text), expected);
  return (await page.locator('#recipe-status').textContent())!;
}
async function turnQuarter(page: Page) {
  const canvas = page.locator('#world');
  const bounds = await canvas.boundingBox();
  assert.ok(bounds && bounds.width > 574);
  const { inputTick } = await observe(page);
  await page.mouse.move(bounds.x + 22, bounds.y + bounds.height / 2);
  await page.mouse.down();
  try {
    await page.mouse.move(bounds.x + 546, bounds.y + bounds.height / 2, { steps: 8 });
  } finally {
    await page.mouse.up();
  }
  await page.waitForFunction((tick) => {
    return ((window as unknown as TestWindow).elsewhereObservation?.inputTick ?? 0) > tick;
  }, inputTick);
}

let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
try {
  const [port] = await once(lines, 'line', { signal: AbortSignal.timeout(10_000) });
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  const page = await browser.newPage({ viewport: { width: 1320, height: 900 } });
  const pageErrors: string[] = [];
  page.on('pageerror', error => pageErrors.push(error.message));
  await page.goto('http://127.0.0.1:' + Number(port), { waitUntil: 'domcontentloaded', timeout: 20_000 });
  await revision(page, 0);
  await emulateCommand(page, '造一间小屋', 1);
  await emulateCommand(page, '给刚才那间加一层', 2);
  const source = await emulateCommand(page, '把门刷成蓝色', 3);
  assert.equal(source.house.floors, 2);
  assert.equal(source.house.doorColor, '#315ebf');

  await openSceneSettings(page);
  await page.getByText('小屋配方', { exact: true }).click();
  const name = page.getByLabel('配方名称');
  const target = page.getByLabel('已保存的配方');
  const save = page.getByRole('button', { name: '保存当前小屋', exact: true });
  const place = page.getByRole('button', { name: '放置小屋', exact: true });
  await name.fill('双层蓝门');
  await save.click();
  const saved = await recipeStatus(page, '已保存「双层蓝门」第 1 版');
  await name.fill('双层蓝门');
  await save.click();
  const duplicated = await recipeStatus(page, '名称已使用');
  await name.fill('双层副本');
  await page.getByRole('button', { name: '复制为新配方', exact: true }).click();
  const copied = await recipeStatus(page, '已复制「双层副本」第 1 版');
  assert.equal(await target.inputValue(), '双层副本');
  await page.screenshot({ path: join(out, '01-saved-and-copied.png') });

  await place.click();
  const occupied = await recipeStatus(page, '离已有房屋太近');
  assert.deepEqual((await revision(page, 3)).houses, source.houses);
  await turnQuarter(page);
  await place.click();
  const first = await revision(page, 4);
  assert.equal(first.receipt?.origin, 'recipe');
  assert.notEqual(first.house.id, source.house.id);
  assert.equal(first.house.floors, source.house.floors);
  assert.equal(first.house.doorColor, source.house.doorColor);
  const red = await emulateCommand(page, '把门刷成红色', 5);
  assert.equal(red.house.id, first.house.id);
  assert.equal(red.house.doorColor, '#aa3a2b');
  assert.deepEqual(red.houses.find(house => house.id === source.house.id), source.house);

  await target.selectOption('双层蓝门');
  await page.getByRole('button', { name: '发布新版本', exact: true }).click();
  const published = await recipeStatus(page, '已发布「双层蓝门」第 2 版');
  assert.deepEqual((await revision(page, 5)).houses, red.houses);
  await turnQuarter(page);
  await target.selectOption('双层副本');
  await place.click();
  const oldCopy = await revision(page, 6);
  assert.equal(oldCopy.house.doorColor, source.house.doorColor);

  await turnQuarter(page);
  await target.selectOption('双层蓝门');
  await place.click();
  const newest = await revision(page, 7);
  assert.equal(newest.house.doorColor, red.house.doorColor);
  assert.equal(newest.house.floors, 2);
  assert.equal(new Set(newest.houses.map(house => house.id)).size, 4);
  assert.deepEqual(newest.houses.slice(0, 3), oldCopy.houses);
  await page.screenshot({ path: join(out, '02-versioned-placement.png') });

  const undone = await emulateCommand(page, '撤销刚才的操作', 8);
  assert.deepEqual(undone.houses, oldCopy.houses);
  await page.reload({ waitUntil: 'domcontentloaded' });
  const reopened = await revision(page, 8);
  assert.deepEqual(reopened.houses, undone.houses);
  await openSceneSettings(page);
  await page.getByText('小屋配方', { exact: true }).click();
  await page.waitForFunction(() => document.querySelectorAll('#recipe-target option').length === 2);
  assert.match((await target.locator('option').allTextContents()).join(' '), /双层蓝门.*第 2 版/);
  await page.screenshot({ path: join(out, '03-reopened.png') });
  assert.deepEqual(pageErrors, []);
  await writeFile(join(out, 'readback.json'), JSON.stringify({
    scope: 'normal player root, named recipe save, copy, occupied placement, independent versions, undo and reopen',
    candidate: candidate.gameSha, sdkSha256: candidate.sdkDigest, chrome: browser.version(),
    statuses: { saved, duplicated, copied, occupied, published },
    steps: { source, first, red, oldCopy, newest, undone, reopened }, pageErrors,
  }, null, 2) + '\n');
  console.log(JSON.stringify({ out, candidate: candidate.gameSha, finalRevision: reopened.revision }));
} finally {
  await browser?.close();
  lines.close();
  server.kill('SIGTERM');
}
