import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { inflateSync } from 'node:zlib';
import { chromium, type Page } from 'playwright';
import { expandStructureTemplate } from './src/command/planner/structure-templates.ts';

const args = process.argv.slice(2);
const allowDirty = args.includes('--allow-dirty');
const positional = args.filter(arg => !arg.startsWith('--'));
const [stageArg, outArg] = positional;
assert.ok(stageArg && outArg, 'Use: node browser-acceptance.wo3-visual-motion.ts STAGE OUTPUT [--allow-dirty]');
const stage = resolve(stageArg);
const out = resolve(outArg);
const candidate = JSON.parse(await readFile(join(stage, 'candidate-manifest.json'), 'utf8'));
if (!allowDirty) assert.equal(candidate.trackedClean, true, 'Stage must be trackedClean=true');
await mkdir(out, { recursive: true });

interface Observation {
  readonly revision: number;
  readonly slot?: string;
  readonly player: { readonly x: number; readonly y: number; readonly z: number };
  readonly tick: number;
  readonly renderError: string | null;
  readonly shadow?: {
    readonly castShadow: boolean;
    readonly cascadeCount: number;
    readonly mapSize: number;
    readonly shadowDistance: number;
    readonly contactShadowLength: number;
  };
  readonly humanoid?: {
    readonly partCount: number;
    readonly locomotionState: string;
    readonly grounded: boolean;
  };
  readonly physicsInteraction?: {
    readonly pushableProps: readonly {
      readonly id: string;
      readonly name: string;
      readonly pos: readonly [number, number, number];
      readonly initialPos: readonly [number, number, number];
      readonly displacementMeters: number;
      readonly hasNativeBody: boolean;
    }[];
    readonly flyingAircraft: readonly {
      readonly id: string;
      readonly name: string;
      readonly hasNativeBody: boolean;
      readonly flightTick: number;
      readonly blocked: boolean;
      readonly renderPos: readonly [number, number, number];
      readonly nativePos: readonly [number, number, number] | null;
      readonly propellerRotation: readonly [number, number, number, number] | null;
    }[];
    readonly autonomousActors: readonly {
      readonly id: string;
      readonly name: string;
      readonly kind: string;
      readonly state: string;
      readonly phaseTick: number;
      readonly hasNativeBody: boolean;
      readonly renderPos: readonly [number, number, number];
      readonly nativePos: readonly [number, number, number] | null;
      readonly headingRadians: number;
      readonly partCount: number;
    }[];
    readonly staticStructures: readonly {
      readonly id: string;
      readonly name: string;
      readonly bounds: { readonly min: readonly [number, number, number]; readonly max: readonly [number, number, number] };
      readonly boxCount: number;
    }[];
  };
  readonly structures?: readonly string[];
}

type GameWindow = Window & {
  elsewhereObservation?: Observation;
  elsewhereWaterView?: () => {
    readonly account: { readonly wetColumns?: number; readonly totalVolume?: number };
    readonly sources: readonly string[];
    readonly surfaces: readonly string[];
  };
};

function decodePngRgba(png: Buffer): { width: number; height: number; rgba: Uint8Array } {
  assert.equal(png.readUInt32BE(0), 0x89504e47, 'Invalid PNG signature');
  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 8;
  let colorType = 6;
  const idatChunks: Buffer[] = [];
  while (offset < png.length) {
    const len = png.readUInt32BE(offset);
    const type = png.toString('ascii', offset + 4, offset + 8);
    const data = png.subarray(offset + 8, offset + 8 + len);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8]!;
      colorType = data[9]!;
    } else if (type === 'IDAT') {
      idatChunks.push(data);
    } else if (type === 'IEND') {
      break;
    }
    offset += 12 + len;
  }
  assert.equal(bitDepth, 8, 'Expected 8-bit PNG');
  const bpp = colorType === 6 ? 4 : colorType === 2 ? 3 : 4;
  const raw = inflateSync(Buffer.concat(idatChunks));
  const stride = width * bpp;
  const recon = new Uint8Array(height * stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]!;
    const srcRow = y * (stride + 1) + 1;
    const dstRow = y * stride;
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? recon[dstRow + x - bpp]! : 0;
      const b = y > 0 ? recon[dstRow - stride + x]! : 0;
      const c = x >= bpp && y > 0 ? recon[dstRow - stride + x - bpp]! : 0;
      const v = raw[srcRow + x]!;
      let outVal = v;
      if (filter === 1) outVal = (v + a) & 0xff;
      else if (filter === 2) outVal = (v + b) & 0xff;
      else if (filter === 3) outVal = (v + ((a + b) >> 1)) & 0xff;
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        const pr = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
        outVal = (v + pr) & 0xff;
      }
      recon[dstRow + x] = outVal;
    }
  }
  if (bpp === 4) return { width, height, rgba: recon };
  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0, j = 0; i < recon.length; i += 3, j += 4) {
    rgba[j] = recon[i]!;
    rgba[j + 1] = recon[i + 1]!;
    rgba[j + 2] = recon[i + 2]!;
    rgba[j + 3] = 255;
  }
  return { width, height, rgba };
}

function sampleBlueChromaticity(png: Buffer) {
  const { width, height, rgba } = decodePngRgba(png);
  // Sample central-lower region (y from 25% to 85% to exclude pure sky at top)
  const yStart = Math.floor(height * 0.25);
  const yEnd = Math.floor(height * 0.85);
  const xStart = Math.floor(width * 0.15);
  const xEnd = Math.floor(width * 0.85);
  let bluePixelCount = 0;
  let sumR = 0, sumG = 0, sumB = 0;
  const samples: { x: number; y: number; r: number; g: number; b: number }[] = [];
  for (let y = yStart; y < yEnd; y += 2) {
    for (let x = xStart; x < xEnd; x += 2) {
      const idx = (y * width + x) * 4;
      const r = rgba[idx]!, g = rgba[idx + 1]!, b = rgba[idx + 2]!;
      // Strong saturated blue-stone / blue-glass (distinct from sky cyan-blue)
      if (b >= 70 && b > r * 1.6 && b > g * 1.25) {
        bluePixelCount++;
        sumR += r; sumG += g; sumB += b;
        if (samples.length < 8) samples.push({ x, y, r, g, b });
      }
    }
  }
  return {
    width,
    height,
    bluePixelCount,
    meanRgb: bluePixelCount > 0
      ? [Math.round(sumR / bluePixelCount), Math.round(sumG / bluePixelCount), Math.round(sumB / bluePixelCount)]
      : [0, 0, 0],
    samples,
  };
}

async function observe(page: Page): Promise<Observation> {
  return page.evaluate(() => (window as GameWindow).elsewhereObservation!);
}

async function waitReady(page: Page, minRevision = 0): Promise<Observation> {
  await page.waitForFunction(
    (rev) => {
      const obs = (window as GameWindow).elsewhereObservation;
      const cmd = document.getElementById('command') as HTMLTextAreaElement | null;
      return Boolean(obs && obs.revision >= rev && cmd && !cmd.disabled);
    },
    minRevision,
    { timeout: 30_000 },
  );
  return observe(page);
}

async function sendPrompt(page: Page, text: string, expectRevisionAdvance: boolean): Promise<Observation> {
  const before = await observe(page);
  const field = page.getByLabel('世界指令');
  const send = page.getByRole('button', { name: '发送', exact: true });
  await field.fill(text);
  await send.click();
  if (expectRevisionAdvance) {
    // Skip construction animation if visible so we commit quickly
    const targetRev = before.revision + 1;
    const deadline = Date.now() + 25_000;
    while (Date.now() < deadline) {
      const cur = await observe(page);
      if (cur.revision >= targetRev) return cur;
      const skipBtn = page.locator('#construction-skip');
      if (await skipBtn.isVisible().catch(() => false)) {
        await skipBtn.click({ timeout: 500 }).catch(() => {});
      }
      await page.waitForTimeout(150);
    }
    const statusText = await page.evaluate(() => ({
      modelStatus: document.getElementById('model-status')?.textContent,
      constructionStatus: document.getElementById('construction-status')?.textContent,
      messages: Array.from(document.querySelectorAll('#messages p')).map(p => p.textContent),
    }));
    throw new Error(`Timed out waiting for revision ${targetRev} after prompt "${text}" (current: ${(await observe(page)).revision}) status=${JSON.stringify(statusText)}`);
  } else {
    await page.waitForTimeout(1200);
    return observe(page);
  }
}

async function holdKey(page: Page, key: string, durationMs: number): Promise<void> {
  await page.locator('#world').click({ position: { x: 400, y: 300 } });
  await page.keyboard.down(key);
  await page.waitForTimeout(durationMs);
  await page.keyboard.up(key);
  await page.waitForTimeout(150);
}

// Controlled protocol fixtures (0 real model calls)
interface ModelPlanReq {
  readonly requestId: string;
  readonly input: string;
  readonly accepts?: unknown;
  readonly editContext?: unknown;
  readonly model?: string;
  readonly reasoningEffort?: string;
  readonly serviceTier?: string;
  readonly edit?: unknown;
  readonly query?: string;
  readonly water?: unknown;
  readonly teleport?: unknown;
  readonly surface?: unknown;
  readonly fireWeather?: unknown;
}

function buildWireOutput(req: ModelPlanReq, action: string, fields: Record<string, unknown>) {
  const wire: Record<string, unknown> = {
    action,
    color: null,
    message: null,
    structure: null,
  };
  if (req.accepts && typeof req.accepts === 'object' && 'edit' in req.accepts) wire.edit = null;
  if (req.edit || req.editContext) wire.edit = null;
  if (req.query) wire.query = null;
  if (req.water) wire.water = null;
  if (req.teleport) wire.teleport = null;
  if (req.surface) wire.surface = null;
  if (req.fireWeather) wire.fireWeather = null;
  Object.assign(wire, fields);
  return JSON.stringify(wire);
}

function fixtureForInput(req: ModelPlanReq) {
  const route = {
    kind: 'codex',
    provider: 'openai',
    model: req.model ?? 'gpt-6.2-sol',
    threadId: 'wo3-thread',
    turnId: `wo3-${req.requestId}`,
    ...(req.reasoningEffort ? { requestedReasoningEffort: req.reasoningEffort } : {}),
    ...(req.serviceTier ? { serviceTier: req.serviceTier } : {}),
  };
  const makeReply = (result: unknown, action: string, wireFields: Record<string, unknown>) => ({
    ok: true,
    requestId: req.requestId,
    route,
    result,
    rawOutput: buildWireOutput(req, action, wireFields),
  });
  const input = req.input;

  if (input.includes('非法蓝色')) {
    const struct = {
      plan: {
        planId: 'invalid-blue-pillar',
        bounds: { min: [-2, 0, -2], max: [2, 8, 2] },
        modules: [{ moduleId: 'pillar', bounds: { min: [-2, 0, -2], max: [2, 8, 2] }, dependsOn: [] }],
      },
      modules: [{ moduleId: 'pillar', revision: 1, description: { kind: 'grid-box-v1', materialId: 'blue' } }],
    };
    return makeReply({ kind: 'structure', ...struct }, 'structure', { structure: struct });
  }

  if (input.includes('蓝石拱门')) {
    const struct = {
      plan: {
        planId: 'blue-stone-arch',
        title: '蓝石拱门',
        bounds: { min: [-6, 0, -2], max: [6, 14, 2] },
        modules: [
          { moduleId: 'left-pillar', bounds: { min: [-6, 0, -2], max: [-4, 11, 2] }, dependsOn: [] },
          { moduleId: 'right-pillar', bounds: { min: [4, 0, -2], max: [6, 11, 2] }, dependsOn: [] },
          { moduleId: 'blue-lintel', bounds: { min: [-6, 11, -2], max: [6, 14, 2] }, dependsOn: ['left-pillar', 'right-pillar'] },
        ],
      },
      modules: [
        { moduleId: 'left-pillar', revision: 1, description: { kind: 'grid-box-v1', materialId: 'blue-stone' } },
        { moduleId: 'right-pillar', revision: 1, description: { kind: 'grid-box-v1', materialId: 'blue-stone' } },
        { moduleId: 'blue-lintel', revision: 1, description: { kind: 'grid-box-v1', materialId: 'blue-glass' } },
      ],
    };
    return makeReply({ kind: 'structure', ...struct }, 'structure', { structure: struct });
  }

  if (input.includes('静态小马')) {
    const struct = {
      plan: {
        planId: 'static-pony-neg',
        title: '小马',
        mobility: 'static',
        bounds: { min: [-2, 0, -3], max: [2, 6, 3] },
        modules: [
          { moduleId: 'body', bounds: { min: [-2, 2, -3], max: [2, 6, 3] }, dependsOn: [] },
          { moduleId: 'leg-fl', bounds: { min: [-2, 0, -3], max: [-1, 2, -2] }, dependsOn: [] },
          { moduleId: 'leg-fr', bounds: { min: [1, 0, -3], max: [2, 2, -2] }, dependsOn: [] },
          { moduleId: 'leg-bl', bounds: { min: [-2, 0, 2], max: [-1, 2, 3] }, dependsOn: [] },
          { moduleId: 'leg-br', bounds: { min: [1, 0, 2], max: [2, 2, 3] }, dependsOn: [] },
        ],
      },
      modules: [
        { moduleId: 'body', revision: 1, description: { kind: 'grid-box-v1', materialId: 'clay' } },
        { moduleId: 'leg-fl', revision: 1, description: { kind: 'grid-box-v1', materialId: 'slate' } },
        { moduleId: 'leg-fr', revision: 1, description: { kind: 'grid-box-v1', materialId: 'slate' } },
        { moduleId: 'leg-bl', revision: 1, description: { kind: 'grid-box-v1', materialId: 'slate' } },
        { moduleId: 'leg-br', revision: 1, description: { kind: 'grid-box-v1', materialId: 'slate' } },
      ],
    };
    return makeReply({ kind: 'structure', ...struct }, 'structure', { structure: struct });
  }

  if (input.includes('会走的小马')) {
    const template = { template: 'pony-v2', size: 'small', coat: 'chestnut', motion: 'walk' };
    const expanded = expandStructureTemplate(template)!;
    return makeReply({ kind: 'structure', ...expanded }, 'structure', { structure: template });
  }

  if (input.includes('飞翔小鸟')) {
    const template = { template: 'bird-v1', motion: 'orbit' };
    const expanded = expandStructureTemplate(template)!;
    return makeReply({ kind: 'structure', ...expanded }, 'structure', { structure: template });
  }

  if (input.includes('低飞飞机')) {
    const template = { template: 'aircraft-v1' };
    const expanded = expandStructureTemplate(template)!;
    return makeReply({ kind: 'structure', ...expanded }, 'structure', { structure: template });
  }

  if (input.includes('挡墙')) {
    const struct = {
      plan: {
        planId: 'backstop-wall',
        title: '挡墙',
        mobility: 'static',
        bounds: { min: [-6, 0, -1], max: [6, 8, 1] },
        modules: [{ moduleId: 'wall', bounds: { min: [-6, 0, -1], max: [6, 8, 1] }, dependsOn: [] }],
      },
      modules: [{ moduleId: 'wall', revision: 1, description: { kind: 'grid-box-v1', materialId: 'stone' } }],
    };
    return makeReply({ kind: 'structure', ...struct }, 'structure', { structure: struct });
  }

  if (input.includes('可推木箱')) {
    const struct = {
      plan: {
        planId: 'pushable-crate',
        title: '可推木箱',
        mobility: 'pushable',
        massKg: 24,
        bounds: { min: [-2, 0, -2], max: [2, 4, 2] },
        modules: [{ moduleId: 'crate', bounds: { min: [-2, 0, -2], max: [2, 4, 2] }, dependsOn: [] }],
      },
      modules: [{ moduleId: 'crate', revision: 1, description: { kind: 'grid-box-v1', materialId: 'wood' } }],
    };
    return makeReply({ kind: 'structure', ...struct }, 'structure', { structure: struct });
  }

  if (input.includes('布水')) {
    const water = { kind: 'place-here', depthMeters: 0.65, inletMetersPerSecond: 1.4 };
    return makeReply({ kind: 'water', water }, 'water', { water });
  }

  return makeReply({ kind: 'clarification', message: '未识别的测试夹具' }, 'clarify', { message: '未识别的测试夹具' });
}

const server = spawn(process.execPath, ['serve.mjs'], {
  cwd: stage,
  env: { ...process.env, EW_PROBE_PORT: '0' },
  stdio: ['ignore', 'pipe', 'inherit'],
});
const lines = createInterface({ input: server.stdout! });
let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;

try {
  const [portLine] = await once(lines, 'line', { signal: AbortSignal.timeout(15_000) });
  const origin = `http://127.0.0.1:${Number(portLine)}`;

  browser = await chromium.launch({ channel: 'chrome', headless: true });
  const context = await browser.newContext({
    viewport: { width: 1320, height: 900 },
    recordVideo: { dir: out, size: { width: 1280, height: 720 } },
  });
  const page = await context.newPage();
  const pageErrors: string[] = [];
  page.on('pageerror', err => pageErrors.push(err.message));

  await page.route(url => url.origin === origin && url.pathname.startsWith('/api/model-plan'), async route => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/model-plan/status') {
      return route.fulfill({
        json: url.searchParams.has('models')
          ? {
              ok: true,
              defaultModel: 'gpt-6.2-sol',
              defaultReasoningEffort: 'medium',
              defaultServiceTier: 'priority',
              models: [{
                model: 'gpt-6.2-sol', label: 'GPT-6.2 Sol', supportsImages: true, supportsFast: true,
                supportedReasoningEfforts: ['low', 'medium', 'high'], defaultReasoningEffort: 'medium',
              }],
            }
          : { configured: true, provider: 'openai', model: 'gpt-6.2-sol' },
      });
    }
    const req = route.request().postDataJSON() as ModelPlanReq;
    const reply = fixtureForInput(req);
    console.log('[MODEL-PLAN]', req.input, 'keys=', Object.keys(req), 'accepts=', typeof req.accepts);
    return route.fulfill({ json: reply });
  });

  await page.goto(origin, { waitUntil: 'domcontentloaded' });
  const initial = await waitReady(page, 0);

  // 1. First screen: 14-part humanoid, real-time sun shadow, clean UI (#scene-settings collapsed)
  const uiState = await page.evaluate(() => {
    const settings = document.getElementById('scene-settings');
    const toggle = document.getElementById('scene-settings-toggle');
    const quick = document.getElementById('model-quick-settings');
    return {
      settingsCollapsedByDefault: Boolean(settings && !settings.matches(':popover-open')),
      settingsToggleVisible: Boolean(toggle && toggle.getBoundingClientRect().width > 0),
      modelQuickSettingsVisible: Boolean(quick && !quick.hidden),
    };
  });
  assert.equal(initial.humanoid?.partCount, 14, 'Expected 14-part humanoid');
  assert.equal(initial.shadow?.castShadow, true, 'Expected real-time sun shadow');
  assert.equal(initial.shadow?.shadowDistance, 72, 'Expected shadowDistance=72');
  assert.equal(uiState.settingsCollapsedByDefault, true, 'Expected #scene-settings collapsed by default');
  assert.equal(uiState.settingsToggleVisible, true, 'Expected #scene-settings-toggle visible');
  assert.equal(uiState.modelQuickSettingsVisible, true, 'Expected #model-quick-settings visible');

  await page.screenshot({ path: join(out, '01-first-screen-ui-shadow.png') });
  await page.locator('#world').screenshot({ path: join(out, '01-first-screen-canvas.png') });

  // 2. Blue stone arch (positive) + invalid "blue" (negative fail-closed 0 writes)
  const invalidBefore = await observe(page);
  const invalidAfter = await sendPrompt(page, '造一根非法蓝色柱子', false);
  assert.equal(invalidAfter.revision, invalidBefore.revision, 'Invalid material "blue" must fail-closed with 0 writes');

  const afterBlueArch = await sendPrompt(page, '在我前方造一座蓝石拱门', true);
  await page.waitForTimeout(400);
  const blueArchPng = await page.locator('#world').screenshot({ path: join(out, '02-blue-arch.png') });
  const blueChroma = sampleBlueChromaticity(blueArchPng);
  assert.ok(blueChroma.bluePixelCount >= 30, `Expected visible blue-stone/blue-glass pixels, got ${blueChroma.bluePixelCount}`);

  // Walk through the blue arch opening
  const archStruct = afterBlueArch.physicsInteraction?.staticStructures.find(s => s.name === '蓝石拱门');
  assert.ok(archStruct, 'Expected blue arch in staticStructures');
  const beforeWalkThrough = await observe(page);
  await holdKey(page, 'KeyW', 3200);
  const afterWalkThrough = await observe(page);
  const walkedArchMeters = Math.hypot(afterWalkThrough.player.x - beforeWalkThrough.player.x, afterWalkThrough.player.z - beforeWalkThrough.player.z);
  assert.ok(walkedArchMeters > 3.0, `Expected player to walk through blue arch, walked ${walkedArchMeters.toFixed(2)}m`);

  // Reload to verify blue arch persistence
  await page.reload({ waitUntil: 'domcontentloaded' });
  const afterArchReload = await waitReady(page, afterBlueArch.revision);
  assert.equal(afterArchReload.revision, afterBlueArch.revision, 'Blue arch revision must persist after reload');
  assert.ok(afterArchReload.physicsInteraction?.staticStructures.some(s => s.name === '蓝石拱门'), 'Blue arch must persist after reload');

  // 3. Static negative control (pony with static mobility)
  const afterStaticPony = await sendPrompt(page, '放一只静态小马', true);
  assert.equal(afterStaticPony.physicsInteraction?.autonomousActors.length ?? 0, 0, 'Static pony must not activate autonomous motion');
  const staticPonyPos0 = afterStaticPony.physicsInteraction?.staticStructures.find(s => s.name === '小马')?.bounds;
  assert.ok(staticPonyPos0, 'Static pony should be in staticStructures');

  // 4. Walking Pony + Flying Aircraft + Orbiting Bird (record >= 5.5s continuous motion)
  const afterPony = await sendPrompt(page, '放一只会走的小马', true);
  const afterAircraft = await sendPrompt(page, '放一架低飞飞机', true);
  const afterBird = await sendPrompt(page, '放一只飞翔小鸟', true);

  const dynStart = await observe(page);
  const pony0 = dynStart.physicsInteraction?.autonomousActors.find(a => a.kind === 'ground-gait');
  const bird0 = dynStart.physicsInteraction?.autonomousActors.find(a => a.kind === 'low-flight');
  const plane0 = dynStart.physicsInteraction?.flyingAircraft[0];
  assert.ok(pony0 && pony0.hasNativeBody, 'Expected pony autonomous actor with native body');
  assert.ok(bird0 && bird0.hasNativeBody, 'Expected bird autonomous actor with native body');
  assert.ok(plane0 && plane0.hasNativeBody, 'Expected aircraft with native body');

  const ponyPhases = new Set<number>();
  const birdPhases = new Set<number>();
  const planePropQuats = new Set<string>();
  let ponyMaxDisp = 0;
  let birdMaxDisp = 0;
  let planeMaxDisp = 0;

  for (let i = 0; i < 18; i++) {
    await page.waitForTimeout(350);
    const snap = await observe(page);
    const p = snap.physicsInteraction?.autonomousActors.find(a => a.kind === 'ground-gait');
    const b = snap.physicsInteraction?.autonomousActors.find(a => a.kind === 'low-flight');
    const pl = snap.physicsInteraction?.flyingAircraft[0];
    if (p) {
      ponyMaxDisp = Math.max(ponyMaxDisp, Math.hypot(p.renderPos[0] - pony0.renderPos[0], p.renderPos[2] - pony0.renderPos[2]));
      ponyPhases.add(p.phaseTick);
    }
    if (b) {
      birdMaxDisp = Math.max(birdMaxDisp, Math.hypot(b.renderPos[0] - bird0.renderPos[0], b.renderPos[2] - bird0.renderPos[2]));
      birdPhases.add(b.phaseTick);
    }
    if (pl) {
      planeMaxDisp = Math.max(planeMaxDisp, Math.hypot(pl.renderPos[0] - plane0.renderPos[0], pl.renderPos[2] - plane0.renderPos[2]));
      if (pl.propellerRotation) planePropQuats.add(JSON.stringify(pl.propellerRotation.map(v => Math.round(v * 1000))));
    }
    if (i === 3) await page.locator('#world').screenshot({ path: join(out, '03-pony-walking.png') });
    if (i === 7) await page.locator('#world').screenshot({ path: join(out, '04-aircraft-bird.png') });
  }

  const dynEnd = await observe(page);
  const staticPonyPos1 = dynEnd.physicsInteraction?.staticStructures.find(s => s.name === '小马')?.bounds;
  assert.deepEqual(staticPonyPos1, staticPonyPos0, 'Static negative control must remain completely stationary');
  assert.ok(ponyMaxDisp > 0.5, `Expected pony autonomous walk > 0.5m, got ${ponyMaxDisp.toFixed(3)}m`);
  assert.equal(pony0.partCount, 4, `Expected pony 4 articulated legs, got ${pony0.partCount}`);
  assert.ok(ponyPhases.size >= 5, `Expected pony leg gait phase progression, got ${ponyPhases.size} distinct phases`);
  assert.ok(birdMaxDisp > 0.5, `Expected bird low-flight orbit > 0.5m, got ${birdMaxDisp.toFixed(3)}m`);
  assert.equal(bird0.partCount, 2, `Expected bird 2 articulated wings, got ${bird0.partCount}`);
  assert.ok(birdPhases.size >= 5, `Expected bird wing flap phase progression, got ${birdPhases.size} distinct phases`);
  assert.ok(planeMaxDisp > 0.5, `Expected aircraft orbit > 0.5m, got ${planeMaxDisp.toFixed(3)}m`);
  assert.ok(planePropQuats.size >= 3, `Expected aircraft propeller spin, got ${planePropQuats.size} distinct rotations`);

  // 5. Pushable crate + backstop wall collision + reload persistence
  // Strafe to open prairie on +X so backstop wall and crate align cleanly along -Z
  await holdKey(page, 'KeyD', 2600);
  const afterWall = await sendPrompt(page, '造一堵挡墙', true);
  const wallBounds = afterWall.physicsInteraction?.staticStructures.find(s => s.name === '挡墙')?.bounds;
  assert.ok(wallBounds, 'Expected backstop wall');
  await holdKey(page, 'KeyS', 1100);
  const afterCrate = await sendPrompt(page, '放一个可推木箱', true);
  const crate0 = afterCrate.physicsInteraction?.pushableProps[0];
  assert.ok(crate0 && crate0.hasNativeBody, 'Expected pushable crate with native rigidbody');

  // Walk forward (-Z) to push the crate into the backstop wall
  await holdKey(page, 'KeyW', 3600);
  await page.waitForTimeout(800);
  const afterPush = await observe(page);
  const cratePushed = afterPush.physicsInteraction?.pushableProps[0];
  assert.ok(cratePushed, 'Expected pushable crate after push');
  assert.ok(cratePushed.displacementMeters > 0.2, `Expected pushable crate displacement > 0.2m, got ${cratePushed.displacementMeters}m`);
  // Verify crate did not clip through the backstop wall (crate started on +Z side of wall)
  const wallMaxZ = wallBounds.max[2];
  const wallMinZ = wallBounds.min[2];
  const stoppedByWallNoClip = crate0.pos[2] >= wallMaxZ
    ? cratePushed.pos[2] >= wallMaxZ + 0.35
    : cratePushed.pos[2] >= wallMinZ - 0.1;
  assert.ok(stoppedByWallNoClip, `Crate clipped past backstop wall: crate0Z=${crate0.pos[2]}, cratePushedZ=${cratePushed.pos[2]}, wallZ=[${wallMinZ}, ${wallMaxZ}]`);
  await page.locator('#world').screenshot({ path: join(out, '05-pushable-pushed.png') });

  // Wait for settle + save, then reload and verify crate pose persists
  await page.waitForTimeout(1000);
  await page.reload({ waitUntil: 'domcontentloaded' });
  const afterCrateReload = await waitReady(page, afterCrate.revision);
  const crateReloaded = afterCrateReload.physicsInteraction?.pushableProps[0];
  assert.ok(crateReloaded, 'Pushable crate must persist after reload');
  const crateReloadDelta = Math.hypot(
    crateReloaded.pos[0] - cratePushed.pos[0],
    crateReloaded.pos[1] - cratePushed.pos[1],
    crateReloaded.pos[2] - cratePushed.pos[2],
  );
  assert.ok(crateReloadDelta < 0.15, `Pushable crate pose must persist on reload, delta=${crateReloadDelta.toFixed(3)}m`);
  await page.locator('#world').screenshot({ path: join(out, '06-pushable-reloaded.png') });

  // 6. Dual non-empty slots same-named object switching: zero cross-slot leak
  await page.locator('#scene-settings-toggle').click();
  const levelOptions = await page.locator('#level-choice option').evaluateAll(opts =>
    opts.map(opt => ({ value: (opt as HTMLOptionElement).value, label: opt.textContent ?? '' })),
  );
  const slotBOption = levelOptions.find(opt => opt.value !== 'prairie@1/default');
  assert.ok(slotBOption, `Expected a second level/slot option in #level-choice, got ${JSON.stringify(levelOptions)}`);
  await page.locator('#level-choice').selectOption(slotBOption.value);
  await page.waitForFunction(
    () => (document.getElementById('level-status')?.textContent ?? '').startsWith('已进入'),
    undefined,
    { timeout: 25_000 },
  );
  await page.locator('#scene-settings-toggle').click();

  const slotBInitial = await waitReady(page, 0);
  assert.equal(slotBInitial.physicsInteraction?.autonomousActors.length ?? 0, 0, 'Slot B must not inherit Slot A autonomous actors');
  assert.equal(slotBInitial.physicsInteraction?.pushableProps.length ?? 0, 0, 'Slot B must not inherit Slot A pushable props');

  // Place a same-named static pony ("小马") in Slot B
  const slotBStatic = await sendPrompt(page, '放一只静态小马', true);
  assert.equal(slotBStatic.physicsInteraction?.autonomousActors.length ?? 0, 0, 'Same-named static pony in Slot B must remain static with zero cross-slot leak');

  // Switch back to Slot A (prairie@1/default) and verify Slot A objects are intact
  await page.locator('#scene-settings-toggle').click();
  await page.locator('#level-choice').selectOption('prairie@1/default');
  await page.waitForFunction(
    () => (document.getElementById('level-status')?.textContent ?? '').includes('草原'),
    undefined,
    { timeout: 25_000 },
  );
  await page.locator('#scene-settings-toggle').click();
  const slotARestored = await waitReady(page, afterCrate.revision);
  assert.ok((slotARestored.physicsInteraction?.autonomousActors.length ?? 0) >= 2, 'Slot A autonomous actors must be intact after switching back');
  assert.ok((slotARestored.physicsInteraction?.pushableProps.length ?? 0) >= 1, 'Slot A pushable crate must be intact after switching back');

  // 7. Existing water / waterfall regression
  const afterWater = await sendPrompt(page, '在脚下布水', true);
  await page.waitForTimeout(1200);
  const waterView = await page.evaluate(() => (window as GameWindow).elsewhereWaterView?.());
  assert.ok(waterView && waterView.sources.length >= 1, 'Water source must be created');
  assert.ok(waterView.surfaces.length >= 1, 'Water surface must render');
  await holdKey(page, 'KeyW', 600);
  await page.locator('#world').screenshot({ path: join(out, '07-water-regression.png') });

  assert.deepEqual(pageErrors, [], `Unexpected page errors: ${pageErrors.join('; ')}`);

  // Close context so Playwright flushes the webm video cleanly
  const video = page.video();
  await context.close();
  let videoPath: string | null = null;
  if (video) {
    const rawVideo = await video.path();
    videoPath = join(out, 'wo3-dynamic-demo.webm');
    await copyFile(rawVideo, videoPath);
  }

  const readback = {
    candidate: candidate.gameSha,
    trackedClean: candidate.trackedClean,
    sdkSha256: candidate.sdkDigest,
    chrome: browser.version(),
    realModelCalls: 0,
    firstScreen: {
      humanoidPartCount: initial.humanoid?.partCount,
      shadow: initial.shadow,
      uiState,
    },
    blueStoneArch: {
      invalidBlueRejectedZeroWrites: invalidAfter.revision === invalidBefore.revision,
      chromaticity: blueChroma,
      walkedThroughMeters: Math.round(walkedArchMeters * 1000) / 1000,
      persistedAfterReload: true,
    },
    autonomousMotion: {
      pony: {
        hasNativeBody: pony0.hasNativeBody,
        partCount: pony0.partCount,
        displacementMeters: Math.round(ponyMaxDisp * 1000) / 1000,
        distinctLegGaitPhases: ponyPhases.size,
      },
      bird: {
        hasNativeBody: bird0.hasNativeBody,
        partCount: bird0.partCount,
        displacementMeters: Math.round(birdMaxDisp * 1000) / 1000,
        distinctWingFlapPhases: birdPhases.size,
      },
      aircraft: {
        hasNativeBody: plane0.hasNativeBody,
        displacementMeters: Math.round(planeMaxDisp * 1000) / 1000,
        distinctPropellerRotations: planePropQuats.size,
      },
      staticNegativeControlStationary: true,
    },
    pushableCrate: {
      hasNativeBody: crate0.hasNativeBody,
      pushedDisplacementMeters: cratePushed.displacementMeters,
      stoppedByWallNoClip,
      reloadPoseDeltaMeters: Math.round(crateReloadDelta * 10000) / 10000,
    },
    crossSlotIsolation: {
      slotBName: slotBOption.value,
      slotBAutonomousActors: slotBStatic.physicsInteraction?.autonomousActors.length ?? 0,
      slotBPushableProps: slotBInitial.physicsInteraction?.pushableProps.length ?? 0,
      slotARestoredActors: slotARestored.physicsInteraction?.autonomousActors.length ?? 0,
      slotARestoredPushables: slotARestored.physicsInteraction?.pushableProps.length ?? 0,
    },
    waterRegression: {
      sources: waterView.sources.length,
      surfaces: waterView.surfaces.length,
      account: waterView.account,
    },
    evidenceFiles: {
      firstScreenUi: join(out, '01-first-screen-ui-shadow.png'),
      firstScreenCanvas: join(out, '01-first-screen-canvas.png'),
      blueArch: join(out, '02-blue-arch.png'),
      ponyWalking: join(out, '03-pony-walking.png'),
      aircraftBird: join(out, '04-aircraft-bird.png'),
      pushablePushed: join(out, '05-pushable-pushed.png'),
      pushableReloaded: join(out, '06-pushable-reloaded.png'),
      waterRegression: join(out, '07-water-regression.png'),
      videoWebm: videoPath,
    },
    pageErrors,
  };

  await writeFile(join(out, 'readback.json'), JSON.stringify(readback, null, 2) + '\n');
  console.log(JSON.stringify(readback, null, 2));
} finally {
  if (browser) await browser.close();
  server.kill('SIGTERM');
}
