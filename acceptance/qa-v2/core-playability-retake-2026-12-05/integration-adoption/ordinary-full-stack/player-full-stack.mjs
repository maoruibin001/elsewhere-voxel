import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import { join, resolve } from 'node:path';
import { chromium } from 'file:///Users/maoruibin/.codex/worktrees/elsewhere-core-integration-qa/elsewhere-voxel/node_modules/playwright/index.mjs';

const stage = resolve(process.argv[2]);
const output = resolve(process.argv[3]);
const fixtures = resolve(process.argv[4]);
const identity = join(output, 'fixture-identity');
await mkdir(identity, { recursive: true });
const manifest = JSON.parse(await readFile(join(stage, 'candidate-manifest.json'), 'utf8'));
assert.equal(manifest.gameSha, 'ce9ad652df1594096d6997588af660a77fe749ff');
assert.equal(manifest.trackedClean, true);
assert.equal(manifest.sdkDigest, '070659ea57569a07f0de394e738df0b7adb740025f6c152964b20c91c0b0d27b');

const ledger = join(output, 'fixture-ledger.jsonl');
const trace = join(output, 'synthetic-turns.jsonl');
const release = join(output, 'release-fixture');
const server = spawn(process.execPath, ['serve.mjs'], { cwd: stage, stdio: ['ignore', 'pipe', 'inherit'],
  env: { PATH: process.env.PATH, TMPDIR: process.env.TMPDIR, HOME: identity, EW_PROBE_PORT: '0',
    EW_MIMI_CODEX_HOME: identity, EW_MIMI_CODEX_BIN: join(fixtures, 'synthetic-app-server'),
    EW_MIMI_MODEL: 'gpt-6.2-sol', EW_MIMI_ALLOWED_MODELS: 'subscription', EW_MIMI_REQUEST_LIMIT: 'subscription',
    EW_MIMI_SERVICE_TIER: 'priority', EW_MIMI_REASONING_EFFORT: 'medium', EW_MIMI_LEDGER_PATH: ledger } });

const results = { gameSha: manifest.gameSha, sdk: manifest.sdkDigest, chrome: null,
  modelBackend: 'synthetic app-server via production HTTP sidecar and persistent test ledger',
  realModelCalls: 0, noBrowserRouteOverrides: true, browserErrors: [] };
let browser;
try {
  const lines = createInterface({ input: server.stdout });
  const [port] = await once(lines, 'line', { signal: AbortSignal.timeout(10000) });
  const origin = 'http://127.0.0.1:' + Number(port);
  for (const file of ['game.mjs', 'scene.mjs']) {
    const response = await fetch(origin + '/' + file);
    assert.equal(createHash('sha256').update(Buffer.from(await response.arrayBuffer())).digest('hex'),
      manifest.jsDigests['/' + file]);
  }
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  results.chrome = browser.version();
  const page = await browser.newPage({ viewport: { width: 1320, height: 900 } });
  page.setDefaultTimeout(12000);
  page.on('pageerror', error => results.browserErrors.push(error.message));
  const world = page.locator('#world');
  const field = page.getByLabel('世界指令');
  const send = page.getByRole('button', { name: '发送', exact: true });

  async function revision(value) {
    await page.waitForFunction(expected => window.elsewhereObservation?.revision === expected &&
      window.elsewhereObservation?.frame?.frameId > 0, value);
    return page.evaluate(() => {
      const observation = window.elsewhereObservation;
      return { revision: observation.revision, player: observation.player, house: observation.house,
        frameId: observation.frame?.frameId, inputTick: observation.inputTick, tick: observation.tick,
        receipt: observation.receipt };
    });
  }
  async function hold(key, durationMs, expected) {
    await page.keyboard.down(key);
    try { await new Promise(resolveDelay => setTimeout(resolveDelay, durationMs)); }
    finally { await page.keyboard.up(key); }
    return revision(expected);
  }
  async function jsonLines(path) {
    return (await readFile(path, 'utf8')).trim().split('\n').map(line => JSON.parse(line));
  }
  await page.goto(origin, { waitUntil: 'domcontentloaded' });
  results.start = await revision(0);
  const settings = page.locator('#model-settings');
  await settings.getByText('模型设置', { exact: true }).click();
  await settings.getByText('已选择 GPT-6.2 Sol。', { exact: true }).waitFor();
  assert.equal(await settings.getByLabel('可用模型').inputValue(), 'gpt-6.2-sol');
  assert.equal(await settings.getByLabel('思考强度').inputValue(), 'medium');
  assert.ok(await page.locator('#model-speed').isChecked());

  await field.fill('创造一个小屋');
  const response = page.waitForResponse(value => value.url() === origin + '/api/model-plan' &&
    value.request().method() === 'POST', { timeout: 20000 });
  response.catch(() => {});
  await send.click();
  const pending = page.locator('#messages p[data-reply-state="pending"]').last();
  await pending.waitFor();
  results.cleared = (await field.inputValue()) === '';
  assert.equal(results.cleared, true);
  assert.ok(await world.evaluate(node => node === document.activeElement));
  results.waitingBefore = await revision(0);
  results.waitingAfter = await hold('KeyW', 650, 0);
  assert.ok(results.waitingAfter.tick > results.waitingBefore.tick);
  assert.ok(results.waitingBefore.player.z - results.waitingAfter.player.z > 0.15);
  assert.ok(await pending.isVisible());
  await page.screenshot({ path: join(output, '01-planning-while-player-walks.png') });
  await writeFile(release, 'release\n');

  const reply = await response;
  results.httpStatus = reply.status();
  const wire = await reply.json();
  results.providerResult = { ok: wire.ok, code: wire.code, requestId: wire.requestId, route: wire.route };
  assert.equal(reply.status(), 200);
  assert.equal(wire.route.model, 'gpt-6.2-sol');
  assert.equal(wire.route.requestedReasoningEffort, 'medium');
  assert.equal(wire.route.serviceTier, 'priority');
  results.created = await revision(1);
  assert.ok(results.created.house?.id);
  await page.screenshot({ path: join(output, '02-created.png') });

  await world.focus();
  results.strafe = await hold('KeyD', 450, 1);
  results.wall = await hold('KeyW', 1550, 1);
  results.press = await hold('KeyW', 360, 1);
  results.retreat = await hold('KeyS', 260, 1);
  const front = results.created.house.z + 2.75;
  assert.ok(results.wall.player.z > front && results.wall.player.z < front + 0.45);
  assert.ok(Math.abs(results.wall.player.z - results.press.player.z) < 0.05);
  assert.ok(results.retreat.player.z - results.press.player.z > 0.30);
  await page.screenshot({ path: join(output, '03-wall-interaction.png') });

  await page.reload({ waitUntil: 'domcontentloaded' });
  results.reopened = await revision(1);
  assert.equal(results.reopened.house?.id, results.created.house.id);
  results.turns = await jsonLines(trace);
  assert.equal(results.turns.length, 1);
  assert.deepEqual(results.turns[0]?.ledgerKindsAtTurnStart, ['historical-seed', 'call-reserved', 'call-turn-dispatched']);
  results.ledger = (await jsonLines(ledger)).map(({ kind, count, reconciliationStatus, requestId, entryId, outcome }) =>
    ({ kind, count, reconciliationStatus, requestId, entryId, outcome }));
  assert.deepEqual(results.ledger.map(row => row.kind), ['historical-seed', 'call-reserved', 'call-turn-dispatched', 'call-settled']);
  assert.equal(results.ledger[0].count, 18);
  assert.equal(results.ledger[0].reconciliationStatus, 'pending_reconciliation');
  assert.ok(results.ledger.slice(1, 3).every(row => row.requestId === wire.requestId));
  assert.ok(results.ledger.slice(1).every(row => row.entryId === results.ledger[1].entryId));
  assert.equal(results.ledger[3].outcome, 'ok');
  assert.deepEqual(results.browserErrors, []);
  results.pass = true;
} catch (error) {
  results.error = String(error);
  throw error;
} finally {
  await writeFile(join(output, 'readback.json'), JSON.stringify(results, null, 2) + '\n');
  await browser?.close();
  server.kill('SIGTERM');
}
