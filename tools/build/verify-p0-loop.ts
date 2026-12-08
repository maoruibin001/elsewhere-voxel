import assert from 'node:assert/strict';
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { arch, cpus, platform, release, totalmem } from 'node:os';
import { extname, join, resolve, sep } from 'node:path';
import { chromium, type BrowserContext, type Page, type Route } from 'playwright';
import { parseModelOutput } from '../../src/command/planner/protocol.ts';
import { readLggCoarsePlan } from '../../src/command/planner/structure-candidate.ts';
import { loadModelPlanRoute } from './model-plan-route.ts';
import { createStageServer } from './serve.ts';
import { stageGame } from './stage.ts';
import { project } from './verify-sdk.ts';

const outDir = resolve(project, 'acceptance/p0-minimal-loop-evidence');
const videoScratch = resolve(project, '.runtime-cache/p0-video-scratch');
const CANDIDATE_PORT = 29349;
const PROTOCOL_VERIFY_PORT = 29350;

const contentTypes: Record<string, string> = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json',
  '.wasm': 'application/wasm',
};

async function sleep(ms: number): Promise<void> {
  await new Promise(r => setTimeout(r, ms));
}

async function holdKey(page: Page, code: string, durationMs: number): Promise<void> {
  await page.locator('#world').focus();
  await page.keyboard.down(code);
  await sleep(durationMs);
  await page.keyboard.up(code);
}

async function dragTurn(page: Page, deltaX: number, deltaY = 0, steps = 12): Promise<void> {
  const box = await page.locator('#world').boundingBox();
  assert.ok(box, 'canvas #world must have boundingBox');
  const cx = box.x + box.width * 0.5;
  const cy = box.y + box.height * 0.5;
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  for (let i = 1; i <= steps; i++) {
    await page.mouse.move(cx + (deltaX * i) / steps, cy + (deltaY * i) / steps);
    await sleep(16);
  }
  await page.mouse.up();
  await sleep(80);
}

interface TelemetrySnapshot {
  candidateId: string | null;
  sdkDigest: string;
  frameStats: {
    sampleCount: number;
    fps: number | null;
    meanMs: number | null;
    p50Ms: number | null;
    p95Ms: number | null;
    p99Ms: number | null;
    maxMs: number | null;
  };
  creationSamples: {
    status: string;
    input: string;
    entityId: string | null;
    worldRevision: number;
    t1ReceiptMs: number | null;
    t2CoarseMs: number | null;
    t2FirstBuildMs: number | null;
    t2ReadyMs: number | null;
    totalTurnMs: number | null;
    t3Interaction: Record<string, unknown> | null;
  }[];
  observation: Record<string, unknown> | null;
}

async function readTelemetry(page: Page): Promise<TelemetrySnapshot> {
  return page.evaluate(() => {
    const win = window as unknown as { elsewhereP0Telemetry: () => TelemetrySnapshot };
    return win.elsewhereP0Telemetry();
  });
}

async function submitFromOrdinaryUi(page: Page, text: string, timeoutMs = 34_000): Promise<void> {
  const before = await readTelemetry(page);
  const prevCount = before.creationSamples.length;
  await page.locator('#command').fill(text);
  await page.locator('#send').click();
  await page.waitForFunction(
    (expectedPrev) => {
      const win = window as unknown as { elsewhereP0Telemetry?: () => { creationSamples: { status: string }[] } };
      const tel = win.elsewhereP0Telemetry?.();
      if (!tel || tel.creationSamples.length <= expectedPrev) return false;
      const latest = tel.creationSamples[tel.creationSamples.length - 1];
      return Boolean(latest && latest.status !== 'pending');
    },
    prevCount,
    { timeout: timeoutMs },
  );
  await sleep(180);
}

function buildProtocolFixtures() {
  const pony = {
    plan: {
      planId: 'voxel-pony',
      title: '草原体素小马',
      mobility: 'static',
      massKg: null,
      bounds: { min: [-2, 0, -4], max: [2, 8, 4] },
      modules: [
        { moduleId: 'leg-fl', bounds: { min: [-2, 0, -3], max: [-1, 3, -2] }, dependsOn: [] },
        { moduleId: 'leg-fr', bounds: { min: [1, 0, -3], max: [2, 3, -2] }, dependsOn: [] },
        { moduleId: 'leg-bl', bounds: { min: [-2, 0, 2], max: [-1, 3, 3] }, dependsOn: [] },
        { moduleId: 'leg-br', bounds: { min: [1, 0, 2], max: [2, 3, 3] }, dependsOn: [] },
        { moduleId: 'torso', bounds: { min: [-2, 3, -3], max: [2, 5, 3] }, dependsOn: ['leg-fl', 'leg-fr', 'leg-bl', 'leg-br'] },
        { moduleId: 'neck', bounds: { min: [-1, 5, -3], max: [1, 7, -1] }, dependsOn: ['torso'] },
        { moduleId: 'head', bounds: { min: [-1, 6, -4], max: [1, 8, -2] }, dependsOn: ['neck'] },
        { moduleId: 'mane', bounds: { min: [-1, 5, -1], max: [1, 8, 0] }, dependsOn: ['neck'] },
        { moduleId: 'tail', bounds: { min: [-1, 3, 3], max: [1, 5, 4] }, dependsOn: ['torso'] },
      ],
    },
    modules: [
      { moduleId: 'leg-fl', revision: 1, description: { kind: 'grid-box-v1', materialId: 'soil' } },
      { moduleId: 'leg-fr', revision: 1, description: { kind: 'grid-box-v1', materialId: 'soil' } },
      { moduleId: 'leg-bl', revision: 1, description: { kind: 'grid-box-v1', materialId: 'soil' } },
      { moduleId: 'leg-br', revision: 1, description: { kind: 'grid-box-v1', materialId: 'soil' } },
      { moduleId: 'torso', revision: 1, description: { kind: 'grid-box-v1', materialId: 'clay' } },
      { moduleId: 'neck', revision: 1, description: { kind: 'grid-box-v1', materialId: 'clay' } },
      { moduleId: 'head', revision: 1, description: { kind: 'grid-box-v1', materialId: 'terracotta' } },
      { moduleId: 'mane', revision: 1, description: { kind: 'grid-box-v1', materialId: 'wood' } },
      { moduleId: 'tail', revision: 1, description: { kind: 'grid-box-v1', materialId: 'wood' } },
    ],
  };
  const bench = {
    plan: {
      planId: 'park-bench',
      title: '木铁长椅',
      mobility: 'pushable',
      massKg: 26,
      bounds: { min: [-4, 0, -2], max: [4, 5, 2] },
      modules: [
        { moduleId: 'leg-left', bounds: { min: [-4, 0, -2], max: [-3, 2, 2] }, dependsOn: [] },
        { moduleId: 'leg-right', bounds: { min: [3, 0, -2], max: [4, 2, 2] }, dependsOn: [] },
        { moduleId: 'seat', bounds: { min: [-4, 2, -2], max: [4, 3, 2] }, dependsOn: ['leg-left', 'leg-right'] },
        { moduleId: 'backrest', bounds: { min: [-4, 3, -2], max: [4, 5, -1] }, dependsOn: ['seat'] },
      ],
    },
    modules: [
      { moduleId: 'leg-left', revision: 1, description: { kind: 'grid-box-v1', materialId: 'metal' } },
      { moduleId: 'leg-right', revision: 1, description: { kind: 'grid-box-v1', materialId: 'metal' } },
      { moduleId: 'seat', revision: 1, description: { kind: 'grid-box-v1', materialId: 'wood' } },
      { moduleId: 'backrest', revision: 1, description: { kind: 'grid-box-v1', materialId: 'wood' } },
    ],
  };
  const gate = {
    plan: {
      planId: 'stone-arch-gate',
      title: '石拱门',
      mobility: 'static',
      massKg: null,
      bounds: { min: [-8, 0, -3], max: [8, 14, 3] },
      modules: [
        { moduleId: 'pillar-left', bounds: { min: [-8, 0, -3], max: [-4, 11, 3] }, dependsOn: [] },
        { moduleId: 'pillar-right', bounds: { min: [4, 0, -3], max: [8, 11, 3] }, dependsOn: [] },
        { moduleId: 'arch-shoulder-l', bounds: { min: [-4, 9, -3], max: [-3, 11, 3] }, dependsOn: ['pillar-left'] },
        { moduleId: 'arch-shoulder-r', bounds: { min: [3, 9, -3], max: [4, 11, 3] }, dependsOn: ['pillar-right'] },
        { moduleId: 'lintel', bounds: { min: [-8, 11, -3], max: [8, 13, 3] }, dependsOn: ['pillar-left', 'pillar-right'] },
        { moduleId: 'cap', bounds: { min: [-6, 13, -2], max: [6, 14, 2] }, dependsOn: ['lintel'] },
      ],
    },
    modules: [
      { moduleId: 'pillar-left', revision: 1, description: { kind: 'grid-box-v1', materialId: 'stone' } },
      { moduleId: 'pillar-right', revision: 1, description: { kind: 'grid-box-v1', materialId: 'stone' } },
      { moduleId: 'arch-shoulder-l', revision: 1, description: { kind: 'grid-box-v1', materialId: 'limestone' } },
      { moduleId: 'arch-shoulder-r', revision: 1, description: { kind: 'grid-box-v1', materialId: 'limestone' } },
      { moduleId: 'lintel', revision: 1, description: { kind: 'grid-box-v1', materialId: 'stone' } },
      { moduleId: 'cap', revision: 1, description: { kind: 'grid-box-v1', materialId: 'slate' } },
    ],
  };
  const well = {
    plan: {
      planId: 'stone-well',
      title: '木棚石水井',
      mobility: 'static',
      massKg: null,
      bounds: { min: [-5, 0, -4], max: [5, 12, 4] },
      modules: [
        { moduleId: 'well-ring', bounds: { min: [-4, 0, -4], max: [4, 4, 4] }, dependsOn: [] },
        { moduleId: 'water-core', bounds: { min: [-2, 0, -2], max: [2, 3, 2] }, dependsOn: ['well-ring'] },
        { moduleId: 'post-l', bounds: { min: [-4, 4, -1], max: [-3, 10, 1] }, dependsOn: ['well-ring'] },
        { moduleId: 'post-r', bounds: { min: [3, 4, -1], max: [4, 10, 1] }, dependsOn: ['well-ring'] },
        { moduleId: 'canopy', bounds: { min: [-5, 10, -3], max: [5, 12, 3] }, dependsOn: ['post-l', 'post-r'] },
      ],
    },
    modules: [
      {
        moduleId: 'well-ring',
        revision: 1,
        description: { kind: 'grid-box-v1', materialId: 'stone', cutout: { min: [-2, 0, -2], max: [2, 4, 2] } },
      },
      { moduleId: 'water-core', revision: 1, description: { kind: 'grid-box-v1', materialId: 'water' } },
      { moduleId: 'post-l', revision: 1, description: { kind: 'grid-box-v1', materialId: 'wood' } },
      { moduleId: 'post-r', revision: 1, description: { kind: 'grid-box-v1', materialId: 'wood' } },
      { moduleId: 'canopy', revision: 1, description: { kind: 'grid-box-v1', materialId: 'terracotta' } },
    ],
  };
  return { pony, bench, gate, well };
}

async function mountInProcessStageRoute(
  context: BrowserContext,
  origin: string,
  stage: string,
  mode: 'real-sidecar-status' | 'protocol-verify',
) {
  const root = realpathSync(stage);
  const mountsFile = resolve(root, 'mounts.json');
  const serveFile = resolve(root, 'serve.mjs');
  const privateDirectory = resolve(root, '.server');
  const { sdkRoot, modulesRoot } = JSON.parse(readFileSync(mountsFile, 'utf8')) as { sdkRoot: string; modulesRoot: string };
  const imports = readFileSync(resolve(root, 'import-map.json'), 'utf8');
  const fixtures = buildProtocolFixtures();
  void loadModelPlanRoute;

  await context.route(origin + '/**', async (route: Route) => {
    const req = route.request();
    const url = new URL(req.url());
    const pathname = url.pathname;

    if (pathname === '/api/model-plan/status' && req.method() === 'GET') {
      if (mode === 'real-sidecar-status') {
        const configured = Boolean(process.env.EW_MIMI_CODEX_HOME && process.env.EW_MIMI_MODEL);
        const body = configured
          ? { configured: true, provider: 'openai', model: process.env.EW_MIMI_MODEL }
          : { configured: false, code: 'MODEL_PLAN_NOT_CONFIGURED' };
        await route.fulfill({ status: 200, contentType: 'application/json; charset=utf-8', body: JSON.stringify(body) });
        return;
      }
      const hasModels = url.searchParams.has('models');
      const body = hasModels
        ? { ok: true, defaultModel: 'gpt-6-luna', models: [{ model: 'gpt-6-luna', label: 'GPT-6 Luna (Protocol Verify)', supportsImages: true }] }
        : { configured: true, provider: 'openai', model: 'gpt-6-luna' };
      await route.fulfill({ status: 200, contentType: 'application/json; charset=utf-8', body: JSON.stringify(body) });
      return;
    }

    if (pathname === '/api/model-plan' && req.method() === 'POST') {
      const postText = req.postData() ?? '{}';
      const body = JSON.parse(postText) as {
        requestId: string;
        input: string;
        accepts?: string;
        editContext?: unknown;
        query?: 'allow' | 'only';
        water?: unknown;
        teleport?: unknown;
      };
      if (mode === 'real-sidecar-status') {
        await route.fulfill({
          status: 503,
          contentType: 'application/json; charset=utf-8',
          body: JSON.stringify({
            ok: false,
            requestId: body.requestId,
            code: 'MODEL_PLAN_NOT_CONFIGURED',
            message: '真实模型尚未配置。',
          }),
        });
        return;
      }

      const editNeg = body.accepts === 'structure-edit-v1';
      const format = editNeg ? { editContext: body.editContext as never } : body.accepts === 'structure-v1';
      const extra: Record<string, null> = {};
      if (editNeg) extra.edit = null;
      if (body.query === 'allow') extra.query = null;
      if (body.water !== undefined) extra.water = null;
      if (body.teleport !== undefined) extra.teleport = null;

      let selectedStruct: unknown = fixtures.well;
      let clarifyMsg: string | null = null;
      if (body.input.includes('自己到处跑') || body.input.includes('活马')) {
        clarifyMsg = '当前版本暂不支持生物自主奔跑或进食 AI 行为；需要我先生成一匹可触碰的静态体素小马，或可推动的木马道具吗？';
      } else if (body.input.includes('小马')) {
        selectedStruct = fixtures.pony;
      } else if (body.input.includes('长椅')) {
        selectedStruct = fixtures.bench;
      } else if (body.input.includes('石门') || body.input.includes('拱洞')) {
        selectedStruct = fixtures.gate;
      }

      const rawPayload = clarifyMsg
        ? { action: 'clarify', color: null, message: clarifyMsg, structure: null, ...extra }
        : { action: 'structure', color: null, message: null, structure: selectedStruct, ...extra };
      const rawOutput = JSON.stringify(rawPayload);
      const parsed = parseModelOutput(rawOutput, format, undefined, body.query, body.water as never, body.teleport as never);
      assert.ok(parsed, 'Protocol fixture must pass parseModelOutput');

      const replyBody = {
        ok: true,
        requestId: body.requestId,
        route: { kind: 'codex', provider: 'openai', model: 'gpt-6-luna', threadId: 'proto-thread', turnId: 'proto-' + body.requestId },
        result: parsed,
        rawOutput,
      };
      await sleep(140);
      const accept = req.headers()['accept'] ?? '';
      if (accept.includes('application/x-ndjson')) {
        const lines: string[] = [];
        if (!clarifyMsg && parsed.kind === 'structure') {
          const coarse = readLggCoarsePlan((selectedStruct as { plan: unknown }).plan);
          lines.push(JSON.stringify({ kind: 'coarse-plan', requestId: body.requestId, plan: coarse }));
        }
        lines.push(JSON.stringify({ kind: 'final', status: 200, body: replyBody }));
        await route.fulfill({
          status: 200,
          contentType: 'application/x-ndjson; charset=utf-8',
          body: lines.join('\n') + '\n',
        });
      } else {
        await route.fulfill({
          status: 200,
          contentType: 'application/json; charset=utf-8',
          body: JSON.stringify(replyBody),
        });
      }
      return;
    }

    if (pathname.split('/').some(part => part.startsWith('.'))) {
      await route.fulfill({ status: 404, body: '' });
      return;
    }
    const sdk = pathname.startsWith('/sdk/');
    const modules = pathname.startsWith('/modules/');
    const directory = sdk ? sdkRoot : modules ? modulesRoot : root;
    const localPath = sdk ? pathname.slice(5) : modules ? pathname.slice(9) : pathname.slice(1);
    const targetCandidate = resolve(directory, localPath || 'index.html');
    if (!existsSync(targetCandidate)) {
      await route.fulfill({ status: 404, body: '' });
      return;
    }
    const path = realpathSync(targetCandidate);
    if (path === mountsFile || path === serveFile || path.startsWith(privateDirectory + sep) ||
        !path.startsWith(realpathSync(directory) + sep) || !statSync(path).isFile()) {
      await route.fulfill({ status: 404, body: '' });
      return;
    }
    const extension = extname(path);
    const type = contentTypes[extension] ?? 'application/octet-stream';
    if (extension === '.html') {
      await route.fulfill({
        status: 200,
        contentType: type,
        body: readFileSync(path, 'utf8').replaceAll('@@IMPORTS@@', imports),
      });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: type,
      body: readFileSync(path),
    });
  });
}

async function runLocomotionAndShadowSequence(page: Page, prefix: string) {
  await page.waitForFunction(
    () => {
      const win = window as unknown as { elsewhereObservation?: { humanoid?: { partCount: number }; shadow?: { castShadow: boolean } } };
      return Boolean(win.elsewhereObservation?.humanoid && win.elsewhereObservation?.shadow);
    },
    undefined,
    { timeout: 35_000 },
  );
  await sleep(650);
  await page.screenshot({ path: join(outDir, `${prefix}-01-prairie-spawn-humanoid-shadow.png`) });

  const initialObs = await page.evaluate(() => {
    const win = window as unknown as {
      elsewhereObservation: {
        shadow: { castShadow: boolean; mapSize: number; cascadeCount: number; shadowDistance: number; contactShadowLength: number };
        humanoid: { partCount: number; grounded: boolean; locomotionState: string };
      };
    };
    return win.elsewhereObservation;
  });
  assert.equal(initialObs.shadow.castShadow, true);
  assert.equal(initialObs.shadow.mapSize, 2048);
  assert.equal(initialObs.humanoid.partCount, 14);
  assert.equal(initialObs.humanoid.grounded, true);

  const observedStates = new Set<string>([initialObs.humanoid.locomotionState]);
  await page.locator('#world').focus();
  await page.keyboard.down('KeyW');
  for (let i = 0; i < 18; i++) {
    await sleep(30);
    const st = await page.evaluate(() => {
      const win = window as unknown as { elsewhereObservation: { humanoid: { locomotionState: string } } };
      return win.elsewhereObservation.humanoid.locomotionState;
    });
    observedStates.add(st);
  }
  await page.keyboard.up('KeyW');
  await dragTurn(page, 120, -6);

  await page.keyboard.down('Space');
  await sleep(70);
  await page.keyboard.up('Space');
  let peakPlayerY = -999;
  for (let i = 0; i < 42; i++) {
    await sleep(22);
    const s = await page.evaluate(() => {
      const win = window as unknown as { elsewhereObservation: { player: { y: number }; humanoid: { locomotionState: string } } };
      return { y: win.elsewhereObservation.player.y, state: win.elsewhereObservation.humanoid.locomotionState };
    });
    if (s.y > peakPlayerY) peakPlayerY = s.y;
    observedStates.add(s.state);
    if (i === 8) {
      await page.screenshot({ path: join(outDir, `${prefix}-02-jump-airborne-shadow.png`) });
    }
  }
  await dragTurn(page, -120, 6);
  await sleep(350);

  return {
    shadow: initialObs.shadow,
    humanoidPartCount: initialObs.humanoid.partCount,
    peakPlayerY: Math.round(peakPlayerY * 1000) / 1000,
    observedLocomotionStates: [...observedStates],
  };
}

async function runOpenCreationAndPhysicsSequence(page: Page, prefix: string) {
  await submitFromOrdinaryUi(page, '生成一个小马');
  await page.screenshot({ path: join(outDir, `${prefix}-03-pony-created.png`) });
  await page.locator('#world').focus();
  await page.keyboard.down('KeyW');
  for (let i = 0; i < 45; i++) {
    await sleep(35);
    const blocked = await page.evaluate(() => {
      const win = window as unknown as { elsewhereP0Telemetry: () => { creationSamples: { t3Interaction?: { blockedBySolid?: boolean } }[] } };
      return Boolean(win.elsewhereP0Telemetry().creationSamples.at(-1)?.t3Interaction?.blockedBySolid);
    });
    if (blocked) break;
  }
  await page.keyboard.up('KeyW');
  await page.screenshot({ path: join(outDir, `${prefix}-04-pony-collision.png`) });
  await holdKey(page, 'KeyS', 420);

  await dragTurn(page, 392, 0, 16);
  await submitFromOrdinaryUi(page, '在我前方的空地放一张长椅');
  await page.screenshot({ path: join(outDir, `${prefix}-05-bench-created.png`) });
  await page.locator('#world').focus();
  await page.keyboard.down('KeyW');
  for (let i = 0; i < 65; i++) {
    await sleep(35);
    const disp = await page.evaluate(() => {
      const win = window as unknown as { elsewhereP0Telemetry: () => { creationSamples: { t3Interaction?: { pushedDisplacementMeters?: number } }[] } };
      return win.elsewhereP0Telemetry().creationSamples.at(-1)?.t3Interaction?.pushedDisplacementMeters ?? 0;
    });
    if (disp >= 0.18) break;
  }
  await page.keyboard.up('KeyW');
  await sleep(650);
  await holdKey(page, 'KeyS', 120);
  await page.screenshot({ path: join(outDir, `${prefix}-06-bench-pushed-settled.png`) });

  await dragTurn(page, 785, 0, 24);
  await submitFromOrdinaryUi(page, '造一座有拱洞、我能走过去的石门');
  await page.screenshot({ path: join(outDir, `${prefix}-07-stone-gate-created.png`) });
  await holdKey(page, 'KeyA', 360);
  await page.keyboard.down('KeyW');
  for (let i = 0; i < 50; i++) {
    await sleep(35);
    const hitPillar = await page.evaluate(() => {
      const win = window as unknown as { elsewhereObservation: { physicsInteraction: { lastMoveBlocked: boolean } } };
      return win.elsewhereObservation.physicsInteraction.lastMoveBlocked;
    });
    if (hitPillar) break;
  }
  await page.keyboard.up('KeyW');
  await holdKey(page, 'KeyS', 260);
  await holdKey(page, 'KeyD', 380);
  await holdKey(page, 'KeyW', 1750);
  await page.screenshot({ path: join(outDir, `${prefix}-08-stone-gate-walkthrough.png`) });

  await dragTurn(page, 392, 0, 16);
  await submitFromOrdinaryUi(page, '放一口带木顶棚的石头水井');
  await page.screenshot({ path: join(outDir, `${prefix}-09-unseen-well-created.png`) });
  await page.keyboard.down('KeyW');
  for (let i = 0; i < 55; i++) {
    await sleep(35);
    const blocked = await page.evaluate(() => {
      const win = window as unknown as { elsewhereP0Telemetry: () => { creationSamples: { t3Interaction?: { blockedBySolid?: boolean } }[] } };
      return Boolean(win.elsewhereP0Telemetry().creationSamples.at(-1)?.t3Interaction?.blockedBySolid);
    });
    if (blocked) break;
  }
  await page.keyboard.up('KeyW');
  await holdKey(page, 'KeyS', 300);

  await submitFromOrdinaryUi(page, '生成一匹会自己到处跑吃草的活马');
  await page.screenshot({ path: join(outDir, `${prefix}-10-clarification-honest.png`) });

  await page.locator('#world').focus();
  for (let seg = 0; seg < 36; seg++) {
    const p = await page.evaluate(() => {
      const win = window as unknown as { elsewhereObservation: { player: { x: number; z: number }; physicsInteraction: { lastMoveBlocked: boolean } } };
      return win.elsewhereObservation;
    });
    if (Math.abs(p.player.x) > 59.8 || Math.abs(p.player.z) > 59.8) break;
    if (p.physicsInteraction.lastMoveBlocked) {
      await holdKey(page, 'KeyD', 320);
    }
    await holdKey(page, 'KeyW', 520);
  }
  await submitFromOrdinaryUi(page, '放一张长椅');
  await page.screenshot({ path: join(outDir, `${prefix}-11-no-valid-placement.png`) });
}

async function main() {
  await mkdir(outDir, { recursive: true });
  await rm(videoScratch, { recursive: true, force: true });
  await mkdir(videoScratch, { recursive: true });

  const stageDir = await stageGame();
  const origin = 'http://' + '127.0.0.1:' + String(CANDIDATE_PORT);
  const protoOrigin = 'http://' + '127.0.0.1:' + String(PROTOCOL_VERIFY_PORT);

  let tcpBound = false;
  const server = await createStageServer(stageDir);
  try {
    await new Promise<void>((res, rej) => {
      server.once('error', rej);
      server.listen(CANDIDATE_PORT, '127.0.0.1', () => res());
    });
    tcpBound = true;
  } catch {
    tcpBound = false;
  }

  let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;

  try {
    browser = await chromium.launch({ channel: 'chrome', headless: false });
    const cdp = await browser.newBrowserCDPSession();
    const sysInfo = await cdp.send('SystemInfo.getInfo');
    const machineConditions = {
      platform: platform(),
      osRelease: release(),
      arch: arch(),
      cpuModel: cpus()[0]?.model ?? 'unknown',
      cpuCores: cpus().length,
      totalMemoryGiB: Math.round((totalmem() / (1024 ** 3)) * 10) / 10,
      chromeVersion: browser.version(),
      gpu: sysInfo.gpu,
      transportMode: tcpBound ? 'tcp-loopback' : 'cdp-pipe-stage-route',
    };

    const vidDir1 = join(videoScratch, 'candidate');
    await mkdir(vidDir1, { recursive: true });
    const context1 = await browser.newContext({
      viewport: { width: 1280, height: 720 },
      deviceScaleFactor: 1,
      recordVideo: { dir: vidDir1, size: { width: 1280, height: 720 } },
    });
    if (!tcpBound) {
      await mountInProcessStageRoute(context1, origin, stageDir, 'real-sidecar-status');
    }
    const page1 = await context1.newPage();
    let modelStatus: { configured?: boolean; model?: string; code?: string };
    if (tcpBound) {
      const statusResp = await page1.request.get(origin + '/api/model-plan/status');
      modelStatus = (await statusResp.json()) as { configured?: boolean; model?: string; code?: string };
    } else {
      const configured = Boolean(process.env.EW_MIMI_CODEX_HOME && process.env.EW_MIMI_MODEL);
      modelStatus = configured
        ? { configured: true, model: process.env.EW_MIMI_MODEL }
        : { configured: false, code: 'MODEL_PLAN_NOT_CONFIGURED' };
    }

    await page1.goto(origin + '/', { waitUntil: 'domcontentloaded' });
    const loco1 = await runLocomotionAndShadowSequence(page1, 'candidate-29349');

    if (modelStatus?.configured === true && tcpBound) {
      await runOpenCreationAndPhysicsSequence(page1, 'candidate-29349-live');
    } else {
      await submitFromOrdinaryUi(page1, '生成一个小马');
      await page1.screenshot({ path: join(outDir, 'candidate-29349-03-codex-unconfigured-honest.png') });

      await page1.locator('#command-route').selectOption('local');
      await submitFromOrdinaryUi(page1, '造一间小屋');
      await page1.screenshot({ path: join(outDir, 'candidate-29349-04-local-house-built-shadow.png') });

      await holdKey(page1, 'KeyA', 420);
      await holdKey(page1, 'KeyW', 1100);
      await page1.screenshot({ path: join(outDir, 'candidate-29349-05-wall-blocked.png') });
      await holdKey(page1, 'KeyS', 280);
      await holdKey(page1, 'KeyD', 420);
      await holdKey(page1, 'KeyW', 1100);
      await page1.screenshot({ path: join(outDir, 'candidate-29349-06-doorway-inside-house.png') });

      await submitFromOrdinaryUi(page1, '给刚才那间再加一层');
      await submitFromOrdinaryUi(page1, '把门刷成蓝色');
      await page1.screenshot({ path: join(outDir, 'candidate-29349-07-house-two-floors-blue-door.png') });
    }

    await sleep(1400);
    const telemetry1 = await readTelemetry(page1);
    const videoFile1 = await page1.video()?.path();
    await context1.close();
    const finalVideoPath1 = join(outDir, 'continuous-p0-candidate-29349.webm');
    if (videoFile1) await rename(videoFile1, finalVideoPath1);

    let openCreationBrowserPhysicsRun: unknown = null;
    if (!(modelStatus?.configured === true && tcpBound)) {
      const vidDir2 = join(videoScratch, 'open-loop');
      await mkdir(vidDir2, { recursive: true });
      const context2 = await browser.newContext({
        viewport: { width: 1280, height: 720 },
        deviceScaleFactor: 1,
        recordVideo: { dir: vidDir2, size: { width: 1280, height: 720 } },
      });
      await mountInProcessStageRoute(context2, protoOrigin, stageDir, 'protocol-verify');
      const page2 = await context2.newPage();
      await page2.goto(protoOrigin + '/', { waitUntil: 'domcontentloaded' });
      const loco2 = await runLocomotionAndShadowSequence(page2, 'open-loop');
      await runOpenCreationAndPhysicsSequence(page2, 'open-loop');
      await sleep(1400);
      const telemetry2 = await readTelemetry(page2);
      const videoFile2 = await page2.video()?.path();
      await context2.close();
      const finalVideoPath2 = join(outDir, 'continuous-p0-open-creation-physics.webm');
      if (videoFile2) await rename(videoFile2, finalVideoPath2);
      openCreationBrowserPhysicsRun = {
        mode: 'ndjson-protocol-stage-verification',
        disclosure: '沙盒内未继承 EW_MIMI_CODEX_HOME 凭证且沙盒网络隔离，本段使用与 29349 完全一致的 stage 产物在真实有头 Chrome WebGPU 中经普通 #command 输入框验证开放式造物（小马/可推长椅/可穿行石拱门/木棚石水井/自主行为澄清/世界边缘无落点拒绝）与真实 Rapier 物理交互；不代替真实 gpt-6-luna 签收。',
        videoPath: finalVideoPath2,
        locomotionAndShadow: loco2,
        telemetry: telemetry2,
      };
    }

    await rm(videoScratch, { recursive: true, force: true });

    const report = {
      generatedAtIso: new Date().toISOString(),
      candidatePort: CANDIDATE_PORT,
      candidateUrl: origin + '/',
      stageDir,
      codexSidecarStatusInSandbox: modelStatus,
      machineConditions,
      percentileNote: '当前为开发自测小样本原始数据，不宣称 p95/p99 分位数已在大样本下收敛稳定。',
      candidate29349Run: {
        videoPath: finalVideoPath1,
        locomotionAndShadow: loco1,
        telemetry: telemetry1,
      },
      ...(openCreationBrowserPhysicsRun ? { openCreationBrowserPhysicsRun } : {}),
    };
    const outJson = join(outDir, 'p0-minimal-loop-telemetry.json');
    await writeFile(outJson, JSON.stringify(report, null, 2) + '\n', 'utf8');
    console.log(JSON.stringify({
      ok: true,
      transportMode: machineConditions.transportMode,
      outJson,
      finalVideoPath1,
      frameStats29349: telemetry1.frameStats,
      hasOpenCreationPhysicsRun: Boolean(openCreationBrowserPhysicsRun),
    }));
  } finally {
    await browser?.close();
    if (tcpBound) await new Promise<void>(res => server.close(() => res()));
  }
}

await main();
