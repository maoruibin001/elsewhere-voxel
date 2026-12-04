import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { parseModelOutput, readModelWireFormat } from './src/command/planner/protocol.ts';
import { aircraftOrbitPeriodTicks } from './src/contracts/services/stored-structures.ts';

const [stageArg, evidencePath] = process.argv.slice(2);
assert.ok(stageArg && evidencePath, 'Use: node browser-acceptance.world-tick.mjs STAGE EVIDENCE_JSON');
const stage = resolve(stageArg);
const manifest = JSON.parse(await readFile(join(stage, 'candidate-manifest.json'), 'utf8'));
const { createStageServer } = await import(pathToFileURL(join(stage, 'serve.mjs')).href);
const server = await createStageServer(stage);
server.listen(0, '127.0.0.1');
await once(server, 'listening');

let browser;
const releasePlanner = Promise.withResolvers();
const releaseLevel = Promise.withResolvers();
const requestedLevelAsset = Promise.withResolvers();
try {
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const model = 'gpt-6.2-sol';
  page.setDefaultTimeout(20_000);
  let plans = 0;
  let holdLevelAsset = false;
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/doorway.meshbin', async route => {
    if (holdLevelAsset) {
      requestedLevelAsset.resolve();
      await releaseLevel.promise;
    }
    await route.continue();
  });
  await page.route('**/api/model-plan**', async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.pathname === '/api/model-plan/status') {
      return route.fulfill({ json: url.searchParams.has('models')
        ? { ok: true, defaultModel: model, defaultReasoningEffort: 'medium', defaultServiceTier: 'priority',
          models: [{ model, label: model, supportsImages: true, supportsFast: true,
            supportedReasoningEfforts: ['medium'], defaultReasoningEffort: 'medium' }] }
        : { configured: true, provider: 'openai', model } });
    }
    plans++;
    if (plans > 1) {
      await releasePlanner.promise;
      await route.abort().catch(() => {});
      return;
    }
    const input = request.postDataJSON();
    assert.equal(input.input, '生成一个飞机');
    const rawOutput = JSON.stringify({
      action: 'structure', color: null, message: null, structure: { template: 'aircraft-v1' },
      ...(input.accepts === 'structure-edit-v1' && { edit: null }),
      ...(input.query === 'allow' && { query: null }),
      ...(input.water && { water: null }),
    });
    const result = parseModelOutput(rawOutput, readModelWireFormat(input.accepts, input.editContext),
      undefined, input.query, input.water);
    assert.equal(result?.kind, 'structure');
    return route.fulfill({ json: {
      ok: true, requestId: input.requestId, rawOutput, result,
      route: { kind: 'codex', provider: 'openai', model, serviceTier: 'priority',
        requestedReasoningEffort: 'medium', threadId: 'world-tick-fixture', turnId: 'world-tick-create' },
    } });
  });

  const read = () => page.evaluate(() => window.elsewhereObservation);
  const field = page.getByLabel('世界指令');
  const canvas = page.locator('#world');
  const level = page.locator('#level-choice');
  const samples = [];
  async function input(text) { await field.fill(text); await field.press('Enter'); }
  async function mode(name) {
    await page.waitForFunction(value => window.elsewhereObservation?.viewMode === value, name);
  }
  async function measure(label) {
    const before = await read();
    await page.waitForFunction(tick => (window.elsewhereObservation?.inputTick ?? 0) >= tick, before.inputTick + 14);
    const after = await read();
    const a = before.physicsInteraction.flyingAircraft[0];
    const b = after.physicsInteraction.flyingAircraft[0];
    assert.equal(before.viewMode, after.viewMode);
    assert.equal(a.id, b.id);
    assert.ok(a.hasNativeBody && b.hasNativeBody);
    assert.equal(a.blocked, false);
    assert.equal(b.blocked, false);
    assert.equal(after.tick - before.tick, after.inputTick - before.inputTick, label + ': native world must advance once per kernel tick');
    assert.equal((b.flightTick - a.flightTick + aircraftOrbitPeriodTicks) % aircraftOrbitPeriodTicks,
      (after.inputTick - before.inputTick) % aircraftOrbitPeriodTicks, label + ': aircraft must advance once per kernel tick');
    assert.deepEqual(b.nativePos, b.renderPos);
    assert.notDeepEqual(b.nativePos, a.nativePos);
    assert.deepEqual(after.player, before.player);
    samples.push({ label, mode: after.viewMode, inputTicks: [before.inputTick, after.inputTick], worldTicks: [before.tick, after.tick],
      flightTicks: [a.flightTick, b.flightTick], renderPos: b.renderPos, nativePos: b.nativePos });
  }

  await page.goto('http://127.0.0.1:' + server.address().port, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => !document.getElementById('send')?.disabled && window.elsewhereObservation?.revision === 0);
  await page.waitForFunction(value => document.getElementById('model-choice')?.value === value, model);
  const drySceneTick = (await read()).tick;
  const dryKernelTick = await page.evaluate(() => window.elsewhereInputLog().samples.at(-1)?.simTick ?? 0);
  await page.waitForFunction(tick => (window.elsewhereInputLog().samples.at(-1)?.simTick ?? 0) > tick + 14, dryKernelTick);
  await canvas.focus();
  await page.keyboard.press('F6');
  await mode('overview');
  const dryOverview = await read();
  assert.ok(dryOverview.tick - drySceneTick >= 14, 'blank standing scene must already have stepped the native world');
  await page.keyboard.press('F6');
  await mode('player');

  await input('生成一个飞机');
  await page.waitForFunction(() => window.elsewhereObservation?.revision === 1 &&
    window.elsewhereObservation?.physicsInteraction.flyingAircraft[0]?.flightTick > 2);
  await measure('standing without input');

  await canvas.focus();
  await page.keyboard.press('F6');
  await mode('overview');
  await page.keyboard.down('KeyW');
  try { await measure('F6 overview with pan input'); }
  finally { await page.keyboard.up('KeyW'); }
  await page.keyboard.press('F6');
  await mode('player');

  await page.locator('#view-aircraft').click();
  await mode('aircraft');
  await measure('aircraft observation view');
  await page.keyboard.press('Escape');
  await mode('player');

  await input('再规划一个物体');
  await page.locator('#model-cancel').waitFor();
  await measure('planner waiting with the live world');
  await page.locator('#model-cancel').click();
  releasePlanner.resolve();
  await page.waitForFunction(() => !document.getElementById('send')?.disabled);
  assert.equal((await read()).revision, 1);

  async function openLevelChooser() {
    const toggle = page.locator('#scene-settings-toggle');
    if (await toggle.isVisible() && !(await page.locator('#scene-settings').isVisible())) await toggle.click();
  }
  holdLevelAsset = true;
  await openLevelChooser();
  await level.selectOption('gravel-court@1/A');
  await Promise.race([requestedLevelAsset.promise, new Promise((_, reject) => {
    const deadline = setTimeout(() => reject(new Error('Scene switch did not request its asset')), 8_000);
    deadline.unref();
  })]);
  assert.equal((await read()).revision, 1);
  const pauseFrom = await page.evaluate(() => window.elsewhereInputLog().samples.at(-1).simTick);
  await page.waitForFunction(tick => (window.elsewhereInputLog().samples.at(-1)?.simTick ?? 0) >= tick, pauseFrom + 14);
  const paused = await page.evaluate(tick => window.elsewhereInputLog().samples.filter(sample => sample.simTick > tick), pauseFrom);
  assert.ok(paused.length >= 14 && paused.every(sample => sample.paused && sample.buttons === 0));
  assert.equal((await read()).revision, 1);
  holdLevelAsset = false;
  releaseLevel.resolve();
  await page.waitForFunction(() => window.elsewhereObservation?.revision === 0 &&
    window.elsewhereObservation.physicsInteraction.flyingAircraft.length === 0 && !document.getElementById('send').disabled);
  await openLevelChooser();
  await level.selectOption('prairie@1/default');
  await page.waitForFunction(() => window.elsewhereObservation?.revision === 1 &&
    window.elsewhereObservation?.physicsInteraction.flyingAircraft[0]?.flightTick > 2 && !document.getElementById('send').disabled);
  await measure('return to the saved plane');
  assert.deepEqual(errors, []);
  assert.equal(plans, 2);
  await writeFile(resolve(evidencePath), JSON.stringify({
    stage, chrome: browser.version(), sdkDigest: manifest.sdkDigest, localFixturePlans: plans,
    realModelTurns: 0, drySceneTick, dryOverviewTick: dryOverview.tick, pausedTicks: paused.length, samples, errors,
  }, null, 2) + '\n');
  console.log('Native fixed-step browser regression passed');
} finally {
  releasePlanner.resolve();
  releaseLevel.resolve();
  await browser?.close();
  server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
}
