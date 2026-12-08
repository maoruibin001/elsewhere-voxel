import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { chromium, type Page } from 'file:///Users/maoruibin/.codex/worktrees/elsewhere-core-integration-qa/elsewhere-voxel/node_modules/playwright/index.mjs';
import {
  legacyBrokenTwoStoreyInnFixture,
  validTwoStoreyInnFixture,
} from 'file:///Users/maoruibin/.codex/worktrees/elsewhere-core-integration-qa/elsewhere-voxel/src/world/internal/stair-traversal-fixtures.ts';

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
  return page.evaluate(frameLabel => {
    const canvas = document.querySelector('canvas');
    if (!canvas) {
      return { label: frameLabel, width: 0, height: 0, nearBlackPixels: 0, totalPixels: 0, nearBlackRatioPct: 0 };
    }
    const offscreen = document.createElement('canvas');
    offscreen.width = canvas.width || 905;
    offscreen.height = canvas.height || 504;
    const ctx = offscreen.getContext('2d');
    if (!ctx) {
      return { label: frameLabel, width: offscreen.width, height: offscreen.height, nearBlackPixels: 0, totalPixels: 0, nearBlackRatioPct: 0 };
    }
    ctx.drawImage(canvas, 0, 0, offscreen.width, offscreen.height);
    const { data } = ctx.getImageData(0, 0, offscreen.width, offscreen.height);
    const totalPixels = offscreen.width * offscreen.height;
    let nearBlackPixels = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i]! <= 6 && data[i + 1]! <= 6 && data[i + 2]! <= 6) nearBlackPixels++;
    }
    const nearBlackRatioPct = totalPixels > 0 ? Math.round((nearBlackPixels / totalPixels) * 100000) / 1000 : 0;
    return { label: frameLabel, width: offscreen.width, height: offscreen.height, nearBlackPixels, totalPixels, nearBlackRatioPct };
  }, label);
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

const [stageArg, outputArg, variant = 'valid'] = process.argv.slice(2);
assert.ok(stageArg && outputArg && (variant === 'valid' || variant === 'repaired-old'),
  'Use: node browser-acceptance.inn-stairs.ts STAGE OUTPUT [valid | repaired-old]');
const stage = resolve(stageArg), out = resolve(outputArg);
const headed = process.env.EW_ACCEPTANCE_HEADED === '1';
const identity = JSON.parse(await readFile(join(stage, 'candidate-manifest.json'), 'utf8'));
await mkdir(out, { recursive: true });

const fixtureStructure = variant === 'repaired-old'
  ? legacyBrokenTwoStoreyInnFixture()
  : validTwoStoreyInnFixture();

const server = spawn(process.execPath, ['serve.mjs'], {
  cwd: stage, env: { ...process.env, EW_PROBE_PORT: '0' }, stdio: ['ignore', 'pipe', 'inherit'],
});
const lines = createInterface({ input: server.stdout! });
let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
let diagnosticPage: Page | undefined;
try {
  const [port] = await once(lines, 'line', { signal: AbortSignal.timeout(10_000) });
  const origin = 'http://127.0.0.1:' + Number(port);
  browser = await chromium.launch({ channel: 'chrome', headless: !headed });
  const chrome = browser.version();
  const page = await browser.newPage({ viewport: { width: 1320, height: 900 } });
  diagnosticPage = page;
  const pageErrors: string[] = [];
  const requests: { requestId: string; input: string }[] = [];
  page.on('pageerror', error => pageErrors.push(error.message));

  // Synthetic provider via existing /api/model-plan route (0 live model calls)
  await page.route(origin + '/api/model-plan', async route => {
    const request = route.request().postDataJSON();
    requests.push({ requestId: request.requestId, input: request.input });
    const routeIdentity = {
      kind: 'codex', provider: 'openai', model: 'local-inn-stairs-fixture',
      threadId: 'fixture-thread', turnId: 'fixture-turn-' + requests.length,
    };
    const result = { kind: 'structure', ...fixtureStructure };
    const rawOutput = JSON.stringify({
      action: 'structure', color: null, message: null, structure: fixtureStructure,
      ...(request.accepts === 'structure-edit-v1' && { edit: null }),
      ...(request.query === 'allow' && { query: null }),
      ...(request.water && { water: null }),
    });
    await route.fulfill({ json: { ok: true, requestId: request.requestId, route: routeIdentity, result, rawOutput } });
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

  await captureStageIfPresent('施工范围已显示', '00a-coarse-preview.png');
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

  // Normal player-readable 5-segment WASD traversal (no jump, no crouch, no teleport)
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

  const s2 = await holdKeyUntil(page, '2-step-onto-tread-1', 'KeyD', obs => obs.player.y >= 0.96 && obs.player.x >= 1.28, 65);
  segments.push(s2.record);
  assert.ok(s2.record.endFeetY >= 0.45 && s2.record.endFeetY <= 0.56,
    `expected player grounded on stair-tread-1 (~0.50m), got ${JSON.stringify(s2.record)}`);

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

  await writeFile(join(out, 'readback.json'), JSON.stringify({
    scope: `ordinary browser UI (${variant}); synthetic /api/model-plan fixture; 0 live model calls; visible staged construction (no Escape skip); normal WASD without jump`,
    candidate: identity.gameSha,
    chrome,
    variant,
    seenAssistantStages,
    startFeetY,
    enteredFeetY,
    upperFeetY,
    climbDelta,
    darknessMetrics,
    segments,
    built,
    reopened,
    pageErrors,
  }, null, 2) + '\n');
} catch (error) {
  if (diagnosticPage) {
    await writeFile(join(out, 'failed-state.json'), JSON.stringify({
      observation: await observe(diagnosticPage),
      messages: await diagnosticPage.locator('#messages').innerText(),
      modelStatus: await diagnosticPage.locator('#model-status').textContent(),
      construction: await diagnosticPage.locator('#construction-controls').textContent(),
    }, null, 2));
    await diagnosticPage.screenshot({path: join(out, 'failed.png')});
  }
  throw error;
} finally {
  await browser?.close();
  lines.close();
  server.kill('SIGTERM');
}
