import { openSceneSettings, selectCommandLane } from './browser-acceptance.model-ui.ts';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { chromium, type Page } from 'playwright';

interface Observation {
  revision: number;
  runtime?: string;
  house?: { id: string; doorColor: string; floors: number };
  receipt?: { type: string; origin: string; status: string };
}

const [oldArg, stageArg, outArg] = process.argv.slice(2);
assert.ok(oldArg && stageArg && outArg, 'Use: node browser-acceptance.storage.ts OLD_STAGE NEW_STAGE OUTPUT');
const stages = [resolve(oldArg), resolve(stageArg)];
const out = resolve(outArg);
const [oldCandidate, candidate] = await Promise.all(stages.map(async (path) => {
  const identity = JSON.parse(await readFile(join(path, 'candidate-manifest.json'), 'utf8'));
  assert.equal(identity.trackedClean, true);
  return identity;
}));
assert.notEqual(oldCandidate.gameSha, candidate.gameSha);
assert.equal(oldCandidate.sdkDigest, candidate.sdkDigest);
await mkdir(out, { recursive: true });

async function serve(stage: string, requestedPort = '0') {
  const processHandle = spawn(process.execPath, ['serve.mjs'], {
    cwd: stage, env: { ...process.env, EW_PROBE_PORT: requestedPort }, stdio: ['ignore', 'pipe', 'inherit'],
  });
  const lines = createInterface({ input: processHandle.stdout! });
  const close = once(processHandle, 'close');
  async function stop() {
    processHandle.kill('SIGTERM');
    await close;
    lines.close();
  }
  try {
    const [port] = await once(lines, 'line', { signal: AbortSignal.timeout(10_000) });
    assert.match(port, /^\d+$/);
    return { port: port as string, stop };
  } catch (error) {
    await stop();
    throw error;
  }
}

function observe(page: Page) {
  return page.evaluate(() => (window as unknown as { elsewhereObservation: Observation }).elsewhereObservation);
}

async function waitForRevision(page: Page, revision: number) {
  await page.waitForFunction((expected) => {
    return (window as unknown as { elsewhereObservation?: Observation }).elsewhereObservation?.revision === expected;
  }, revision, { timeout: 25_000 });
  return observe(page);
}

async function submit(page: Page, text: string, revision: number) {
  const lane = page.locator('#command-route');
  if (await lane.count()) await selectCommandLane(page, 'local');
  await page.getByRole('textbox', { name: '世界指令' }).fill(text);
  await page.getByRole('button', { name: '发送', exact: true }).click();
  return waitForRevision(page, revision);
}

function databaseVersion(page: Page) {
  return page.evaluate(async () => {
    return (await indexedDB.databases()).find(database => database.name === 'elsewhere-voxel-world')?.version;
  });
}

let server: Awaited<ReturnType<typeof serve>> | undefined;
let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
try {
  server = await serve(stages[0]);
  const port = server.port;
  const origin = 'http://127.0.0.1:' + port;
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  const context = await browser.newContext({ viewport: { width: 1320, height: 858 } });
  const pageErrors: string[] = [];
  async function visit() {
    const page = await context.newPage();
    page.on('pageerror', error => pageErrors.push(error.message));
    await page.goto(origin, { waitUntil: 'domcontentloaded', timeout: 20_000 });
    return page;
  }

  const legacy = await visit();
  await waitForRevision(legacy, 0);
  const created = await submit(legacy, '造一间小屋', 1);
  assert.ok(created.house?.id);
  const painted = await submit(legacy, '把门刷成蓝色', 2);
  assert.deepEqual(painted.house, { ...created.house, doorColor: '#315ebf' });
  const oldDatabase = await databaseVersion(legacy);
  assert.equal(oldDatabase, 1);
  await legacy.screenshot({ path: join(out, '01-prior-build-v1.png') });
  await legacy.close();
  await server.stop();
  server = undefined;

  server = await serve(stages[1], port);
  assert.equal(server.port, port);
  const page = await visit();
  const migrated = await waitForRevision(page, 2);
  assert.equal(migrated.runtime, 'fixed-60hz');
  assert.deepEqual(migrated.house, painted.house);
  const newDatabase = await databaseVersion(page);
  assert.equal(newDatabase, 2);
  await page.getByText('世界检查点', { exact: true }).click();
  await page.getByLabel('检查点名称').fill('旧档蓝门');
  await openSceneSettings(page);
  await page.getByRole('button', { name: '保存检查点', exact: true }).click();
  await page.waitForFunction(() => document.querySelector('#checkpoint-status')?.textContent?.includes('已保存检查点'));
  const saved = await observe(page);
  assert.equal(saved.revision, 2);
  await page.screenshot({ path: join(out, '02-migrated-and-saved.png') });

  const upstairs = await submit(page, '给刚才那间加一层', 3);
  assert.deepEqual(upstairs.house, { ...migrated.house, floors: 2 });
  const red = await submit(page, '把门刷成红色', 4);
  assert.deepEqual(red.house, { ...upstairs.house, doorColor: '#aa3a2b' });
  await page.getByLabel('恢复目标').selectOption('旧档蓝门');
  await openSceneSettings(page);
  await page.getByRole('button', { name: '恢复检查点', exact: true }).click();
  const restored = await waitForRevision(page, 5);
  assert.deepEqual(restored.house, migrated.house);
  assert.equal(restored.receipt?.type, 'restore-checkpoint');
  assert.equal(restored.receipt?.origin, 'checkpoint');
  await page.screenshot({ path: join(out, '03-restored.png') });

  const undone = await submit(page, '撤销刚才的操作', 6);
  assert.deepEqual(undone.house, red.house);
  assert.equal(undone.receipt?.type, 'undo-checkpoint-restore');
  assert.equal(undone.receipt?.status, 'committed');
  await page.screenshot({ path: join(out, '04-undo-restore.png') });
  await page.close();

  const reopened = await visit();
  const persisted = await waitForRevision(reopened, 6);
  assert.deepEqual(persisted.house, undone.house);
  await reopened.getByText('世界检查点', { exact: true }).click();
  assert.equal(await reopened.getByLabel('恢复目标').inputValue(), '旧档蓝门');
  assert.deepEqual(pageErrors, []);
  await writeFile(join(out, 'readback.json'), JSON.stringify({
    scope: 'normal player root on both candidates; one origin and browser context; IndexedDB read-only version inspection',
    oldCandidate: oldCandidate.gameSha, candidate: candidate.gameSha, sdkSha256: candidate.sdkDigest,
    chrome: browser.version(), databaseVersions: [oldDatabase, newDatabase],
    steps: { created, painted, migrated, saved, upstairs, red, restored, undone, persisted }, pageErrors,
  }, null, 2) + '\n');
  console.log(JSON.stringify({ out, oldCandidate: oldCandidate.gameSha, candidate: candidate.gameSha, finalRevision: persisted.revision }));
} finally {
  await browser?.close();
  await server?.stop();
}
