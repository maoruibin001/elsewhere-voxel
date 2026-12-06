import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { chromium, type Page } from 'playwright';
import {
  legacyBrokenTwoStoreyInnFixture,
  validTwoStoreyInnFixture,
} from './src/world/internal/stair-traversal-fixtures.ts';

interface Observation {
  readonly revision: number;
  readonly structures: readonly string[];
  readonly houses: readonly { readonly id: string; readonly floors: number }[];
  readonly structureSurfaces: number;
  readonly player: { readonly x: number; readonly y: number; readonly z: number };
  readonly inputTick: number;
  readonly receipt?: { readonly type: string; readonly requestId: string; readonly structureId?: string };
}

interface SegmentRecord {
  readonly segment: string;
  readonly key: 'KeyW' | 'KeyA' | 'KeyS' | 'KeyD';
  readonly ticksHeld: number;
  readonly startPlayer: Observation['player'];
  readonly endPlayer: Observation['player'];
  readonly endFeetY: number;
}

interface CanvasDarknessMetrics {
  readonly label: string;
  readonly width: number;
  readonly height: number;
  readonly nearBlackPixels: number;
  readonly totalPixels: number;
  readonly nearBlackRatioPct: number;
}

const CAPSULE_FOOT_OFFSET = 0.49;

function observe(page: Page) {
  return page.evaluate(() => (window as unknown as { elsewhereObservation: Observation }).elsewhereObservation);
}

async function waitRevision(page: Page, revision: number) {
  await page.waitForFunction(expected => (window as unknown as { elsewhereObservation?: Observation })
    .elsewhereObservation?.revision === expected, revision, { timeout: 30_000 });
  return observe(page);
}

async function measureCanvasNearBlack(page: Page, label: string): Promise<CanvasDarknessMetrics> {
  const pngBuffer = await page.locator('canvas').first().screenshot({ type: 'png' });
  const dataUrl = `data:image/png;base64,${pngBuffer.toString('base64')}`;
  return page.evaluate(async ({ frameLabel, src }) => {
    const img = new Image();
    await new Promise<void>((resolveImg, rejectImg) => {
      img.onload = () => resolveImg();
      img.onerror = () => rejectImg(new Error('Failed to decode canvas PNG'));
      img.src = src;
    });
    const offscreen = document.createElement('canvas');
    offscreen.width = img.naturalWidth;
    offscreen.height = img.naturalHeight;
    const ctx = offscreen.getContext('2d');
    if (!ctx) {
      return { label: frameLabel, width: offscreen.width, height: offscreen.height, nearBlackPixels: 0, totalPixels: 0, nearBlackRatioPct: 0 };
    }
    ctx.drawImage(img, 0, 0);
    const { data } = ctx.getImageData(0, 0, offscreen.width, offscreen.height);
    const totalPixels = offscreen.width * offscreen.height;
    let nearBlackPixels = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i]! <= 6 && data[i + 1]! <= 6 && data[i + 2]! <= 6) nearBlackPixels++;
    }
    const nearBlackRatioPct = totalPixels > 0 ? Math.round((nearBlackPixels / totalPixels) * 100000) / 1000 : 0;
    return { label: frameLabel, width: offscreen.width, height: offscreen.height, nearBlackPixels, totalPixels, nearBlackRatioPct };
  }, { frameLabel: label, src: dataUrl });
}

async function holdKey(
  page: Page,
  segment: string,
  key: 'KeyW' | 'KeyA' | 'KeyS' | 'KeyD',
  ticks: number,
): Promise<{ obs: Observation; record: SegmentRecord }> {
  await page.locator('#world').focus();
  const before = await observe(page);
  const startTick = before.inputTick;
  await page.keyboard.down(key);
  try {
    await page.waitForFunction(target => (window as unknown as { elsewhereObservation: Observation })
      .elsewhereObservation.inputTick >= target, startTick + ticks, { timeout: 15_000 });
  } finally {
    await page.keyboard.up(key);
  }
  const after = await observe(page);
  return {
    obs: after,
    record: {
      segment,
      key,
      ticksHeld: after.inputTick - startTick,
      startPlayer: before.player,
      endPlayer: after.player,
      endFeetY: after.player.y - CAPSULE_FOOT_OFFSET,
    },
  };
}

async function holdKeyUntil(
  page: Page,
  segment: string,
  key: 'KeyW' | 'KeyA' | 'KeyS' | 'KeyD',
  predicate: (obs: Observation) => boolean,
  maxTicks: number,
): Promise<{ obs: Observation; record: SegmentRecord }> {
  await page.locator('#world').focus();
  const before = await observe(page);
  const startTick = before.inputTick;
  await page.keyboard.down(key);
  try {
    await page.waitForFunction(
      ({ fnSrc, tickLimit }) => {
        const obs = (window as unknown as { elsewhereObservation?: Observation }).elsewhereObservation;
        if (!obs) return false;
        if (obs.inputTick >= tickLimit) return true;
        return new Function('obs', `return (${fnSrc})(obs);`)(obs) === true;
      },
      { fnSrc: predicate.toString(), tickLimit: startTick + maxTicks },
      { timeout: 15_000 },
    );
  } finally {
    await page.keyboard.up(key);
  }
  const after = await observe(page);
  return {
    obs: after,
    record: {
      segment,
      key,
      ticksHeld: after.inputTick - startTick,
      startPlayer: before.player,
      endPlayer: after.player,
      endFeetY: after.player.y - CAPSULE_FOOT_OFFSET,
    },
  };
}

const [stageArg, outputArg, variant = 'valid', laneArg = 'outer'] = process.argv.slice(2);
assert.ok(
  stageArg && outputArg && (variant === 'valid' || variant === 'repaired-old') && (laneArg === 'outer' || laneArg === 'inner'),
  'Use: node browser-acceptance.inn-stairs.ts STAGE OUTPUT [valid | repaired-old] [outer | inner]',
);
const stage = resolve(stageArg), out = resolve(outputArg);
const headed = process.env.EW_ACCEPTANCE_HEADED === '1';
const identity = JSON.parse(await readFile(join(stage, 'candidate-manifest.json'), 'utf8'));
await mkdir(out, { recursive: true });

const fixtureStructure = variant === 'repaired-old'
  ? legacyBrokenTwoStoreyInnFixture()
  : validTwoStoreyInnFixture();

const coarsePlanForStream = variant === 'repaired-old'
  ? fixtureStructure.plan
  : {
      planId: 'early-rough-inn',
      bounds: fixtureStructure.plan.bounds,
      modules: [
        { moduleId: 'rough-inn-shell', bounds: fixtureStructure.plan.bounds, dependsOn: [] },
      ],
    };

const server = spawn(process.execPath, ['serve.mjs'], {
  cwd: stage, env: { ...process.env, EW_PROBE_PORT: '0' }, stdio: ['ignore', 'pipe', 'inherit'],
});
const lines = createInterface({ input: server.stdout! });
let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
let proxyServer: ReturnType<typeof createServer> | undefined;
let diagnosticPage: Page | undefined;
let releaseFinalPlan: (() => void) | undefined;
let coarsePlanSent: (() => void) | undefined;
const coarsePlanReady = new Promise<void>(resolveReady => { coarsePlanSent = resolveReady; });
try {
  const [port] = await once(lines, 'line', { signal: AbortSignal.timeout(10_000) });
  const stagePort = Number(port);
  assert.ok(Number.isInteger(stagePort) && stagePort > 0);
  const requests: { requestId: string; input: string }[] = [];

  // Local loopback proxy preserving exact same-origin staged assets while streaming controlled NDJSON plans (0 live model calls)
  proxyServer = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (url.pathname === '/api/model-plan/status' && url.searchParams.has('models')) {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({
        ok: true,
        defaultModel: 'local-inn-stairs-fixture',
        defaultReasoningEffort: 'medium',
        defaultServiceTier: 'priority',
        models: [{
          model: 'local-inn-stairs-fixture',
          label: 'Local Inn Fixture',
          supportsImages: true,
          supportsFast: true,
          supportedReasoningEfforts: ['low', 'medium', 'high'],
          defaultReasoningEffort: 'medium',
        }],
      }));
      return;
    }
    if (url.pathname === '/api/model-plan/status') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ configured: true, provider: 'openai', model: 'local-inn-stairs-fixture' }));
      return;
    }
    if (url.pathname === '/api/model-plan' && req.method === 'POST') {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk as Buffer);
      const request = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
        requestId: string;
        input: string;
        accepts?: string;
        query?: string;
        water?: unknown;
      };
      requests.push({ requestId: request.requestId, input: request.input });
      const routeIdentity = {
        kind: 'codex', provider: 'openai', model: 'local-inn-stairs-fixture',
        threadId: 'fixture-thread', turnId: 'fixture-turn-' + requests.length,
      };
      res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store' });
      const writeEvent = (evt: object) => res.write(JSON.stringify(evt) + '\n');
      writeEvent({
        seq: 1, requestId: request.requestId, taskId: 'inn-task-1', kind: 'plan-stage',
        event: { stage: 'drafting' },
      });
      writeEvent({
        seq: 2, requestId: request.requestId, taskId: 'inn-task-1', kind: 'coarse-plan',
        plan: coarsePlanForStream,
      });
      coarsePlanSent?.();
      await new Promise<void>(resolveWait => { releaseFinalPlan = resolveWait; });

      const result = { kind: 'structure', ...fixtureStructure };
      const rawOutput = JSON.stringify({
        action: 'structure', color: null, message: null, structure: fixtureStructure,
        ...(request.accepts === 'structure-edit-v1' && { edit: null }),
        ...(request.query === 'allow' && { query: null }),
        ...(request.water ? { water: null } : {}),
      });
      writeEvent({
        seq: 3, requestId: request.requestId, taskId: 'inn-task-1', kind: 'final', status: 200,
        body: { ok: true, requestId: request.requestId, route: routeIdentity, result, rawOutput },
      });
      res.end();
      return;
    }

    const upstream = await fetch(`http://127.0.0.1:${stagePort}${req.url ?? '/'}`, {
      method: req.method,
      headers: Object.fromEntries(Object.entries(req.headers).filter(([k]) => k.toLowerCase() !== 'host').map(([k, v]) => [k, Array.isArray(v) ? v.join(',') : (v ?? '')])),
    });
    const headers: Record<string, string> = {};
    upstream.headers.forEach((value, key) => { headers[key] = value; });
    res.writeHead(upstream.status, headers);
    res.end(Buffer.from(await upstream.arrayBuffer()));
  });
  await new Promise<void>(resolveListen => proxyServer!.listen(0, '127.0.0.1', resolveListen));
  const proxyAddr = proxyServer.address();
  assert.ok(proxyAddr && typeof proxyAddr === 'object');
  const origin = `http://127.0.0.1:${proxyAddr.port}`;

  browser = await chromium.launch({ channel: 'chrome', headless: !headed });
  const chrome = browser.version();
  const page = await browser.newPage({ viewport: { width: 1320, height: 900 } });
  diagnosticPage = page;
  const pageErrors: string[] = [];
  const consoleErrors: string[] = [];
  page.on('pageerror', error => pageErrors.push(error.message));
  page.on('console', msg => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });

  await page.goto(origin, { waitUntil: 'domcontentloaded' });
  const start = await waitRevision(page, 0);
  const startFeetY = start.player.y - CAPSULE_FOOT_OFFSET;
  const darknessMetrics: CanvasDarknessMetrics[] = [];
  darknessMetrics.push(await measureCanvasNearBlack(page, '00-outdoor-before'));
  await page.screenshot({ path: join(out, '00-outdoor-before.png') });

  // Ordinary browser UI submission: observe coarse preview & mid-build frames naturally (NO Escape skip)
  const lane = page.getByLabel('指令处理');
  if (await lane.inputValue() !== 'codex') await lane.selectOption('codex');
  await page.getByRole('textbox', { name: '世界指令' }).fill('在前方建一座带楼梯和窗户的两层木石驿站');
  await page.getByRole('button', { name: '发送', exact: true }).click();

  const seenAssistantStages: string[] = [];
  const captureStageIfPresent = async (pattern: string, filename: string) => {
    try {
      await page.waitForFunction(
        expected => {
          const status = document.getElementById('model-status')?.textContent ?? '';
          const construction = document.getElementById('construction-status')?.textContent ?? '';
          const bubbles = Array.from(document.querySelectorAll('#messages p[data-kind="mimi"]'))
            .map(el => el.textContent ?? '').join('\n');
          return status.includes(expected) || construction.includes(expected) || bubbles.includes(expected);
        },
        pattern,
        { timeout: 6_000 },
      );
      seenAssistantStages.push(pattern);
      await page.screenshot({ path: join(out, filename) });
    } catch {
      // Stage may transition faster than poll interval on fast hardware
    }
  };

  await coarsePlanReady;
  await captureStageIfPresent('施工范围已显示', '00a-coarse-preview.png');
  releaseFinalPlan?.();
  await captureStageIfPresent('正在逐段施工', '00b-building-midframe.png');

  // Wait for real staged construction to finish naturally without pressing Escape
  const built = await waitRevision(page, 1);
  assert.deepEqual(built.structures, ['structure-1']);
  assert.ok(built.structureSurfaces > 0);
  await page.locator('#messages p[data-kind="mimi"]').filter({ hasText: '已经建好' }).last().waitFor({ state: 'visible', timeout: 10_000 });
  const finalAssistantText = (await page.locator('#messages p[data-kind="mimi"]').last().textContent())?.trim() ?? '';
  if (finalAssistantText && !seenAssistantStages.includes(finalAssistantText)) {
    seenAssistantStages.push(finalAssistantText);
  }
  await page.screenshot({ path: join(out, '01-built.png') });

  // Normal player-readable 5-segment WASD traversal by observed positions (no jump, no crouch, no teleport)
  const segments: SegmentRecord[] = [];

  const s1 = await holdKeyUntil(page, '1-enter-1f-foyer', 'KeyW', obs => obs.player.z <= 0.91, 140);
  segments.push(s1.record);
  const entered1F = s1.obs;
  const enteredFeetY = entered1F.player.y - CAPSULE_FOOT_OFFSET;
  assert.ok(enteredFeetY - startFeetY >= 0.18, `expected player inside 1F, got ${JSON.stringify(entered1F.player)}`);
  assert.ok(entered1F.player.z >= 0.72 && entered1F.player.z <= 0.96,
    `expected player stopped in 1F foyer aligned with stair-tread-1 z=[0.50,1.00], got ${JSON.stringify(entered1F.player)}`);
  darknessMetrics.push(await measureCanvasNearBlack(page, '02-entered-1f'));
  await page.screenshot({ path: join(out, '02-entered-1f.png') });

  const anchorX = Math.round(start.player.x / 0.25) * 0.25;
  const s2 = laneArg === 'inner'
    ? await holdKeyUntil(page, '2-step-onto-tread-1-inner', 'KeyD', obs => obs.player.y >= 0.96 && obs.player.x >= 1.33, 65)
    : await holdKeyUntil(page, '2-step-onto-tread-1-outer', 'KeyD', obs => obs.player.y >= 0.96 && obs.player.x >= 1.58, 85);
  segments.push(s2.record);
  const tread1RelativeX = s2.record.endPlayer.x - anchorX;
  assert.ok(s2.record.endFeetY >= 0.45 && s2.record.endFeetY <= 0.56,
    `expected player grounded on stair-tread-1 (~0.50m), got ${JSON.stringify(s2.record)}`);
  if (laneArg === 'inner') {
    assert.ok(tread1RelativeX >= 1.05 && tread1RelativeX <= 1.22,
      `expected inner lane relative x near ~1.109m, got relX=${tread1RelativeX.toFixed(3)}m (${JSON.stringify(s2.record.endPlayer)})`);
  } else {
    assert.ok(tread1RelativeX >= 1.30 && tread1RelativeX <= 1.60,
      `expected outer lane relative x in [1.30, 1.60]m, got relX=${tread1RelativeX.toFixed(3)}m (${JSON.stringify(s2.record.endPlayer)})`);
  }

  const s3 = await holdKeyUntil(page, '3-climb-flight-1', 'KeyW', obs => obs.player.y >= 1.70 && obs.player.z <= -0.81, 96);
  segments.push(s3.record);
  assert.ok(s3.record.endFeetY >= 1.20 && s3.record.endFeetY <= 1.32,
    `expected player on corner landing (~1.25m), got ${JSON.stringify(s3.record)}`);

  const s4 = await holdKeyUntil(page, '4-climb-flight-2', 'KeyA', obs => obs.player.y >= 2.94 && obs.player.x <= -1.25, 125);
  segments.push(s4.record);
  assert.ok(s4.record.endFeetY >= 2.45 && s4.record.endFeetY <= 2.58,
    `expected player on top landing (~2.50m), got ${JSON.stringify(s4.record)}`);

  const s5 = await holdKeyUntil(page, '5-step-onto-2f-deck', 'KeyS', obs => obs.player.y >= 3.19 && obs.player.z >= 0.05, 70);
  segments.push(s5.record);
  const onUpperDeck = s5.obs;
  const upperFeetY = onUpperDeck.player.y - CAPSULE_FOOT_OFFSET;
  const climbDelta = upperFeetY - startFeetY;
  assert.ok(upperFeetY >= 2.70 && upperFeetY <= 2.82,
    `expected player feet grounded at 2F deck (~2.75m), got upperFeetY=${upperFeetY.toFixed(3)}m`);
  assert.ok(climbDelta >= 2.65 && climbDelta <= 2.90,
    `expected climbDelta ~+2.65m..+2.90m relative to start, got delta=${climbDelta.toFixed(3)}m`);
  darknessMetrics.push(await measureCanvasNearBlack(page, '03-upper-deck'));
  await page.screenshot({ path: join(out, '03-upper-deck.png') });

  await page.waitForTimeout(450);
  darknessMetrics.push(await measureCanvasNearBlack(page, '04-upper-deck-settled'));
  await page.screenshot({ path: join(out, '04-upper-deck-settled.png') });

  const canvasBox = await page.locator('canvas').first().boundingBox();
  assert.ok(canvasBox, 'Expected ordinary player canvas');
  await page.mouse.move(canvasBox.x + canvasBox.width / 2, canvasBox.y + canvasBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(canvasBox.x + canvasBox.width / 2 + 110, canvasBox.y + canvasBox.height / 2 + 24, { steps: 12 });
  await page.mouse.up();
  await page.waitForTimeout(450);
  darknessMetrics.push(await measureCanvasNearBlack(page, '05-upper-deck-after-ordinary-drag'));
  await page.screenshot({ path: join(out, '05-upper-deck-after-ordinary-drag.png') });

  // Confirm save refresh retains structure
  await page.reload({ waitUntil: 'domcontentloaded' });
  const reopened = await waitRevision(page, 1);
  assert.deepEqual(reopened.structures, ['structure-1']);
  assert.ok(reopened.structureSurfaces > 0);
  assert.deepEqual(pageErrors, []);
  const unknownPreviewErrors = [...pageErrors, ...consoleErrors].filter(msg => msg.includes('Unknown construction preview module'));
  assert.deepEqual(unknownPreviewErrors, [], `Expected 0 Unknown construction preview module errors, got ${JSON.stringify(unknownPreviewErrors)}`);
  for (const metric of darknessMetrics) {
    assert.ok(metric.nearBlackRatioPct < 20,
      `Expected no occluded near-black frame for ${metric.label}, got ${metric.nearBlackRatioPct}%`);
  }

  await writeFile(join(out, 'darkness-metrics.json'), JSON.stringify({
    variant,
    lane: laneArg,
    thresholdRgbMax: 6,
    maxAllowedNearBlackRatioPct: 20,
    frames: darknessMetrics,
  }, null, 2) + '\n');

  await writeFile(join(out, 'readback.json'), JSON.stringify({
    scope: `ordinary browser UI (${variant}, lane=${laneArg}); streamed NDJSON /api/model-plan fixture via WO-1 atomic rebind; 0 live model calls; visible staged construction (no Escape skip); normal WASD without jump`,
    candidate: identity.gameSha,
    chrome,
    variant,
    lane: laneArg,
    realModelCalls: 0,
    unknownPreviewModuleErrorCount: unknownPreviewErrors.length,
    seenAssistantStages,
    startFeetY,
    enteredFeetY,
    anchorX,
    tread1WorldX: s2.record.endPlayer.x,
    tread1RelativeX,
    cornerLandingFeetY: s3.record.endFeetY,
    upperFeetY,
    climbDelta,
    darknessMetrics,
    segments,
    built,
    reopened,
    pageErrors,
    consoleErrors,
  }, null, 2) + '\n');
} catch (error) {
  if (diagnosticPage) {
    await writeFile(join(out, 'failed-state.json'), JSON.stringify({
      observation: await observe(diagnosticPage),
      messages: await diagnosticPage.locator('#messages').innerText(),
      modelStatus: await diagnosticPage.locator('#model-status').textContent(),
      construction: await diagnosticPage.locator('#construction-controls').textContent(),
    }, null, 2));
    await diagnosticPage.screenshot({ path: join(out, 'failed.png') });
  }
  throw error;
} finally {
  releaseFinalPlan?.();
  await browser?.close();
  proxyServer?.close();
  lines.close();
  server.kill('SIGTERM');
}
