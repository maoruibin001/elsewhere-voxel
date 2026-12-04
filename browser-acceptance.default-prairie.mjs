import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { parseModelOutput, readModelWireFormat } from './src/command/planner/protocol.ts';

const [stageArg, outArg] = process.argv.slice(2);
assert.ok(stageArg && outArg, 'Use: node browser-acceptance.default-prairie.mjs STAGE OUTPUT');
const stage = resolve(stageArg), out = resolve(outArg);
await mkdir(out, { recursive: true });
const candidate = JSON.parse(await readFile(join(stage, 'candidate-manifest.json'), 'utf8'));
const { createStageServer } = await import(pathToFileURL(join(stage, 'serve.mjs')).href);
const server = await createStageServer(stage);
server.listen(0, '127.0.0.1');
await once(server, 'listening');

let browser;
try {
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  const page = await browser.newPage({ viewport: { width: 1280, height: 850 } });
  page.setDefaultTimeout(25_000);
  const pageErrors = [];
  const fixtureModel = 'fixture-scope';
  const snapshots = [];
  let paidTurnRequests = 0;
  page.on('pageerror', error => pageErrors.push(error.message));
  await page.route('**/api/model-plan**', async route => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/model-plan/status') {
      return route.fulfill({ json: url.searchParams.has('models')
        ? { ok: true, defaultModel: fixtureModel, models: [{ model: fixtureModel, label: fixtureModel, supportsImages: true }] }
        : { configured: true, provider: 'openai', model: fixtureModel } });
    }
    const request = route.request().postDataJSON();
    if (request.input !== '生成一个飞机') {
      paidTurnRequests++;
      return route.abort();
    }
    const rawOutput = JSON.stringify({
      action: 'structure', color: null, message: null, structure: { template: 'aircraft-v1' },
      ...(request.accepts === 'structure-edit-v1' && { edit: null }),
      ...(request.query === 'allow' && { query: null }),
      ...(request.water && { water: null }),
    });
    const result = parseModelOutput(rawOutput, readModelWireFormat(request.accepts, request.editContext),
      undefined, request.query, request.water);
    assert.equal(result?.kind, 'structure');
    await route.fulfill({ json: { ok: true, requestId: request.requestId, rawOutput, result,
      route: { kind: 'codex', provider: 'openai', model: fixtureModel, threadId: 'fixture', turnId: 'create-aircraft' } } });
  });

  const origin = 'http://127.0.0.1:' + server.address().port;
  await page.goto(origin, { waitUntil: 'domcontentloaded' });
  const canvas = page.locator('#world');
  const toggle = page.locator('#scene-settings-toggle');
  const settings = page.locator('#scene-settings');
  const levels = page.locator('#level-choice');
  const mechanicsPanel = page.locator('#mechanics-panel');
  const read = () => page.evaluate(() => {
    const host = window.elsewhereGameplayHost;
    const state = window.elsewhereObservation;
    const mechanics = host.readMechanicsHud();
    return { slot: state.level?.storageSlot, revision: state.revision, nativeTick: state.tick,
      player: state.player, committedFrameId: state.frame.frameId,
      activeDemo: host.hasMechanicsDemo(), actors: host.buildVisualActors().map(actor => ({ id: actor.id, pos: actor.pos })),
      behaviorIds: mechanics.behaviors.map(item => item.id), fire: window.elsewhereFireWeatherView?.()?.sources.length ?? 0,
      ribbon: mechanics.dynamics.ribbon?.nodeHeightsY.length ?? 0,
      particles: mechanics.dynamics.particles.length,
      aircraft: state.physicsInteraction.flyingAircraft.map(item => ({ id: item.id, pos: item.nativePos })) };
  });
  const tick = () => page.evaluate(() => window.elsewhereInputLog().samples.at(-1)?.simTick ?? 0);
  async function waitTicks(amount) {
    await page.waitForFunction(target => (window.elsewhereInputLog().samples.at(-1)?.simTick ?? 0) >= target, (await tick()) + amount);
  }
  async function openSettings() {
    if (!(await settings.isVisible())) await toggle.click();
  }
  async function closeSettings() {
    if (await settings.isVisible()) await toggle.click();
  }
  async function enter(selection, slot) {
    await openSettings();
    await levels.selectOption(selection);
    await page.waitForFunction(key => window.elsewhereObservation?.level?.storageSlot === key &&
      !document.getElementById('send').disabled, slot);
  }
  async function emptyRoster(name) {
    const row = await read();
    assert.equal(row.activeDemo, false);
    assert.deepEqual(row.actors, []);
    assert.deepEqual(row.behaviorIds, []);
    assert.equal(row.ribbon, 0);
    assert.equal(row.particles, 0);
    assert.equal(await mechanicsPanel.evaluate(element => element.hidden), true);
    snapshots.push({ name, ...row });
    return row;
  }

  await page.waitForFunction(() => window.elsewhereObservation?.revision === 0 && !document.getElementById('send').disabled);
  await emptyRoster('ordinary first frame');
  const first = await canvas.screenshot({ path: join(out, '01-new-grass.png') });
  await waitTicks(25);
  await emptyRoster('ordinary idle');
  const idle = await canvas.screenshot({ path: join(out, '02-idle.png') });
  assert.equal(createHash('sha256').update(first).digest('hex'), createHash('sha256').update(idle).digest('hex'));

  const start = await read();
  await canvas.focus();
  await page.keyboard.down('KeyW');
  try { await waitTicks(7); }
  finally { await page.keyboard.up('KeyW'); }
  const walked = await emptyRoster('ordinary first movement');
  assert.ok(walked.player.z < start.player.z - 0.2);
  await canvas.screenshot({ path: join(out, '03-first-step.png') });

  await page.waitForFunction(model => document.getElementById('model-choice').value === model, fixtureModel);
  await page.getByLabel('世界指令').fill('生成一个飞机');
  await page.locator('#send').click();
  await page.waitForFunction(() => window.elsewhereObservation?.revision === 1 &&
    window.elsewhereObservation?.physicsInteraction.flyingAircraft[0]?.hasNativeBody);
  const built = await emptyRoster('model-planned geometry remains in ordinary world');
  assert.equal(built.aircraft.length, 1);

  await openSettings();
  const firePanel = page.locator('#fire-weather-panel');
  await firePanel.locator('summary').click();
  await page.locator('#fire-ignite').click();
  await page.waitForFunction(() => window.elsewhereObservation?.revision === 2 &&
    window.elsewhereFireWeatherView?.()?.sources[0]?.burningCells > 0);
  assert.equal((await emptyRoster('fire remains in ordinary world')).fire, 1);

  await enter('gravel-court@1/A', 'level:gravel-court@1:A');
  await emptyRoster('existing ordinary courtyard A slot');
  await enter('gravel-court@1/mechanics-demo', 'level:gravel-court@1:mechanics-demo');
  const demo = await read();
  assert.equal(demo.activeDemo, true);
  assert.ok(demo.actors.some(actor => actor.id === 'beh-gate'));
  assert.ok(demo.actors.some(actor => actor.id === 'beh-companion'));
  assert.equal(demo.ribbon, 9);
  assert.equal(await mechanicsPanel.evaluate(element => element.hidden), false);
  snapshots.push({ name: 'explicit mechanics first scene', ...demo });

  await openSettings();
  await mechanicsPanel.locator('summary').click();
  await page.locator('#mech-ribbon').click();
  await page.locator('#mech-emit-particles').click();
  await page.waitForFunction(() => window.elsewhereMechanicsView().dynamics.particles.length >= 2);
  await closeSettings();
  const pulseBefore = await page.evaluate(() => window.elsewhereMechanicsView().simTick);
  await waitTicks(16);
  const pulseAfter = await page.evaluate(() => window.elsewhereMechanicsView().simTick);
  assert.ok(pulseAfter - pulseBefore >= 15);
  assert.notDeepEqual((await read()).actors.find(actor => actor.id === 'beh-sentinel')?.pos,
    demo.actors.find(actor => actor.id === 'beh-sentinel')?.pos);
  await canvas.screenshot({ path: join(out, '04-explicit-mechanics-scene.png') });

  await enter('prairie@1/default', 'prairie');
  const restored = await emptyRoster('ordinary restored slot after mechanics');
  assert.equal(restored.revision, 2);
  assert.equal(restored.fire, 1);
  assert.deepEqual(restored.aircraft.map(item => item.id), built.aircraft.map(item => item.id));
  await waitTicks(20);
  const still = await emptyRoster('ordinary restored slot after idle');
  assert.equal(still.revision, 2);
  await canvas.screenshot({ path: join(out, '05-grass-reopened.png') });

  assert.deepEqual(pageErrors, []);
  assert.equal(paidTurnRequests, 0);
  await writeFile(join(out, 'readback.json'), JSON.stringify({
    stage, sdkDigest: candidate.sdkDigest, chrome: browser.version(),
    modelFixture: 'aircraft plan only', realModelCalls: 0, snapshots, pageErrors,
  }, null, 2) + '\n');
  console.log('Ordinary prairie and the explicit mechanics slot are isolated');
} finally {
  await browser?.close();
  server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
}
