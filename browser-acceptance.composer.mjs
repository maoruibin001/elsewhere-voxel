import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { parseModelOutput, readModelWireFormat } from './src/command/planner/protocol.ts';

const [stageArg, evidencePath, mode] = process.argv.slice(2);
assert.ok(stageArg && evidencePath && (!mode || mode === '--catch-up'),
  'Use: node browser-acceptance.composer.mjs STAGE EVIDENCE_JSON [--catch-up]');
const slowFrames = mode === '--catch-up';
const stage = resolve(stageArg);
const identity = JSON.parse(await readFile(join(stage, 'candidate-manifest.json'), 'utf8'));
const { createStageServer } = await import(pathToFileURL(join(stage, 'serve.mjs')).href);
const server = await createStageServer(stage);
const serveStatic = server.listeners('request')[0];
server.removeListener('request', serveStatic);
const fixtureTurns = [];
const defaultModel = 'gpt-6.2-sol';
const alternateModel = 'gpt-6.2-astra';
const statuses = [];
function compactFixture() {
  const modules = Array.from({ length: 16 }, (_, i) => ({
    moduleId: 'block-' + i, bounds: { min: [i - 8, 0, -1], max: [i - 7, 4, 1] }, dependsOn: [],
  }));
  return {
    plan: { planId: 'fixture-blocks', bounds: { min: [-8, 0, -1], max: [8, 4, 1] }, modules },
    // The first two-tick growth sample has zero or half progress, so the suspended
    // solids cannot be mistaken for a drawn growing part when the renderer catches up.
    modules: modules.map(({ moduleId, bounds }) => ({ moduleId, revision: 1,
      description: { kind: 'grid-box-v1', materialId: 'stone',
        cutout: { min: bounds.min, max: [bounds.max[0], 2, bounds.max[2]] } } })),
  };
}
const modelRecord = model => ({
  model, label: model, supportsImages: true, supportsFast: true,
  defaultReasoningEffort: 'medium', supportedReasoningEfforts: ['low', 'medium', 'high'],
});
function streamLine(response, data) {
  response.write(JSON.stringify(data) + '\n');
}
function json(response, data) {
  response.writeHead(200, { 'Content-Type': 'application/json' });
  response.end(JSON.stringify(data));
}
server.on('request', async (request, response) => {
  const url = new URL(request.url, 'http://127.0.0.1');
  if (url.pathname === '/api/model-plan/status') {
    return json(response, url.searchParams.has('models')
      ? { ok: true, defaultModel, defaultReasoningEffort: 'medium', defaultServiceTier: 'priority',
        models: [modelRecord(defaultModel), modelRecord(alternateModel)] }
      : { configured: true, provider: 'openai', model: defaultModel });
  }
  if (url.pathname !== '/api/model-plan') return serveStatic(request, response);
  const buffers = [];
  for await (const chunk of request) buffers.push(chunk);
  const input = JSON.parse(Buffer.concat(buffers));
  const turn = { input, response, closed: false };
  fixtureTurns.push(turn);
  response.once('close', () => { turn.closed = true; });
  response.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
  response.flushHeaders();
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
let browser;
try {
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  page.setDefaultTimeout(15_000);
  if (slowFrames) {
    await page.addInitScript(() => {
      const raf = window.requestAnimationFrame.bind(window);
      window.requestAnimationFrame = callback => raf(timestamp => {
        // Stress fixed-step catch-up after the genuine coarse frame and before the fixtures settle.
        if (window.delayConstructionFrames && callback.name === 'animate') {
          window.delayedConstructionFrameCount = (window.delayedConstructionFrameCount ?? 0) + 1;
          setTimeout(() => raf(callback), 100);
        } else callback(timestamp);
      });
    });
  }
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('http://127.0.0.1:' + server.address().port, { waitUntil: 'domcontentloaded' });
  const view = page.locator('#world');
  const model = page.locator('#model-choice');
  const effort = page.locator('#model-effort');
  const speed = page.locator('#model-speed');
  const field = page.locator('#command');
  const send = page.locator('#send');
  const status = page.locator('#model-status');
  const settings = page.locator('#model-quick-settings > summary');
  const retry = page.locator('#model-retry');
  const observe = () => page.evaluate(() => window.elsewhereObservation);
  const prompt = slowFrames ? '生成一个拼装台' : '生成一个飞机';

  async function readStage(stage, expected) {
    await page.waitForFunction(value => document.getElementById('model-status').dataset.stage === value, stage);
    assert.match(await status.innerText(), expected);
    statuses.push(stage);
  }
  function event(turn, next) {
    streamLine(turn.response, { kind: 'plan-stage', requestId: turn.input.requestId, event: next });
  }
  async function waitTurns(count) {
    for (let retry = 0; fixtureTurns.length < count && retry < 120; retry++) {
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    assert.equal(fixtureTurns.length, count);
    return fixtureTurns[count - 1];
  }

  await page.waitForFunction(() => !document.getElementById('send')?.disabled);
  assert.equal((await observe()).revision, 0);
  assert.equal(await page.locator('#model-settings').getAttribute('open'), null);
  assert.equal(await page.locator('#receipt-banner').isVisible(), false);
  assert.equal(await page.getByRole('button', { name: '添加参考图' }).isVisible(), true);
  await settings.click();
  await page.waitForFunction(value => document.getElementById('model-choice')?.value === value, defaultModel);
  assert.equal(await effort.inputValue(), 'medium');
  assert.equal(await speed.isChecked(), true);
  await model.selectOption(alternateModel);
  await effort.selectOption('low');
  await speed.uncheck();
  await model.press('Escape');
  assert.equal(await page.locator('#model-quick-settings').getAttribute('open'), null);
  assert.equal(await page.locator('[data-chat-panel]').getAttribute('open'), '');

  await field.fill(prompt);
  await field.dispatchEvent('compositionstart');
  await field.press('Enter');
  assert.equal(fixtureTurns.length, 0);
  await field.dispatchEvent('compositionend');
  await field.press('Enter');
  const first = await waitTurns(1);
  assert.equal(first.input.input, prompt);
  assert.equal(first.input.model, alternateModel);
  assert.equal(first.input.reasoningEffort, 'low');
  assert.equal(first.input.serviceTier, 'default');
  assert.equal(await send.innerText(), '已发送');
  assert.equal(await send.isDisabled(), true);
  assert.equal(await view.evaluate(element => document.activeElement === element), true);
  await readStage('accepted', /已收令/);
  event(first, { stage: 'turn-started', model: alternateModel, requestedReasoningEffort: 'low' });
  await readStage('connected', /连接 Codex/);
  event(first, { stage: 'drafting' });
  await readStage('output', /开始输出/);
  const playerBefore = (await observe()).player;
  await page.keyboard.down('KeyW');
  try {
    await page.waitForFunction(before => {
      const position = window.elsewhereObservation?.player;
      return position && Math.hypot(position.x - before.x, position.z - before.z) > 0.15;
    }, playerBefore);
  } finally {
    await page.keyboard.up('KeyW');
  }
  assert.equal((await observe()).revision, 0);
  streamLine(first.response, { kind: 'final', status: 504, body: {
    ok: false, requestId: first.input.requestId, code: 'MODEL_PLAN_TIMEOUT', message: '真实模型规划超时。',
  } });
  first.response.end();
  await retry.waitFor();
  await readStage('timeout', /草稿已保留/);
  assert.equal(await field.inputValue(), prompt);
  assert.equal(fixtureTurns.length, 1);
  assert.equal(await page.locator('#receipt-banner').isVisible(), false);

  await retry.click();
  const second = await waitTurns(2);
  assert.equal(second.input.input, prompt);
  assert.notEqual(second.input.requestId, first.input.requestId);
  await page.locator('#model-cancel').click();
  await readStage('cancelled', /已取消规划/);
  assert.equal(await retry.isVisible(), false);
  assert.equal(await field.inputValue(), prompt);
  assert.equal((await observe()).revision, 0);
  assert.equal(fixtureTurns.length, 2);

  await settings.click();
  await model.selectOption(defaultModel);
  await effort.selectOption('medium');
  await speed.check();
  await settings.click();
  await send.click();
  const third = await waitTurns(3);
  assert.equal(third.input.model, defaultModel);
  assert.equal(third.input.reasoningEffort, 'medium');
  assert.equal(third.input.serviceTier, 'priority');
  const rawOutput = JSON.stringify({
    action: 'structure', color: null, message: null,
    structure: slowFrames ? compactFixture() : { template: 'aircraft-v1' },
    ...(third.input.accepts === 'structure-edit-v1' && { edit: null }),
    ...(third.input.query === 'allow' && { query: null }),
    ...(third.input.water && { water: null }),
  });
  const result = parseModelOutput(rawOutput, readModelWireFormat(third.input.accepts, third.input.editContext),
    undefined, third.input.query, third.input.water);
  assert.equal(result?.kind, 'structure');
  streamLine(third.response, { kind: 'coarse-plan', requestId: third.input.requestId, plan: result.plan });
  await readStage('preview', /施工范围已显示/);
  await status.evaluate(element => {
    window.constructionStatusStages = [];
    const observer = new MutationObserver(() => window.constructionStatusStages.push(element.dataset.stage));
    observer.observe(element, { attributes: true, attributeFilter: ['data-stage'] });
  });
  if (slowFrames) await page.evaluate(() => { window.delayConstructionFrames = true; });
  streamLine(third.response, { kind: 'final', status: 200, body: {
    ok: true, requestId: third.input.requestId, route: {
      kind: 'codex', provider: 'openai', model: defaultModel, requestedReasoningEffort: 'medium', serviceTier: 'priority',
      threadId: 'fixture-thread', turnId: 'fixture-turn-3',
    }, result, rawOutput,
  } });
  third.response.end();
  await readStage('complete', /场景已更新/);
  assert.equal(await field.inputValue(), '');
  assert.equal((await observe()).revision, 1);
  const sample = await page.evaluate(() => window.elsewhereP0Telemetry().creationSamples.at(-1));
  const frameProof = await page.evaluate(() => ({
    delayedFrames: window.delayedConstructionFrameCount ?? 0, transitions: window.constructionStatusStages,
  }));
  if (slowFrames) await page.evaluate(() => { window.delayConstructionFrames = false; });
  assert.equal(sample.status, 'committed');
  assert.ok(Number.isFinite(sample.t2CoarseMs) && Number.isFinite(sample.t2FirstVisiblePartsMs) && Number.isFinite(sample.t2ReadyMs));
  assert.ok(sample.t2CoarseMs < sample.t2FirstVisiblePartsMs && sample.t2FirstVisiblePartsMs < sample.t2ReadyMs);
  assert.ok(Number.isSafeInteger(sample.t2FirstVisiblePartsFrameId));
  if (slowFrames) {
    assert.ok(frameProof.delayedFrames > 0);
    assert.equal(sample.t2FirstVisiblePartsKind, 'completed-preview');
    assert.equal(sample.t2FirstBuildMs, null);
    assert.ok(!frameProof.transitions.includes('building'));
  } else {
    assert.equal(sample.t2FirstVisiblePartsKind, 'growth');
    assert.equal(sample.t2FirstBuildMs, sample.t2FirstVisiblePartsMs);
    assert.ok(frameProof.transitions.includes('building'));
  }
  assert.equal(fixtureTurns.length, 3);

  // Populate a long visible history solely to exercise layout at each viewport.
  await page.getByRole('log').evaluate(log => {
    for (let index = 0; index < 40; index++) {
      const row = document.createElement('p');
      row.textContent = '很长的对话记录'.repeat(18) + 'LongIdentifier'.repeat(15);
      log.append(row);
    }
  });
  for (const width of [320, 390, 768, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await settings.click();
    const layout = await page.evaluate(() => {
      const box = selector => document.querySelector(selector).getBoundingClientRect().toJSON();
      const log = document.querySelector('#messages');
      return {
        width: innerWidth, scrollWidth: document.documentElement.scrollWidth,
        historyScrolls: log.scrollHeight > log.clientHeight, field: box('#command'), send: box('#send'),
        menu: box('.model-quick-options'), add: box('.reference-image-add'),
      };
    });
    assert.ok(layout.scrollWidth <= width, JSON.stringify(layout));
    assert.ok(layout.add.width > 24 && layout.field.width > 68);
    assert.equal(layout.field.top, layout.send.top);
    assert.ok(layout.menu.left >= 0 && layout.menu.right <= width);
    assert.equal(layout.historyScrolls, true);
    await settings.click();
  }

  assert.deepEqual(errors, []);
  await writeFile(resolve(evidencePath), JSON.stringify({
    test: 'composer using real Chromium/WebGPU and an isolated model transport fixture',
    chrome: browser.version(), sdkDigest: identity.sdkDigest, stage, fixtureTurns: fixtureTurns.length,
    statuses, viewports: [320, 390, 768, 1280], mode: mode ?? 'normal-growth', sample, frameProof, errors,
  }, null, 2) + '\n');
  console.log('Composer browser regression passed');
} finally {
  await browser?.close();
  for (const turn of fixtureTurns) turn.response.destroy();
  server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
}
