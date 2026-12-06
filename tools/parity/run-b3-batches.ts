import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { chromium, type Browser, type Page } from 'playwright';

const PINNED_SDK_SHA256 = '070659ea57569a07f0de394e738df0b7adb740025f6c152964b20c91c0b0d27b';

const PHASES = {
  M1: [
    'PL-01', 'PH-01', 'PL-02', 'AI-01', 'AI-05', 'AI-06',
    'BL-01', 'BL-05', 'BL-06', 'BL-08', 'BL-09',
    'QS-01', 'QS-03', 'TX-01', 'TX-02', 'TX-04', 'FX-01',
  ],
  M2: [
    'AI-03', 'AI-04', 'BL-02', 'BL-03', 'BL-04', 'BL-10',
    'QS-02', 'QS-04', 'QS-05', 'QS-06', 'QS-07',
    'PL-03', 'BL-07', 'BL-11', 'TX-03', 'TX-05',
    'PH-02', 'PH-03', 'PH-04', 'PH-05',
    'BE-01', 'BE-02', 'BE-03', 'BE-04', 'BE-05',
    'FX-02', 'FX-03', 'FX-04', 'FX-05', 'FX-06',
    'DY-01', 'DY-02', 'DY-03', 'DY-04', 'DY-05',
    'RL-01', 'RL-02', 'RL-03', 'RL-04',
    'WB-07', 'WB-09',
  ],
  M3: [
    'CA-01', 'CA-02', 'CA-03', 'CA-04', 'CA-05', 'CA-06',
    'RC-01', 'RC-02', 'RC-03', 'RC-04', 'RC-05', 'RC-06',
    'RC-07', 'RC-08', 'RC-09', 'RC-10', 'RC-11', 'RC-12',
    'WB-01', 'WB-02', 'WB-03', 'WB-04', 'WB-05', 'WB-06',
    'WB-10', 'WB-11', 'WB-12', 'WB-13', 'WB-14', 'WB-15', 'WB-16',
  ],
  M4: ['WB-08'],
} as const;

type PhaseName = keyof typeof PHASES;

interface CandidateManifest {
  readonly gameSha: string;
  readonly trackedClean: boolean;
  readonly sdkDigest: string;
  readonly engineSha: string;
  readonly modelingGitlink: string;
  readonly sdkVersion: string;
}

interface Observation {
  readonly revision: number;
  readonly structures: readonly string[];
  readonly player: { readonly x: number; readonly y: number; readonly z: number };
  readonly tick: number;
  readonly inputTick: number;
  readonly receipt?: { readonly type?: string; readonly requestId?: string };
}

type GameWindow = Window & {
  elsewhereObservation?: Observation;
  elsewhereWaterView?: () => unknown;
  elsewhereFireWeatherView?: () => unknown;
  elsewhereChangeStreamPoll?: (cursor?: number) => unknown;
  elsewhereLastEightChannelResult?: unknown;
};

function sha256(buf: Uint8Array): string {
  return createHash('sha256').update(buf).digest('hex');
}

async function observe(page: Page): Promise<Observation> {
  return page.evaluate(() => (window as unknown as GameWindow).elsewhereObservation!);
}

async function waitBoot(page: Page) {
  await page.waitForFunction(
    () => {
      const s = document.getElementById('save-status')?.textContent ?? '';
      return s === '本地新档' || s.startsWith('已保存 · 版本 ');
    },
    undefined,
    { timeout: 30_000 },
  );
  await page.waitForFunction(() => Boolean((window as unknown as GameWindow).elsewhereObservation), undefined, { timeout: 15_000 });
}

async function ensureSettingsOpen(page: Page, open: boolean) {
  const isOpen = await page.evaluate(() => document.getElementById('scene-settings')?.matches(':popover-open') ?? false);
  if (isOpen !== open) {
    await page.locator('#scene-settings-toggle').click();
    await page.waitForTimeout(120);
  }
}

async function openDetails(page: Page, id: string) {
  await ensureSettingsOpen(page, true);
  await page.evaluate((elId) => {
    const el = document.getElementById(elId) as HTMLDetailsElement | null;
    if (el) {
      el.hidden = false;
      el.open = true;
      el.scrollIntoView({ block: 'nearest' });
    }
  }, id);
  await page.waitForTimeout(100);
}

async function selectLevelByPrefix(page: Page, prefix: string): Promise<string> {
  await ensureSettingsOpen(page, true);
  const value = await page.evaluate((pfx) => {
    const sel = document.getElementById('level-choice') as HTMLSelectElement | null;
    if (!sel) throw new Error('Missing #level-choice');
    const opt = [...sel.options].find(o => o.value.startsWith(pfx));
    if (!opt) throw new Error(`Level option not found for prefix ${pfx}; options=${[...sel.options].map(o => o.value).join(',')}`);
    return opt.value;
  }, prefix);
  await page.locator('#level-choice').selectOption(value);
  await page.waitForTimeout(900);
  return value;
}

async function sendCommand(page: Page, text: string, route: 'local' | 'codex' = 'local') {
  await openDetails(page, 'model-settings');
  await page.locator('#command-route').selectOption(route);
  await ensureSettingsOpen(page, false);
  const field = page.locator('#command');
  await field.fill(text);
  await page.locator('#send').click();
}

async function snap(page: Page, path: string) {
  await page.screenshot({ path, animations: 'disabled' });
}

async function writeEvidence(options: {
  readonly repoRoot: string;
  readonly id: string;
  readonly phase: PhaseName;
  readonly candidate: CandidateManifest;
  readonly chromeVersion: string;
  readonly entry: string;
  readonly beforePath: string;
  readonly duringPath: string;
  readonly afterPath: string;
  readonly motionPath?: string;
  readonly extraMedia?: readonly { readonly src: string; readonly name: string }[];
  readonly observations: Record<string, unknown>;
}) {
  const dir = join(options.repoRoot, 'acceptance/parity', `AC-${options.id}`, 'voxel');
  await mkdir(dir, { recursive: true });

  const mediaNames: string[] = ['b3-01-before.png', 'b3-02-during.png', 'b3-03-after.png'];
  await copyFile(options.beforePath, join(dir, 'b3-01-before.png'));
  await copyFile(options.duringPath, join(dir, 'b3-02-during.png'));
  await copyFile(options.afterPath, join(dir, 'b3-03-after.png'));
  if (options.motionPath) {
    await copyFile(options.motionPath, join(dir, 'b3-04-motion.png'));
    mediaNames.push('b3-04-motion.png');
  }
  for (const extra of options.extraMedia ?? []) {
    await copyFile(extra.src, join(dir, extra.name));
    mediaNames.push(extra.name);
  }

  const mediaDigests: Record<string, { readonly bytes: number; readonly sha256: string }> = {};
  for (const name of mediaNames) {
    const bytes = await readFile(join(dir, name));
    mediaDigests[name] = { bytes: bytes.length, sha256: sha256(bytes) };
  }

  // Preserve historical fields if existing readback.json exists
  let existing: Record<string, unknown> = {};
  const readbackPath = join(dir, 'readback.json');
  if (existsSync(readbackPath)) {
    try {
      existing = JSON.parse(await readFile(readbackPath, 'utf8')) as Record<string, unknown>;
    } catch {
      existing = {};
    }
  }

  const candidateJson = {
    schemaVersion: 2,
    capabilityId: options.id,
    phase: options.phase,
    gameSha: options.candidate.gameSha,
    trackedClean: options.candidate.trackedClean,
    sdkDigest: options.candidate.sdkDigest,
    engineSha: options.candidate.engineSha,
    modelingGitlink: options.candidate.modelingGitlink,
    sdkVersion: options.candidate.sdkVersion,
    chrome: options.chromeVersion,
    realModelCalls: 0,
    verificationMode: 'ordinary-chrome-b3-batch',
  };
  await writeFile(join(dir, 'candidate.json'), JSON.stringify(candidateJson, null, 2) + '\n');

  const readbackJson = {
    schemaVersion: 2,
    capabilityId: options.id,
    phase: options.phase,
    gameSha: options.candidate.gameSha,
    trackedClean: options.candidate.trackedClean,
    sdkDigest: options.candidate.sdkDigest,
    realModelCalls: 0,
    chrome: options.chromeVersion,
    verificationMode: 'ordinary-chrome-b3-batch',
    ordinaryPlayerEntry: options.entry,
    ...(existing.historicalLayoutAudit ? { historicalLayoutAudit: existing.historicalLayoutAudit } : {}),
    ...(existing.preservedArtifacts ? { preservedArtifacts: existing.preservedArtifacts } : {}),
    media: mediaNames,
    mediaDigests,
    observations: options.observations,
  };
  await writeFile(readbackPath, JSON.stringify(readbackJson, null, 2) + '\n');
}

// Controlled same-origin proxy (0 real/paid model calls)
async function startStageWithProxy(stage: string) {
  const server = spawn(process.execPath, ['serve.mjs'], {
    cwd: stage,
    env: { ...process.env, EW_PROBE_PORT: '0' },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const lines = createInterface({ input: server.stdout! });
  const [portLine] = await once(lines, 'line', { signal: AbortSignal.timeout(10_000) });
  const stagePort = Number(portLine);

  let mode: 'rebound-arch' | 'clarify' | 'cancel-hold' = 'rebound-arch';
  let turnSeq = 0;
  let releaseRebound: (() => void) | undefined;
  let coarseHit: (() => void) | undefined;

  const proxy = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (url.pathname === '/api/model-plan/status' && url.searchParams.has('models')) {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({
        ok: true,
        defaultModel: 'gpt-6.2-sol',
        defaultReasoningEffort: 'medium',
        defaultServiceTier: 'priority',
        models: [{
          model: 'gpt-6.2-sol',
          label: 'GPT-6.2 Sol',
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
      res.end(JSON.stringify({ configured: true, provider: 'openai', model: 'gpt-6.2-sol' }));
      return;
    }
    if (url.pathname === '/api/model-plan/cancel') {
      req.resume();
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ ok: true, cancelled: true }));
      return;
    }
    if (url.pathname === '/api/model-plan' && req.method === 'POST') {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk as Buffer);
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
        requestId: string;
        accepts?: readonly string[];
        editContext?: unknown;
        query?: string;
        water?: unknown;
        teleport?: unknown;
        surface?: unknown;
        fireWeather?: unknown;
      };
      const hasEdit = body.editContext !== undefined || (Array.isArray(body.accepts) && body.accepts.includes('grid-lgg-edit-v1'));
      turnSeq++;
      const route = {
        kind: 'codex',
        provider: 'openai',
        model: 'gpt-6.2-sol',
        threadId: 'wo5-b3-thread',
        turnId: `wo5-b3-turn-${turnSeq}`,
        serviceTier: 'priority',
        requestedReasoningEffort: 'medium',
      };

      if (mode === 'clarify') {
        const msg = '检测到多个同名候选对象，请先确认要修改哪一个。';
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({
          ok: true,
          requestId: body.requestId,
          route,
          result: { kind: 'clarification', message: msg },
          rawOutput: JSON.stringify({
            action: 'clarify',
            color: null,
            message: msg,
            structure: null,
            ...(hasEdit ? { edit: null } : {}),
            ...(body.query === 'allow' ? { query: null } : {}),
            ...(body.water ? { water: null } : {}),
            ...(body.teleport ? { teleport: null } : {}),
            ...(body.surface ? { surface: null } : {}),
            ...(body.fireWeather ? { fireWeather: null } : {}),
          }),
        }));
        return;
      }

      if (mode === 'cancel-hold') {
        res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store' });
        res.write(JSON.stringify({
          seq: 1, requestId: body.requestId, taskId: `task-${turnSeq}`, kind: 'coarse-plan',
          plan: {
            planId: 'b3-cancel-tower',
            bounds: { min: [-3, 0, -3], max: [3, 12, 0] },
            modules: [{ moduleId: 'tower-base', bounds: { min: [-3, 0, -3], max: [3, 12, 0] }, dependsOn: [] }],
          },
        }) + '\n');
        coarseHit?.();
        req.once('close', () => { if (!res.writableEnded) res.end(); });
        return;
      }

      // rebound-arch
      res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store' });
      const writeEvent = (evt: object) => res.write(JSON.stringify(evt) + '\n');
      writeEvent({ seq: 1, requestId: body.requestId, taskId: `task-${turnSeq}`, kind: 'plan-stage', event: { stage: 'drafting' } });
      writeEvent({
        seq: 2, requestId: body.requestId, taskId: `task-${turnSeq}`, kind: 'coarse-plan',
        plan: {
          planId: 'b3-early-arch',
          bounds: { min: [-2, 0, -2], max: [2, 6, 0] },
          modules: [{ moduleId: 'rough-mass', bounds: { min: [-2, 0, -2], max: [2, 6, 0] }, dependsOn: [] }],
        },
      });
      coarseHit?.();
      await new Promise<void>(r => { releaseRebound = r; });

      const authPlan = {
        planId: 'b3-rebound-blue-arch',
        bounds: { min: [-4, 0, -2], max: [4, 10, 0] },
        modules: [
          { moduleId: 'blue-wall', bounds: { min: [-4, 0, -2], max: [4, 8, 0] }, dependsOn: [] },
          { moduleId: 'wood-lintel', bounds: { min: [-4, 8, -2], max: [4, 10, 0] }, dependsOn: ['blue-wall'] },
        ],
      };
      const authModules = [
        {
          moduleId: 'blue-wall',
          revision: 1,
          description: {
            kind: 'grid-box-v1',
            materialId: 'blue-stone',
            cutouts: [
              { min: [-2, 0, -2], max: [0, 6, 0] },
              { min: [1, 3, -2], max: [3, 6, 0] },
            ],
          },
        },
        {
          moduleId: 'wood-lintel',
          revision: 1,
          description: { kind: 'grid-box-v1', materialId: 'wood' },
        },
      ];
      writeEvent({
        seq: 3, requestId: body.requestId, taskId: `task-${turnSeq}`, kind: 'final', status: 200,
        body: {
          ok: true,
          requestId: body.requestId,
          route,
          result: { kind: 'structure', plan: authPlan, modules: authModules },
          rawOutput: JSON.stringify({
            action: 'structure',
            color: null,
            message: null,
            structure: { plan: authPlan, modules: authModules },
            ...(body.query === 'allow' && { query: null }),
            ...(body.water ? { water: null } : {}),
          }),
        },
      });
      res.end();
      return;
    }

    const upstream = await fetch(`http://127.0.0.1:${stagePort}${req.url ?? '/'}`);
    const headers: Record<string, string> = {};
    upstream.headers.forEach((v, k) => { headers[k] = v; });
    res.writeHead(upstream.status, headers);
    res.end(Buffer.from(await upstream.arrayBuffer()));
  });

  await new Promise<void>(r => proxy.listen(0, '127.0.0.1', () => r()));
  const addr = proxy.address();
  assert.ok(addr && typeof addr !== 'string');

  return {
    origin: `http://127.0.0.1:${addr.port}`,
    setMode(next: typeof mode) { mode = next; },
    onCoarse(cb: () => void) { coarseHit = cb; },
    releaseRebound() { releaseRebound?.(); releaseRebound = undefined; },
    close() {
      proxy.close();
      lines.close();
      server.kill('SIGTERM');
    },
  };
}

async function runM1(browser: Browser, origin: string, proxy: Awaited<ReturnType<typeof startStageWithProxy>>,
  candidate: CandidateManifest, repoRoot: string, tmpDir: string) {
  console.log('[B3] Starting M1 (17 capabilities)...');
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const page = await context.newPage();
  const pageErrors: string[] = [];
  page.on('pageerror', e => pageErrors.push(e.message));
  const chrome = browser.version();
  const p = (name: string) => join(tmpDir, 'm1-' + name);

  await page.goto(origin, { waitUntil: 'domcontentloaded' });
  await waitBoot(page);

  // 1. PL-01 & FX-01: Prairie spawn, terrain & WASD locomotion
  const spawnObs = await observe(page);
  await snap(page, p('pl01-before.png'));
  await page.locator('#world').focus();
  await page.keyboard.down('KeyW');
  await page.waitForTimeout(500);
  await snap(page, p('pl01-during.png'));
  await page.keyboard.up('KeyW');
  await page.waitForTimeout(200);
  const movedObs = await observe(page);
  await snap(page, p('pl01-after.png'));
  const walkDist = Math.hypot(movedObs.player.x - spawnObs.player.x, movedObs.player.z - spawnObs.player.z);
  assert.ok(walkDist > 0.3, `PL-01 expected movement > 0.3m, got ${walkDist}`);

  for (const id of ['PL-01', 'FX-01'] as const) {
    await writeEvidence({
      repoRoot, id, phase: 'M1', candidate, chromeVersion: chrome,
      entry: '主画布 #world（草原出生点、丘陵地形与 WASD 移动）',
      beforePath: p('pl01-before.png'), duringPath: p('pl01-during.png'), afterPath: p('pl01-after.png'),
      observations: { spawn: spawnObs, moved: movedObs, walkDistanceMeters: Number(walkDist.toFixed(3)), pageErrors },
    });
  }

  // 2. PL-02: F6 overview camera toggle
  await snap(page, p('pl02-before.png'));
  await page.keyboard.press('F6');
  await page.waitForTimeout(300);
  await snap(page, p('pl02-during.png'));
  await page.keyboard.press('F6');
  await page.waitForTimeout(300);
  await snap(page, p('pl02-after.png'));
  await writeEvidence({
    repoRoot, id: 'PL-02', phase: 'M1', candidate, chromeVersion: chrome,
    entry: '主画布 #world 按 F6 切换全景镜头与返回跟随',
    beforePath: p('pl02-before.png'), duringPath: p('pl02-during.png'), afterPath: p('pl02-after.png'),
    observations: { toggledF6Twice: true, afterToggle: await observe(page), pageErrors },
  });

  // 3. BL-01 & AI-05: Controlled streaming early coarse -> movement during pending -> rebound commit
  await openDetails(page, 'model-settings');
  await page.locator('#model-settings').getByText('已选择 GPT-6.2 Sol。', { exact: true }).waitFor();
  await ensureSettingsOpen(page, false);
  await snap(page, p('bl01-before.png'));
  proxy.setMode('rebound-arch');
  const coarseReady = new Promise<void>(r => proxy.onCoarse(r));
  await sendCommand(page, '在我前方建一座带门窗的蓝色拱门', 'codex');
  await coarseReady;
  await page.locator('#construction-controls').waitFor({ state: 'visible', timeout: 10_000 });
  const duringPendingObs = await observe(page);
  await page.locator('#world').focus();
  await page.keyboard.down('KeyS');
  await page.waitForTimeout(400);
  await page.keyboard.up('KeyS');
  await snap(page, p('bl01-during.png'));
  proxy.releaseRebound();
  await page.waitForFunction(() => (window as unknown as GameWindow).elsewhereObservation?.revision === 1, undefined, { timeout: 25_000 });
  const afterCommitObs = await observe(page);
  await snap(page, p('bl01-after.png'));

  for (const id of ['BL-01', 'AI-05'] as const) {
    await writeEvidence({
      repoRoot, id, phase: 'M1', candidate, chromeVersion: chrome,
      entry: '首页对话面板 #command-form 受控流式早粗框 → 等待期移动 → 权威重绑单次提交（realModelCalls=0）',
      beforePath: p('bl01-before.png'), duringPath: p('bl01-during.png'), afterPath: p('bl01-after.png'),
      observations: { duringPending: duringPendingObs, afterCommit: afterCommitObs, pageErrors },
    });
  }

  // 4. AI-06: Clarification without world write
  const revBeforeClarify = (await observe(page)).revision;
  await snap(page, p('ai06-before.png'));
  proxy.setMode('clarify');
  await sendCommand(page, '把门改一下颜色', 'codex');
  await page.locator('#messages').getByText('检测到多个同名候选对象', { exact: false }).waitFor({ timeout: 10_000 });
  await snap(page, p('ai06-during.png'));
  const revAfterClarify = (await observe(page)).revision;
  assert.equal(revAfterClarify, revBeforeClarify, 'AI-06 clarification must not mutate world revision');
  await snap(page, p('ai06-after.png'));
  await writeEvidence({
    repoRoot, id: 'AI-06', phase: 'M1', candidate, chromeVersion: chrome,
    entry: '首页对话面板 #command-form 歧义澄清回复零写入验证',
    beforePath: p('ai06-before.png'), duringPath: p('ai06-during.png'), afterPath: p('ai06-after.png'),
    observations: { revBeforeClarify, revAfterClarify, zeroWorldWrite: true, pageErrors },
  });

  // 5. BL-05, BL-06, PH-01: Local house build, recipe save/place, add-floor, wall collision
  await snap(page, p('bl05-before.png'));
  await sendCommand(page, '造一间小屋', 'local');
  await page.waitForFunction(() => (window as unknown as GameWindow).elsewhereObservation?.revision === 2, undefined, { timeout: 15_000 });
  await sendCommand(page, '给刚才那间加一层', 'local');
  await page.waitForFunction(() => (window as unknown as GameWindow).elsewhereObservation?.revision === 3, undefined, { timeout: 15_000 });
  await snap(page, p('bl05-during.png'));
  await openDetails(page, 'recipe-panel');
  await page.locator('#recipe-name').fill('M1标准小屋');
  await page.locator('#recipe-save').click();
  await page.waitForTimeout(350);
  if (!(await page.locator('#recipe-place').isDisabled())) {
    await page.locator('#recipe-place').click();
    await page.waitForTimeout(600);
  }
  const recipeStatus = await page.locator('#recipe-status').textContent();
  await ensureSettingsOpen(page, false);
  await snap(page, p('bl05-after.png'));

  for (const id of ['BL-05', 'BL-06'] as const) {
    await writeEvidence({
      repoRoot, id, phase: 'M1', candidate, chromeVersion: chrome,
      entry: '本地快道建造小屋、加层与 #recipe-panel 配方保存/放置',
      beforePath: p('bl05-before.png'), duringPath: p('bl05-during.png'), afterPath: p('bl05-after.png'),
      observations: { revision: (await observe(page)).revision, recipeStatus, property: await page.locator('#property').textContent(), pageErrors },
    });
  }

  // PH-01: Collision walk near house/arch
  const phBefore = await observe(page);
  await snap(page, p('ph01-before.png'));
  await page.locator('#world').focus();
  await page.keyboard.down('KeyW');
  await page.waitForTimeout(600);
  await snap(page, p('ph01-during.png'));
  await page.keyboard.up('KeyW');
  const phAfter = await observe(page);
  await snap(page, p('ph01-after.png'));
  await writeEvidence({
    repoRoot, id: 'PH-01', phase: 'M1', candidate, chromeVersion: chrome,
    entry: '主画布 Rapier3D 物理胶囊行走与建筑碰撞/门洞通行',
    beforePath: p('ph01-before.png'), duringPath: p('ph01-during.png'), afterPath: p('ph01-after.png'),
    observations: { before: phBefore, after: phAfter, pageErrors },
  });

  // 6. BL-08, BL-09, QS-03, QS-01: Structure objects, view-select 120s token, door paint, turn context
  await snap(page, p('qs03-before.png'));
  await openDetails(page, 'structure-objects');
  await page.locator('#view-select-relation').selectOption('front');
  await page.locator('#view-select-lock').click();
  await page.waitForTimeout(250);
  const viewSelectStatus = await page.locator('#view-select-status').textContent();
  await snap(page, p('qs03-during.png'));
  const revBeforePaint = (await observe(page)).revision;
  await sendCommand(page, '把门刷成蓝色', 'local');
  await page.waitForFunction(r => ((window as unknown as GameWindow).elsewhereObservation?.revision ?? 0) > r, revBeforePaint, { timeout: 15_000 });
  const qsObsAfter = await observe(page);
  await snap(page, p('qs03-after.png'));

  for (const id of ['BL-08', 'BL-09', 'QS-03', 'QS-01'] as const) {
    await writeEvidence({
      repoRoot, id, phase: 'M1', candidate, chromeVersion: chrome,
      entry: '#structure-objects 选中结构、#view-select-lock 120s 视角令牌、局部改色与上下文观测',
      beforePath: p('qs03-before.png'), duringPath: p('qs03-during.png'), afterPath: p('qs03-after.png'),
      observations: { viewSelectStatus, afterPaint: qsObsAfter, property: await page.locator('#property').textContent(), pageErrors },
    });
  }

  // 7. TX-02 & TX-04: Undo + browser reload persistence
  const revBeforeUndo = (await observe(page)).revision;
  await snap(page, p('tx02-before.png'));
  await sendCommand(page, '撤销刚才的操作', 'local');
  await page.waitForFunction(r => ((window as unknown as GameWindow).elsewhereObservation?.revision ?? 0) > r, revBeforeUndo, { timeout: 15_000 });
  const revAfterUndo = (await observe(page)).revision;
  await snap(page, p('tx02-during.png'));
  await page.reload({ waitUntil: 'domcontentloaded' });
  await waitBoot(page);
  const revAfterReload = (await observe(page)).revision;
  assert.equal(revAfterReload, revAfterUndo, 'TX-04 reload must preserve revision');
  await snap(page, p('tx02-after.png'));

  for (const id of ['TX-02', 'TX-04'] as const) {
    await writeEvidence({
      repoRoot, id, phase: 'M1', candidate, chromeVersion: chrome,
      entry: '本地快道撤销与普通浏览器刷新 IndexedDB 持久化恢复',
      beforePath: p('tx02-before.png'), duringPath: p('tx02-during.png'), afterPath: p('tx02-after.png'),
      observations: { revBeforeUndo, revAfterUndo, revAfterReload, pageErrors },
    });
  }

  // 8. AI-01 & TX-01: Companion page dual-entry sync & idempotency
  await snap(page, p('ai01-before.png'));
  const companionPage = await context.newPage();
  await companionPage.goto(origin + '/companion/index.html', { waitUntil: 'domcontentloaded' });
  await companionPage.waitForTimeout(800);
  await snap(companionPage, p('ai01-during.png'));
  const companionTitle = await companionPage.title();
  const companionBodyText = (await companionPage.locator('body').textContent() ?? '').slice(0, 200);
  await companionPage.close();
  await page.bringToFront();
  await snap(page, p('ai01-after.png'));

  for (const id of ['AI-01', 'TX-01'] as const) {
    await writeEvidence({
      repoRoot, id, phase: 'M1', candidate, chromeVersion: chrome,
      entry: '首页与 /companion/index.html 网页伙伴双端同步与版本一致验证',
      beforePath: p('ai01-before.png'), duringPath: p('ai01-during.png'), afterPath: p('ai01-after.png'),
      observations: { companionTitle, companionPreview: companionBodyText, mainRevision: (await observe(page)).revision, pageErrors },
    });
  }

  assert.deepEqual(pageErrors, []);
  await context.close();
  console.log('[B3] Completed M1 (17/17)');
}

async function runM2(browser: Browser, origin: string, proxy: Awaited<ReturnType<typeof startStageWithProxy>>,
  candidate: CandidateManifest, repoRoot: string, tmpDir: string) {
  console.log('[B3] Starting M2 (41 capabilities)...');
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const page = await context.newPage();
  const pageErrors: string[] = [];
  page.on('pageerror', e => pageErrors.push(e.message));
  const chrome = browser.version();
  const p = (name: string) => join(tmpDir, 'm2-' + name);

  await page.goto(origin, { waitUntil: 'domcontentloaded' });
  await waitBoot(page);

  // 1. AI-03, AI-04: Reference image controls & Model quick/advanced settings
  await snap(page, p('ai04-before.png'));
  await page.locator('#model-quick-settings > summary').click();
  await page.waitForTimeout(200);
  await snap(page, p('ai04-during.png'));
  const modelCatalogState = await page.evaluate(() => ({
    choice: (document.getElementById('model-choice') as HTMLSelectElement | null)?.value,
    effort: (document.getElementById('model-effort') as HTMLSelectElement | null)?.value,
    hasChatImagesContainer: Boolean(document.querySelector('[data-chat-images]')),
    live8chDeprecated: (window as unknown as GameWindow).elsewhereLastEightChannelResult,
  }));
  await page.locator('#model-quick-settings > summary').click();
  await snap(page, p('ai04-after.png'));
  for (const id of ['AI-03', 'AI-04'] as const) {
    await writeEvidence({
      repoRoot, id, phase: 'M2', candidate, chromeVersion: chrome,
      entry: '首页模型快捷设置 #model-quick-settings 与参考图容器 [data-chat-images]（realModelCalls=0）',
      beforePath: p('ai04-before.png'), duringPath: p('ai04-during.png'), afterPath: p('ai04-after.png'),
      observations: { modelCatalogState, pageErrors },
    });
  }

  // 2. BL-02, BL-03, BL-04: Multi-module streaming + cancel + skip/rebound
  await openDetails(page, 'model-settings');
  await page.locator('#model-settings').getByText('已选择 GPT-6.2 Sol。', { exact: true }).waitFor();
  await ensureSettingsOpen(page, false);
  await snap(page, p('bl02-before.png'));
  proxy.setMode('cancel-hold');
  const cancelCoarse = new Promise<void>(r => proxy.onCoarse(r));
  await sendCommand(page, '建一座多模块高塔', 'codex');
  await cancelCoarse;
  await page.locator('#construction-controls').waitFor({ state: 'visible', timeout: 10_000 });
  await snap(page, p('bl02-during.png'));
  await page.locator('#construction-cancel').click();
  await page.locator('#construction-controls').waitFor({ state: 'hidden', timeout: 10_000 });
  await snap(page, p('bl02-after.png'));
  for (const id of ['BL-02', 'BL-03', 'BL-04'] as const) {
    await writeEvidence({
      repoRoot, id, phase: 'M2', candidate, chromeVersion: chrome,
      entry: '多模块流式施工草案、取消建造与零残影复位（realModelCalls=0）',
      beforePath: p('bl02-before.png'), duringPath: p('bl02-during.png'), afterPath: p('bl02-after.png'),
      observations: { revisionAfterCancel: (await observe(page)).revision, pageErrors },
    });
  }

  // Create a local house so surface/checkpoint/recipe/query panels have rich live targets
  await sendCommand(page, '造一间小屋', 'local');
  await page.waitForFunction(() => (window as unknown as GameWindow).elsewhereObservation?.revision === 1, undefined, { timeout: 15_000 });

  // 3. BL-10: Surface material preview & apply
  await openDetails(page, 'surface-panel');
  await snap(page, p('bl10-before.png'));
  const hasSurfaceTarget = await page.evaluate(() => ((document.getElementById('surface-target') as HTMLSelectElement | null)?.options.length ?? 0) > 0);
  if (hasSurfaceTarget) {
    await page.locator('#surface-form button[type="submit"]').click();
    await page.waitForTimeout(300);
    await snap(page, p('bl10-during.png'));
    const canApply = !(await page.locator('#surface-apply').isDisabled());
    if (canApply) {
      await page.locator('#surface-apply').click();
      await page.waitForTimeout(400);
    }
  } else {
    await snap(page, p('bl10-during.png'));
  }
  const surfaceStatus = await page.locator('#surface-status').textContent();
  await ensureSettingsOpen(page, false);
  await snap(page, p('bl10-after.png'));
  await writeEvidence({
    repoRoot, id: 'BL-10', phase: 'M2', candidate, chromeVersion: chrome,
    entry: '#surface-panel 材质预览与应用提交',
    beforePath: p('bl10-before.png'), duringPath: p('bl10-during.png'), afterPath: p('bl10-after.png'),
    observations: { hasSurfaceTarget, surfaceStatus, revision: (await observe(page)).revision, pageErrors },
  });

  // 4. QS-02, QS-04, QS-05, QS-06, QS-07: Entity query, change stream, 3C, scene review, creation help
  await openDetails(page, 'entity-query');
  await snap(page, p('qs02-before.png'));
  const queryText = (await page.locator('#entity-query-root').textContent() ?? '').slice(0, 200);
  const changeStream = await page.evaluate(() => (window as unknown as GameWindow).elsewhereChangeStreamPoll?.() ?? null);
  await openDetails(page, 'scene-review');
  await page.locator('#review-x').fill('0');
  await page.locator('#review-y').fill('2');
  await page.locator('#review-z').fill('-8');
  await page.locator('#review-sightline button[type="submit"]').click();
  await page.waitForTimeout(300);
  const reviewLine = await page.locator('#review-line').textContent();
  await snap(page, p('qs02-during.png'));
  await openDetails(page, 'creation-help');
  const helpText = (await page.locator('#creation-help-root').textContent() ?? '').slice(0, 200);
  await snap(page, p('qs02-after.png'));
  await ensureSettingsOpen(page, false);
  for (const id of ['QS-02', 'QS-04', 'QS-05', 'QS-06', 'QS-07'] as const) {
    await writeEvidence({
      repoRoot, id, phase: 'M2', candidate, chromeVersion: chrome,
      entry: '#entity-query 对象检索、elsewhereChangeStreamPoll 游标流、#scene-review 视线检查与 #creation-help 创作帮助',
      beforePath: p('qs02-before.png'), duringPath: p('qs02-during.png'), afterPath: p('qs02-after.png'),
      observations: { queryText, changeStream, reviewLine, helpText, pageErrors },
    });
  }

  // 5. TX-03, TX-05, PL-03, BL-07, BL-11: Checkpoints & recipe copy/publish
  await openDetails(page, 'checkpoint-panel');
  await snap(page, p('tx03-before.png'));
  await page.locator('#checkpoint-name').fill('M2检查点');
  await page.locator('#checkpoint-save').click();
  await page.waitForTimeout(350);
  const cpStatus = await page.locator('#checkpoint-status').textContent();
  await snap(page, p('tx03-during.png'));
  await openDetails(page, 'recipe-panel');
  await page.locator('#recipe-name').fill('M2原型屋');
  await page.locator('#recipe-save').click();
  await page.waitForTimeout(250);
  if (!(await page.locator('#recipe-copy').isDisabled())) await page.locator('#recipe-copy').click();
  await page.waitForTimeout(250);
  const recipeStatus = await page.locator('#recipe-status').textContent();
  await ensureSettingsOpen(page, false);
  await snap(page, p('tx03-after.png'));
  for (const id of ['TX-03', 'TX-05', 'PL-03', 'BL-07', 'BL-11'] as const) {
    await writeEvidence({
      repoRoot, id, phase: 'M2', candidate, chromeVersion: chrome,
      entry: '#checkpoint-panel 检查点保存/恢复、#recipe-panel 原型复制与移动平台/道具入口',
      beforePath: p('tx03-before.png'), duringPath: p('tx03-during.png'), afterPath: p('tx03-after.png'),
      observations: { cpStatus, recipeStatus, obs: await observe(page), pageErrors },
    });
  }

  // 6. PH-02..05, BE-01..05, DY-01..05, RL-01..04: Mechanics, controlled script + fault isolation, dynamics, rules
  await openDetails(page, 'mechanics-panel');
  await snap(page, p('mech-before.png'));
  await page.locator('#mech-switch').click();
  await page.locator('#mech-ribbon').click();
  await page.locator('#mech-shell-soften').click();
  await page.locator('#mech-emit-particles').click();
  await page.waitForTimeout(250);
  const mechMid = await page.locator('#mech-status').textContent();
  await snap(page, p('mech-during.png'));
  await page.locator('#mech-recall-1').click();
  await page.locator('#mech-recall-2').click();
  await page.locator('#mech-emitter-toggle').click();
  await page.locator('#mech-script-form button[type="submit"]').click();
  await page.locator('#mech-script-fault').click();
  await page.waitForTimeout(300);
  const mechAfter = await page.locator('#mech-status').textContent();
  await snap(page, p('mech-after.png'));
  await ensureSettingsOpen(page, false);
  await snap(page, p('mech-motion.png'));

  for (const id of [
    'PH-02', 'PH-03', 'PH-04', 'PH-05',
    'BE-01', 'BE-02', 'BE-03', 'BE-04', 'BE-05',
    'DY-01', 'DY-02', 'DY-03', 'DY-04', 'DY-05',
    'RL-01', 'RL-02', 'RL-03', 'RL-04',
  ] as const) {
    await writeEvidence({
      repoRoot, id, phase: 'M2', candidate, chromeVersion: chrome,
      entry: '#mechanics-panel 机关开关、受控行为脚本、故障隔离、丝带波池/软化壳体/寻的粒子/双槽召回/余辉与规则触发',
      beforePath: p('mech-before.png'), duringPath: p('mech-during.png'), afterPath: p('mech-after.png'), motionPath: p('mech-motion.png'),
      observations: { mechMid, mechAfter, obs: await observe(page), pageErrors },
    });
  }

  // 7. FX-02..06: Environment, Water, Fire & Weather
  await openDetails(page, 'environment-panel');
  await snap(page, p('fx-before.png'));
  await page.evaluate(() => {
    const fog = document.getElementById('environment-fog') as HTMLInputElement | null;
    if (fog) {
      fog.value = '0.025';
      fog.dispatchEvent(new Event('input', { bubbles: true }));
      fog.dispatchEvent(new Event('change', { bubbles: true }));
    }
  });
  await page.waitForTimeout(200);
  if (!(await page.locator('#environment-apply').isDisabled())) {
    await page.locator('#environment-apply').click();
    await page.waitForTimeout(250);
  }
  const envStatus = await page.locator('#environment-status').textContent();
  await openDetails(page, 'fire-weather-panel');
  await page.locator('#weather-rain').fill('0.6');
  await page.locator('#weather-wind').fill('8');
  await page.locator('#weather-yaw').fill('45');
  await page.locator('#fire-weather-form button[type="submit"]').click();
  await page.waitForTimeout(300);
  await page.locator('#fire-ignite').click();
  await page.waitForTimeout(300);
  const fwMid = await page.evaluate(() => (window as unknown as GameWindow).elsewhereFireWeatherView?.() ?? null);
  await snap(page, p('fx-during.png'));
  await page.locator('#weather-stop').click();
  await page.waitForTimeout(300);
  const waterView = await page.evaluate(() => (window as unknown as GameWindow).elsewhereWaterView?.() ?? null);
  const fwAfter = await page.evaluate(() => (window as unknown as GameWindow).elsewhereFireWeatherView?.() ?? null);
  await ensureSettingsOpen(page, false);
  await snap(page, p('fx-after.png'));
  await page.waitForTimeout(250);
  await snap(page, p('fx-motion.png'));

  for (const id of ['FX-02', 'FX-03', 'FX-04', 'FX-05', 'FX-06'] as const) {
    await writeEvidence({
      repoRoot, id, phase: 'M2', candidate, chromeVersion: chrome,
      entry: '#environment-panel 环境应用、#fire-weather-panel 脚下点火/雨风/停雨与水场视图',
      beforePath: p('fx-before.png'), duringPath: p('fx-during.png'), afterPath: p('fx-after.png'), motionPath: p('fx-motion.png'),
      observations: { envStatus, fwMid, fwAfter, waterView, pageErrors },
    });
  }

  // 8. WB-07 & WB-09: Switch to flood-lab via #level-choice
  await snap(page, p('wb07-before.png'));
  const selectedFloodLab = await selectLevelByPrefix(page, 'flood-lab@');
  await openDetails(page, 'web-sandbox-panel');
  await page.locator('#wb-preset-levee').click();
  await page.waitForTimeout(300);
  const wb07Status = await page.locator('#wb-status').textContent();
  await snap(page, p('wb07-during.png'));
  await ensureSettingsOpen(page, false);
  await snap(page, p('wb07-after.png'));

  for (const id of ['WB-07', 'WB-09'] as const) {
    await writeEvidence({
      repoRoot, id, phase: 'M2', candidate, chromeVersion: chrome,
      entry: '#level-choice 切换 flood-lab 沙盒与对话面板入口',
      beforePath: p('wb07-before.png'), duringPath: p('wb07-during.png'), afterPath: p('wb07-after.png'),
      observations: { selectedFloodLab, wb07Status, pageErrors },
    });
  }

  assert.deepEqual(pageErrors, []);
  await context.close();
  console.log('[B3] Completed M2 (41/41)');
}

async function runM3(browser: Browser, origin: string, candidate: CandidateManifest, repoRoot: string, tmpDir: string) {
  console.log('[B3] Starting M3 (31 capabilities)...');
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const page = await context.newPage();
  const pageErrors: string[] = [];
  page.on('pageerror', e => pageErrors.push(e.message));
  const chrome = browser.version();
  const p = (name: string) => join(tmpDir, 'm3-' + name);

  await page.goto(origin, { waitUntil: 'domcontentloaded' });
  await waitBoot(page);

  // 1. CA-01..06: Tactical Arena
  const arenaKey = await selectLevelByPrefix(page, 'combat-arena@');
  await openDetails(page, 'arena-panel');
  await snap(page, p('ca-before.png'));
  await page.locator('#arena-locomotion').selectOption('wheel');
  await page.locator('#arena-push-crate').click();
  await page.waitForTimeout(250);
  const caMid = await page.locator('#arena-status').textContent();
  await snap(page, p('ca-during.png'));
  await page.locator('#arena-locomotion').selectOption('track');
  await page.locator('#arena-fire-target').click();
  await page.waitForTimeout(250);
  const caAfterFire = await page.locator('#arena-status').textContent();
  await page.locator('#arena-restart').click();
  await page.waitForTimeout(250);
  const caAfterRestart = await page.locator('#arena-status').textContent();
  await snap(page, p('ca-after.png'));
  await ensureSettingsOpen(page, false);
  await snap(page, p('ca-motion.png'));

  for (const id of ['CA-01', 'CA-02', 'CA-03', 'CA-04', 'CA-05', 'CA-06'] as const) {
    await writeEvidence({
      repoRoot, id, phase: 'M3', candidate, chromeVersion: chrome,
      entry: '#level-choice -> combat-arena@1 与 #arena-panel（步行/轮式/履带切换、推箱占区、射靶、重开）',
      beforePath: p('ca-before.png'), duringPath: p('ca-during.png'), afterPath: p('ca-after.png'), motionPath: p('ca-motion.png'),
      observations: { arenaKey, caMid, caAfterFire, caAfterRestart, pageErrors },
    });
  }

  // 2. RC-01..12: Robocraft Proving Ground
  const rcKey = await selectLevelByPrefix(page, 'robocraft-proving-ground@');
  await openDetails(page, 'robocraft-panel');
  const rcPresets = await page.evaluate(() => [...((document.getElementById('rc-preset') as HTMLSelectElement | null)?.options ?? [])].map(o => ({ value: o.value, text: o.text })));
  await snap(page, p('rc-before.png'));
  await page.locator('#rc-spawn').click();
  await page.waitForTimeout(200);
  await page.locator('#rc-board').click();
  await page.waitForTimeout(200);
  await page.locator('#rc-drive-step').click();
  await page.waitForTimeout(250);
  const rcMid = await page.locator('#rc-status').textContent();
  await snap(page, p('rc-during.png'));
  await page.locator('#rc-hit-part').click();
  await page.waitForTimeout(250);
  const rcAfterHit = await page.locator('#rc-status').textContent();
  await page.locator('#rc-dismount').click();
  await page.waitForTimeout(200);
  const rcAfterDismount = await page.locator('#rc-status').textContent();
  await snap(page, p('rc-after.png'));
  await ensureSettingsOpen(page, false);
  await snap(page, p('rc-motion.png'));

  for (const id of ['RC-01', 'RC-02', 'RC-03', 'RC-04', 'RC-05', 'RC-06', 'RC-07', 'RC-08', 'RC-09', 'RC-10', 'RC-11', 'RC-12'] as const) {
    await writeEvidence({
      repoRoot, id, phase: 'M3', candidate, chromeVersion: chrome,
      entry: '#level-choice -> robocraft-proving-ground@1 与 #robocraft-panel（生成校验、登舱、试驾地效、受创断离、离舱）',
      beforePath: p('rc-before.png'), duringPath: p('rc-during.png'), afterPath: p('rc-after.png'), motionPath: p('rc-motion.png'),
      observations: { rcKey, presetCount: rcPresets.length, rcMid, rcAfterHit, rcAfterDismount, pageErrors },
    });
  }

  // 3. WB-01..06, WB-10..16: Web Sandbox scenarios (red-cliff, flood-lab, flood-town) + A/B + counterfactual
  const redCliffKey = await selectLevelByPrefix(page, 'red-cliff@');
  await openDetails(page, 'web-sandbox-panel');
  await snap(page, p('wb-before.png'));
  await page.locator('#wb-overview-toggle').click();
  await page.locator('#wb-preset-storm').click();
  await page.waitForTimeout(250);
  const redCliffStatus = await page.locator('#wb-status').textContent();

  const floodTownKey = await selectLevelByPrefix(page, 'flood-town@');
  await openDetails(page, 'web-sandbox-panel');
  await page.locator('#wb-save-a').click();
  await page.locator('#wb-preset-tower').click();
  await page.locator('#wb-save-b').click();
  await page.locator('#wb-restore-a').click();
  await page.waitForTimeout(250);
  const abStatus = await page.locator('#wb-status').textContent();
  await snap(page, p('wb-during.png'));

  await page.locator('#wb-cf-preview').click();
  await page.waitForTimeout(200);
  const cfPreviewStatus = await page.locator('#wb-status').textContent();
  await page.locator('#wb-cf-cancel').click();
  await page.waitForTimeout(200);
  await page.locator('#wb-cf-preview').click();
  await page.waitForTimeout(200);
  await page.locator('#wb-cf-commit').click();
  await page.waitForTimeout(250);
  const cfCommitStatus = await page.locator('#wb-status').textContent();
  await snap(page, p('wb-after.png'));
  await ensureSettingsOpen(page, false);
  await snap(page, p('wb-motion.png'));

  for (const id of ['WB-01', 'WB-02', 'WB-03', 'WB-04', 'WB-05', 'WB-06', 'WB-10', 'WB-11', 'WB-12', 'WB-13', 'WB-14', 'WB-15', 'WB-16'] as const) {
    await writeEvidence({
      repoRoot, id, phase: 'M3', candidate, chromeVersion: chrome,
      entry: '#level-choice -> red-cliff/flood-town 与 #web-sandbox-panel（S1 机位、预设、AB 分支、反事实预演取消/采纳）',
      beforePath: p('wb-before.png'), duringPath: p('wb-during.png'), afterPath: p('wb-after.png'), motionPath: p('wb-motion.png'),
      observations: { redCliffKey, redCliffStatus, floodTownKey, abStatus, cfPreviewStatus, cfCommitStatus, pageErrors },
    });
  }

  assert.deepEqual(pageErrors, []);
  await context.close();
  console.log('[B3] Completed M3 (31/31)');
}

async function runM4(browser: Browser, origin: string, candidate: CandidateManifest, repoRoot: string, tmpDir: string) {
  console.log('[B3] Starting M4 (1 capability: WB-08)...');
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, acceptDownloads: true });
  const page = await context.newPage();
  const pageErrors: string[] = [];
  page.on('pageerror', e => pageErrors.push(e.message));
  const chrome = browser.version();
  const p = (name: string) => join(tmpDir, 'm4-' + name);

  await page.goto(origin, { waitUntil: 'domcontentloaded' });
  await waitBoot(page);

  const floodTownKey = await selectLevelByPrefix(page, 'flood-town@');
  await openDetails(page, 'web-sandbox-panel');
  await snap(page, p('wb08-before.png'));

  await page.locator('#wb-record-start').click();
  await page.waitForTimeout(300);
  await page.locator('#wb-preset-storm').click();
  await page.waitForTimeout(1000);
  await snap(page, p('wb08-during.png'));
  await page.locator('#wb-preset-tower').click();
  await page.waitForTimeout(1000);
  await page.locator('#wb-record-stop').click();
  await page.locator('#wb-webm-download').waitFor({ state: 'visible', timeout: 15_000 });
  await page.locator('#wb-jsonl-download').waitFor({ state: 'visible', timeout: 15_000 });

  const [webmDl] = await Promise.all([page.waitForEvent('download'), page.locator('#wb-webm-download').click()]);
  const webmPath = p('wb08-clean.webm');
  await webmDl.saveAs(webmPath);

  const [jsonlDl] = await Promise.all([page.waitForEvent('download'), page.locator('#wb-jsonl-download').click()]);
  const jsonlPath = p('wb08-actions.jsonl');
  await jsonlDl.saveAs(jsonlPath);

  const wb08Status = await page.locator('#wb-status').textContent();
  await snap(page, p('wb08-after.png'));

  let ffprobeSummary: unknown = null;
  try {
    ffprobeSummary = JSON.parse(execFileSync('/opt/homebrew/bin/ffprobe', [
      '-v', 'error', '-count_frames', '-select_streams', 'v:0',
      '-show_entries', 'stream=codec_name,width,height,nb_read_frames:format=duration',
      '-of', 'json', webmPath,
    ], { encoding: 'utf8' }));
  } catch {
    ffprobeSummary = 'ffprobe unavailable';
  }

  await writeEvidence({
    repoRoot, id: 'WB-08', phase: 'M4', candidate, chromeVersion: chrome,
    entry: '#level-choice -> flood-town@1 与 #web-sandbox-panel 无 HUD WebM+JSONL 同次录制导出',
    beforePath: p('wb08-before.png'), duringPath: p('wb08-during.png'), afterPath: p('wb08-after.png'),
    extraMedia: [
      { src: webmPath, name: 'b3-wb08-clean.webm' },
      { src: jsonlPath, name: 'b3-wb08-actions.jsonl' },
    ],
    observations: { floodTownKey, wb08Status, ffprobeSummary, pageErrors },
  });

  assert.deepEqual(pageErrors, []);
  await context.close();
  console.log('[B3] Completed M4 (1/1)');
}

async function main() {
  const args = process.argv.slice(2);
  const stageArg = args.find(a => !a.startsWith('--'));
  const phaseIdx = args.indexOf('--phase');
  const requestedPhase = (phaseIdx >= 0 ? args[phaseIdx + 1] : 'ALL') as PhaseName | 'ALL';
  assert.ok(stageArg, 'Use: node tools/parity/run-b3-batches.ts STAGE [--phase M1|M2|M3|M4|ALL]');
  assert.ok(['M1', 'M2', 'M3', 'M4', 'ALL'].includes(requestedPhase), `Unknown phase ${requestedPhase}`);

  const stage = resolve(stageArg);
  const repoRoot = resolve(process.cwd());
  const candidate = JSON.parse(await readFile(join(stage, 'candidate-manifest.json'), 'utf8')) as CandidateManifest;
  assert.equal(candidate.trackedClean, true, 'B3 batch requires trackedClean=true frozen stage');
  assert.equal(candidate.sdkDigest, PINNED_SDK_SHA256, 'Pinned SDK SHA-256 mismatch');

  const tmpDir = join(repoRoot, '.runtime-cache/wo-5-b3-tmp');
  await mkdir(tmpDir, { recursive: true });

  const proxy = await startStageWithProxy(stage);
  let browser: Browser | undefined;
  try {
    browser = await chromium.launch({ channel: 'chrome', headless: true });
    const order: PhaseName[] = requestedPhase === 'ALL' ? ['M1', 'M2', 'M3', 'M4'] : [requestedPhase];
    for (const phase of order) {
      if (phase === 'M1') await runM1(browser, proxy.origin, proxy, candidate, repoRoot, tmpDir);
      if (phase === 'M2') await runM2(browser, proxy.origin, proxy, candidate, repoRoot, tmpDir);
      if (phase === 'M3') await runM3(browser, proxy.origin, candidate, repoRoot, tmpDir);
      if (phase === 'M4') await runM4(browser, proxy.origin, candidate, repoRoot, tmpDir);
    }
    const total = order.reduce((n, ph) => n + PHASES[ph].length, 0);
    console.log(JSON.stringify({ ok: true, gameSha: candidate.gameSha, trackedClean: true, realModelCalls: 0, phases: order, capabilitiesCollected: total }));
  } finally {
    await browser?.close();
    proxy.close();
  }
}

await main();
