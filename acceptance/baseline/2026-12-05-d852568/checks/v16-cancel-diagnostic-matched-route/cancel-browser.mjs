import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const [source, stage, evidence] = process.argv.slice(2);
const { chromium } = await import(pathToFileURL(join(source, 'node_modules/playwright/index.mjs')));
const { parseModelOutput, readModelWireFormat } = await import(pathToFileURL(join(source, 'src/command/planner/protocol.ts')));
const { createStageServer } = await import(pathToFileURL(join(stage, 'serve.mjs')));
const manifestBytes = await readFile(join(stage, 'candidate-manifest.json'));
const manifest = JSON.parse(manifestBytes);
const actualCommit = execFileSync('git', ['-C', source, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
assert.equal(actualCommit, 'd85256827169d3d94e91296aeed10276f79b841f');
assert.equal(manifest.gameSha, actualCommit);
assert.equal(manifest.trackedClean, true);
assert.equal(manifest.sdkDigest, '070659ea57569a07f0de394e738df0b7adb740025f6c152964b20c91c0b0d27b');
assert.equal(process.env.EW_MIMI_CODEX_HOME, undefined);
assert.equal(process.env.EW_MIMI_MODEL, undefined);
const model = 'gpt-6.2-sol';
const sha = buf => createHash('sha256').update(buf).digest('hex');
const target = '生成一个小木箱';
const box = (child, dependsOn, y0, y1) => ({
  moduleId: child, dependsOn, bounds: { min: [-3, y0, -3], max: [3, y1, 3] },
});
const definition = {
  plan: {
    planId: 'wooden-crate', title: '小木箱',
    bounds: { min: [-3, 0, -3], max: [3, 6, 3] },
    modules: [box('base', [], 0, 2), box('walls', ['base'], 2, 5), box('lid', ['walls'], 5, 6)],
  },
  modules: [
    { moduleId: 'base', revision: 1, description: { kind: 'grid-box-v1', materialId: 'wood' } },
    { moduleId: 'walls', revision: 1, description: { kind: 'grid-box-v1', materialId: 'wood', cutout: { min: [-2, 2, -2], max: [2, 5, 2] } } },
    { moduleId: 'lid', revision: 1, description: { kind: 'grid-box-v1', materialId: 'bronze' } },
  ],
};
const server = await createStageServer(stage);
const staticHandler = server.listeners('request')[0];
server.removeListener('request', staticHandler);
const turns = [];
server.on('request', async (req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  if (url.pathname === '/api/model-plan/status') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(url.searchParams.has('models') ? {
      ok: true, defaultModel: model, defaultReasoningEffort: 'medium', defaultServiceTier: 'priority',
      models: [{ model, label: model, supportsImages: true, supportsFast: true,
        defaultReasoningEffort: 'medium', supportedReasoningEfforts: ['medium'] }],
    } : { configured: true, provider: 'openai', model }));
    return;
  }
  if (url.pathname !== '/api/model-plan') return staticHandler(req, res);
  const buffers = [];
  for await (const chunk of req) buffers.push(chunk);
  turns.push({ input: JSON.parse(Buffer.concat(buffers)), accept: req.headers.accept, res });
  res.writeHead(200, { 'content-Type': 'application/x-ndjson' });
  res.flushHeaders();
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const origin = 'http://127.0.0.1:' + server.address().port;
const sourceHash = sha(await readFile(join(source, 'game.mjs')));
const servedHash = sha(Buffer.from(await (await fetch(origin + '/game.mjs')).arrayBuffer()));
assert.equal(servedHash, manifest.jsDigests['/game.mjs']);
assert.equal(sourceHash, servedHash);
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const errors = [], timeline = [], snapshots = {};
const resultData = {
  candidate: actualCommit, source, stage, chrome: browser.version(), node: process.version,
  sdkDigest: manifest.sdkDigest, manifestSha256: sha(manifestBytes), sourceHash, servedHash,
  errors, timeline, snapshots, realModelCalls: 0,
  scope: 'Normal UI headless Chrome WebGPU, isolated local NDJSON planning fixture, diagnostic only',
  scheduler: 'one valid coarse plan, normal cancel click, then duplicate plan and late modules/final',
  clock: 'timeline and snapshots use Node performance.now; t2 comes from browser submit timing',
  fixtureRequestFailures: [], browserTransitions: [],
  derivedHarnessSha256: sha(await readFile(new URL(import.meta.url))),
  comparedAttempt: 'v16-cancel-diagnostic; its fixture lacked the requested priority and medium values',
  usage: 'all plan responses are intercepted; subscription configuration absent and zero provider calls',
};
const safeWrite = () => writeFile(join(evidence, 'readback.json'), JSON.stringify(resultData, null, 2) + '\n');
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  page.setDefaultTimeout(8000);
  page.on('pageerror', error => errors.push(error.message));
  page.on('requestfailed', request => {
    if (new URL(request.url()).pathname === '/api/model-plan') {
      resultData.fixtureRequestFailures.push(request.failure()?.errorText ?? 'unknown');
    }
  });
  await page.goto(origin);
  const canvas = page.locator('#world');
  const send = page.locator('#send');
  const command = page.locator('#command');
  await page.exposeBinding('cancelDiagnosticObservation', (_binding, observation) => {
    resultData.browserTransitions.push({ ...observation, receivedAt: performance.now() });
  });
  await page.evaluate(() => {
    const modelStatus = document.querySelector('#model-status');
    const constructionStatus = document.querySelector('#construction-status');
    const send = document.querySelector('#send');
    const cancel = document.querySelector('#construction-cancel');
    const update = () => {
      void window.cancelDiagnosticObservation({
        pageTimeMs: performance.now(), stage: modelStatus.dataset.stage,
        modelStatus: modelStatus.textContent, constructionStatus: constructionStatus.textContent,
        sendDisabled: send.disabled, cancelDisabled: cancel.disabled,
        revision: window.elsewhereObservation?.revision,
      });
    };
    const observer = new MutationObserver(update);
    for (const node of [modelStatus, constructionStatus, send, cancel]) {
      observer.observe(node, { attributes: true, childList: true, characterData: true, subtree: true });
    }
  });
  const at = () => performance.now();
  const observe = () => page.evaluate(() => {
    const world = window.elsewhereObservation;
    const sample = window.elsewhereP0Telemetry().creationSamples.at(-1);
    return { revision: world.revision, structures: world.structures, player: world.player,
      inputTick: world.inputTick, frame: world.frame ? {
        frameId: world.frame.frameId, editorAssistance: world.frame.editorAssistance,
      } : null,
      status: document.getElementById('model-status').dataset.stage,
      statusText: document.getElementById('model-status').textContent,
      constructionText: document.getElementById('construction-status').textContent,
      sendDisabled: document.getElementById('send').disabled,
      sample };
  });
  async function picture(label) {
    const png = await canvas.screenshot({ path: join(evidence, label + '.png') });
    snapshots[label] = { ...await observe(), sha256: sha(png), at: at() };
    return snapshots[label];
  }
  const stageIs = stage => page.waitForFunction(expected => document.getElementById('model-status').dataset.stage === expected, stage);
  await page.waitForFunction(() => !document.getElementById('send')?.disabled);
  assert.ok(await page.evaluate(() => Boolean(navigator.gpu)));
  resultData.webGPU = await page.evaluate(async () => {
    const adapter = await navigator.gpu.requestAdapter();
    return adapter ? { description: adapter.info.description, vendor: adapter.info.vendor, isFallbackAdapter: adapter.info.isFallbackAdapter } : null;
  });
  assert.ok(resultData.webGPU, 'Chrome must bind a WebGPU adapter');
  await picture('fresh');
  await picture('00-fresh-idle-control');
  await command.fill(target);
  await send.click();
  for (let retry = 0; !turns.length && retry < 120; retry++) await new Promise(resolve => setTimeout(resolve, 25));
  assert.equal(turns.length, 1);
  const turn = turns[0];
  assert.equal(turn.accept, 'application/x-ndjson');
  assert.equal(turn.input.input, target);
  resultData.request = turn.input;
  const reqId = turn.input.requestId;
  const pack = (kind, data) => {
    turn.res.write(JSON.stringify({ kind, requestId: reqId, ...data }) + '\n');
    timeline.push({ kind, moduleId: data.module?.moduleId, stage: data.event?.stage, at: at() });
  };
  const rawOutput = JSON.stringify({ action: 'structure', color: null, message: null, structure: definition,
    ...(turn.input.accepts === 'structure-edit-v1' && { edit: null }),
    ...(turn.input.query === 'allow' && { query: null }),
    ...(turn.input.water && { water: null }),
  });
  const result = parseModelOutput(rawOutput, readModelWireFormat(turn.input.accepts, turn.input.editContext),
    undefined, turn.input.query, turn.input.water);
  assert.equal(result?.kind, 'structure');
  assert.equal(turn.input.serviceTier, 'priority');
  assert.equal(turn.input.reasoningEffort, 'medium');
  const matchingRoute = {
    kind: 'codex', provider: 'openai', model, threadId: 'fixture-thread', turnId: 'fixture-turn',
    serviceTier: 'priority', requestedReasoningEffort: 'medium',
  };
  resultData.fixtureRoute = matchingRoute;
  pack('plan-stage', { event: { stage: 'turn-started', model,
    serviceTier: matchingRoute.serviceTier, requestedReasoningEffort: matchingRoute.requestedReasoningEffort } });
  pack('plan-stage', { event: { stage: 'drafting' } });
  pack('coarse-plan', { plan: result.plan });
  await stageIs('preview');
  const coarse = await picture('01-coarse-plan-visible');
  assert.equal(coarse.revision, 0);
  assert.ok(Number.isFinite(coarse.sample.t2CoarseMs) && coarse.sample.t2CoarseMs > 0);
  assert.equal(coarse.sample.t2FirstVisiblePartsFrameId, null);
  assert.notEqual(coarse.sha256, snapshots.fresh.sha256);
  assert.equal(turns.length, 1);
  let connectionClosed = false;
  turn.res.on('close', () => { connectionClosed = true; });
  await page.locator('#construction-cancel').click();
  timeline.push({ kind: 'construction-cancel-click-completed', at: at() });
  const lateData = [
    { kind: 'coarse-plan', requestId: reqId, plan: result.plan },
    ...result.modules.map(module => ({ kind: 'module-ready', requestId: reqId, module })),
    { kind: 'final', requestId: reqId, status: 200, body: { ok: true, requestId: reqId, result, rawOutput,
      route: matchingRoute,
    } },
  ];
  const latePacketBytes = Buffer.from(lateData.map(packet => JSON.stringify(packet)).join('\n') + '\n');
  resultData.lateWrite = {
    responseDestroyedAtAttempt: turn.res.destroyed, connectionClosedAtAttempt: connectionClosed,
    kinds: lateData.map(packet => packet.kind), attemptAt: at(), bytes: latePacketBytes.length,
    sha256: sha(latePacketBytes), writeCallback: 'pending',
  };
  turn.res.on('error', error => { resultData.lateWrite.writeError = error.code; });
  turn.res.end(latePacketBytes, error => {
    resultData.lateWrite.writeCallback = error ? String(error.code ?? error.message) : 'flushed-by-node';
    resultData.lateWrite.callbackAt = at();
  });
  await picture('02-after-click-and-late-write');
  try {
    await page.waitForFunction(() => {
      const stage = document.getElementById('model-status').dataset.stage;
      const send = document.getElementById('send');
      return ['cancelled', 'rejected', 'complete', 'timeout'].includes(stage) && !send.disabled && send.dataset.pending !== 'true';
    }, undefined, { timeout: 5000 });
  } catch (error) {
    resultData.terminalObservationTimeout = String(error.message);
  }
  const canceled = await picture('03-terminal-or-observation-deadline');
  await page.waitForTimeout(450);
  const settled = await picture('04-idle-after-terminal');
  resultData.lateWrite.connectionClosedByIdleSample = connectionClosed;
  await page.screenshot({ path: join(evidence, '05-terminal-ui.png') });
  try {
    await page.reload();
    await page.waitForFunction(() => !document.getElementById('send')?.disabled);
  } catch (error) {
    resultData.reopenObservationFailure = String(error.message);
  }
  const reopened = await picture('06-reopened-after-cancel');
  resultData.assertions = {
    cancelled: canceled.status === 'cancelled' && canceled.sample?.status === 'cancelled',
    noConstructionParts: canceled.sample?.t2FirstVisiblePartsFrameId === null,
    noWritesBeforeReload: canceled.revision === 0 && canceled.structures.length === 0 &&
      settled.revision === 0 && settled.structures.length === 0,
    noWritesAfterReload: reopened.revision === 0 && reopened.structures.length === 0,
    oneFixtureRequest: turns.length === 1,
    pageErrorFree: errors.length === 0,
    coldIdleSamePixels: snapshots.fresh.sha256 === snapshots['00-fresh-idle-control'].sha256,
    immediatePixelsDifferFromPreview: canceled.sha256 !== coarse.sha256,
    idlePixelsDifferFromPreview: settled.sha256 !== coarse.sha256,
    reopenedPixelsDifferFromPreview: reopened.sha256 !== coarse.sha256,
  };
  const required = ['cancelled', 'noConstructionParts', 'noWritesBeforeReload', 'noWritesAfterReload',
    'oneFixtureRequest', 'pageErrorFree', 'immediatePixelsDifferFromPreview', 'idlePixelsDifferFromPreview'];
  resultData.pass = required.every(key => resultData.assertions[key]);
  assert.equal(resultData.pass, true, 'One or more cancellation assertions failed after retaining all snapshots');
} catch (error) {
  resultData.failure = String(error?.stack ?? error);
  throw error;
} finally {
  await safeWrite();
  await browser.close();
  for (const turn of turns) turn.res.destroy();
  server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
}

