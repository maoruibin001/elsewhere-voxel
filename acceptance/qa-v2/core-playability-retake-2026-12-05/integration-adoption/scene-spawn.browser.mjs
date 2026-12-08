import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';

const [stagePath, outputPath, playwrightPath = '/Users/maoruibin/.codex/worktrees/elsewhere-core-integration-qa/elsewhere-voxel/node_modules/playwright/index.mjs'] = process.argv.slice(2);
assert.ok(stagePath && outputPath, 'Use: node scene-spawn.browser.mjs STAGE OUTPUT [PLAYWRIGHT]');
const stage = resolve(stagePath);
const output = resolve(outputPath);
const { chromium } = await import(pathToFileURL(resolve(playwrightPath)).href);
const candidate = JSON.parse(await readFile(join(stage, 'candidate-manifest.json'), 'utf8'));
assert.equal(candidate.trackedClean, true);
await mkdir(output, { recursive: true });
const environment = { ...process.env, EW_PROBE_PORT: '0' };
delete environment.EW_MIMI_CODEX_HOME;
delete environment.EW_MIMI_CODEX_BIN;
delete environment.EW_MIMI_MODEL;
const server = spawn(process.execPath, ['serve.mjs'], { cwd: stage, env: environment, stdio: ['ignore', 'pipe', 'inherit'] });
const stdout = createInterface({ input: server.stdout });
let browser;
try {
  const [port] = await once(stdout, 'line', { signal: AbortSignal.timeout(10000) });
  const url = 'http://127.0.0.1:' + Number(port);
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errors = [];
  let modelCalls = 0;
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', request => {
    if (request.method() === 'POST' && new URL(request.url()).pathname === '/api/model-plan') modelCalls++;
  });
  await page.goto(url);
  const chooser = page.getByLabel('场景与存档槽', { exact: true });
  const status = page.locator('#level-status');
  const world = page.locator('#world');
  await chooser.locator('option').first().waitFor({ state: 'attached' });
  const readPlayer = () => page.evaluate(() => {
    const state = window.elsewhereObservation;
    return { level: state?.level, player: state?.player, inputTick: state?.inputTick, tick: state?.tick };
  });
  const journeys = [];
  const names = ['战术竞技场', '机体拼装与试驾场', '防洪街区'];
  const routes = names.flatMap(name => ['A', 'B'].map(slot => name + ' · ' + slot + ' 档'));
  routes.push('碎石庭院 · A 档');
  for (const [index, label] of routes.entries()) {
    if (await chooser.inputValue() !== 'prairie@1/default') {
      await chooser.selectOption({ label: '草原' });
      await page.locator('#level-choice:not(:disabled)').waitFor({ timeout: 10000 });
    }
    await chooser.selectOption({ label });
    await page.locator('#level-choice:not(:disabled)').waitFor({ timeout: 12000 });
    const entry = { label, status: await status.innerText(), title: await page.locator('#level-title').innerText() };
    if (entry.status !== '已进入' + label) {
      journeys.push({ ...entry, passed: false });
      continue;
    }
    await world.focus();
    const start = await readPlayer();
    await page.keyboard.down('KeyW');
    try { await new Promise(resolve => setTimeout(resolve, 680)); }
    finally { await page.keyboard.up('KeyW'); }
    const end = await readPlayer();
    const movedMeters = Math.hypot(end.player.x - start.player.x, end.player.z - start.player.z);
    const passed = movedMeters > 0.30 && Math.abs(end.player.y - start.player.y) < 0.60 && end.inputTick > start.inputTick;
    await page.screenshot({ path: join(output, String(index + 1).padStart(2, '0') + '.png') });
    journeys.push({ ...entry, passed, start, end, movedMeters });
  }
  const identity = await (await page.request.get(url + '/candidate-manifest.json')).json();
  assert.equal(identity.gameSha, candidate.gameSha);
  await writeFile(join(output, 'readback.json'), JSON.stringify({ candidate: identity.gameSha, chrome: browser.version(),
    sdkDigest: identity.sdkDigest, modelCalls, journeys, errors }, null, 2) + '\n');
  console.log(JSON.stringify(journeys.map(({ label, status, movedMeters, passed }) => ({ label, status, movedMeters, passed }))));
  assert.equal(modelCalls, 0);
  assert.deepEqual(errors, []);
  assert.ok(journeys.every(item => item.passed), 'One or more scenes did not open with a movable player');
} finally {
  await browser?.close();
  stdout.close();
  server.kill('SIGTERM');
}
