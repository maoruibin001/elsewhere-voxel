import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { chromium, type Page } from 'playwright';
import { createServer } from 'node:http';

interface Observation {
  readonly revision: number;
  readonly structures: readonly string[];
  readonly player: { readonly x: number; readonly y: number; readonly z: number };
  readonly tick: number;
  readonly inputTick: number;
  readonly frame?: { readonly frameId: number };
  readonly receipt?: { readonly type: string; readonly requestId: string; readonly structureId?: string };
}

type GameWindow = Window & { elsewhereObservation?: Observation };
const PINNED_SDK_SHA256 = '070659ea57569a07f0de394e738df0b7adb740025f6c152964b20c91c0b0d27b';

function sha256(buf: Buffer): string {
  return createHash('sha256').update(buf).digest('hex');
}

function observe(page: Page) {
  return page.evaluate(() => (window as unknown as GameWindow).elsewhereObservation!);
}

async function waitRevision(page: Page, expected: number, timeout = 25_000) {
  await page.waitForFunction(
    rev => (window as unknown as GameWindow).elsewhereObservation?.revision === rev,
    expected,
    { timeout },
  );
  return observe(page);
}

async function walkForward(page: Page, holdMs: number) {
  await page.locator('#world').focus();
  const before = await observe(page);
  await page.keyboard.down('KeyW');
  try {
    await page.waitForTimeout(holdMs);
  } finally {
    await page.keyboard.up('KeyW');
  }
  await page.waitForFunction(
    prevZ => Math.abs((window as unknown as GameWindow).elsewhereObservation!.player.z - prevZ) > 0.01,
    before.player.z,
    { timeout: 5_000 },
  );
  return observe(page);
}

const args = process.argv.slice(2);
const allowDirty = args.includes('--allow-dirty');
const positional = args.filter(a => !a.startsWith('--'));
const [stageArg, outArg] = positional;
assert.ok(stageArg && outArg, 'Use: node browser-acceptance.thin-chain.ts STAGE OUTPUT [--allow-dirty]');

const stage = resolve(stageArg);
const out = resolve(outArg);
const headed = process.env.EW_ACCEPTANCE_HEADED === '1';
const identity = JSON.parse(await readFile(join(stage, 'candidate-manifest.json'), 'utf8'));
assert.equal(identity.sdkDigest, PINNED_SDK_SHA256, 'Pinned ForgeaX SDK SHA-256 mismatch');
if (!allowDirty) {
  assert.equal(identity.trackedClean, true, 'Formal gate requires trackedClean=true stage');
}
await mkdir(out, { recursive: true });

// Spawn real staged server and add a local reverse proxy ONLY to control NDJSON streaming timing cleanly
// without mutating browser code or hitting real external models (0 paid calls).
const server = spawn(process.execPath, ['serve.mjs'], {
  cwd: stage,
  env: { ...process.env, EW_PROBE_PORT: '0' },
  stdio: ['ignore', 'pipe', 'inherit'],
});
const lines = createInterface({ input: server.stdout! });

let releaseTurn1Final: (() => void) | undefined;
let turn1CoarseSent: (() => void) | undefined;
const turn1CoarseReady = new Promise<void>(resolveReady => { turn1CoarseSent = resolveReady; });
let turn2CoarseSent: (() => void) | undefined;
const turn2CoarseReady = new Promise<void>(resolveReady => { turn2CoarseSent = resolveReady; });
let turn2CancelReceived = false;
let turnCount = 0;

let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
let proxyServer: ReturnType<typeof createServer> | undefined;

try {
  const [portLine] = await once(lines, 'line', { signal: AbortSignal.timeout(10_000) });
  const stagePort = Number(portLine);
  assert.ok(Number.isInteger(stagePort) && stagePort > 0);

  // Local loopback proxy preserving exact same-origin staged assets while streaming controlled NDJSON plans
  proxyServer = createServer(async (req, res) => {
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
      turn2CancelReceived = true;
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
        input: string;
        query?: string;
        water?: unknown;
      };
      turnCount++;
      const currentTurn = turnCount;
      const route = {
        kind: 'codex',
        provider: 'openai',
        model: 'gpt-6.2-sol',
        threadId: 'thin-chain-gate-thread',
        turnId: `thin-chain-gate-turn-${currentTurn}`,
        serviceTier: 'priority',
        requestedReasoningEffort: 'medium',
      };

      if (currentTurn === 1) {
        // Turn 1: Stream an early coarse plan (width 4, module 'rough-mass'), pause while player walks,
        // then complete with a REBOUND authoritative plan (width 8, 2 modules, blue-stone + multi-cutouts)!
        res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store' });
        const writeEvent = (evt: object) => res.write(JSON.stringify(evt) + '\n');
        writeEvent({
          seq: 1, requestId: body.requestId, taskId: 'task-1', kind: 'plan-stage',
          event: { stage: 'drafting' },
        });
        writeEvent({
          seq: 2, requestId: body.requestId, taskId: 'task-1', kind: 'coarse-plan',
          plan: {
            planId: 'early-rough-arch',
            bounds: { min: [-2, 0, -2], max: [2, 6, 0] },
            modules: [{ moduleId: 'rough-mass', bounds: { min: [-2, 0, -2], max: [2, 6, 0] }, dependsOn: [] }],
          },
        });
        turn1CoarseSent?.();
        await new Promise<void>(resolveWait => { releaseTurn1Final = resolveWait; });

        const authPlan = {
          planId: 'rebound-blue-arch',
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
        const rawOutput = JSON.stringify({
          action: 'structure',
          color: null,
          message: null,
          structure: { plan: authPlan, modules: authModules },
          ...(body.query === 'allow' && { query: null }),
          ...(body.water ? { water: null } : {}),
        });
        writeEvent({
          seq: 3,
          requestId: body.requestId,
          taskId: 'task-1',
          kind: 'final',
          status: 200,
          body: {
            ok: true,
            requestId: body.requestId,
            route,
            result: { kind: 'structure', plan: authPlan, modules: authModules },
            rawOutput,
          },
        });
        res.end();
        return;
      }

      if (currentTurn === 2) {
        // Turn 2: Stream early coarse plan and hold open until user cancels!
        res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store' });
        res.write(JSON.stringify({
          seq: 1, requestId: body.requestId, taskId: 'task-2', kind: 'coarse-plan',
          plan: {
            planId: 'cancelled-tower',
            bounds: { min: [-3, 0, -3], max: [3, 12, 0] },
            modules: [{ moduleId: 'tower-base', bounds: { min: [-3, 0, -3], max: [3, 12, 0] }, dependsOn: [] }],
          },
        }) + '\n');
        turn2CoarseSent?.();
        req.once('close', () => { if (!res.writableEnded) res.end(); });
        return;
      }

      // Turn 3: Invalid material "blue" -> fail-closed 502 (never silently falls back to "stone")
      res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({
        ok: false,
        requestId: body.requestId,
        code: 'MODEL_PLAN_INVALID_OUTPUT',
        message: 'Codex 返回的规划无法通过游戏校验。',
      }));
      return;
    }

    // Proxy all static assets directly from staged server
    const upstream = await fetch(`http://127.0.0.1:${stagePort}${req.url ?? '/'}`);
    const headers: Record<string, string> = {};
    upstream.headers.forEach((value, key) => { headers[key] = value; });
    res.writeHead(upstream.status, headers);
    res.end(Buffer.from(await upstream.arrayBuffer()));
  });

  await new Promise<void>(resolveListen => proxyServer!.listen(0, '127.0.0.1', () => resolveListen()));
  const proxyAddr = proxyServer.address();
  assert.ok(proxyAddr && typeof proxyAddr !== 'string');
  const origin = `http://127.0.0.1:${proxyAddr.port}`;

  browser = await chromium.launch({ channel: 'chrome', headless: !headed });
  const page = await browser.newPage({ viewport: { width: 1320, height: 900 } });
  const pageErrors: string[] = [];
  page.on('pageerror', err => pageErrors.push(err.message));

  await page.goto(origin, { waitUntil: 'domcontentloaded' });
  const initial = await waitRevision(page, 0);
  await page.locator('#scene-settings-toggle').click();
  await page.locator('#model-settings > summary').click();
  await page.locator('#model-settings').getByText('已选择 GPT-6.2 Sol。', { exact: true }).waitFor();
  await page.locator('#scene-settings-toggle').click();

  const field = page.getByLabel('世界指令');
  const send = page.getByRole('button', { name: '发送', exact: true });
  const constructionControls = page.locator('#construction-controls');
  const constructionStatus = page.locator('#construction-status');
  const canvas = page.locator('#world');

  // --- TURN 1: Send -> immediate clear & feedback -> early coarse -> walk while pending -> rebound commit ---
  await field.fill('在我前方建一座带门窗的蓝色拱门');
  const sendStartMs = performance.now();
  await send.click();
  await page.waitForFunction(() => (document.getElementById('command') as HTMLTextAreaElement).value === '');
  const feedbackMs = Math.round((performance.now() - sendStartMs) * 100) / 100;

  await turn1CoarseReady;
  await constructionControls.waitFor({ state: 'visible', timeout: 10_000 });
  await page.waitForFunction(() => (document.getElementById('construction-status')?.textContent ?? '').includes('施工范围已显示'), undefined, { timeout: 10_000 });
  await canvas.screenshot({ path: join(out, '01-early-coarse.png') });

  // Move forward while Turn 1 is still pending on model stream!
  const beforeWalk = await observe(page);
  const afterWalk = await walkForward(page, 600);
  const walkedDuringPendingMeters = Math.round(Math.hypot(
    afterWalk.player.x - beforeWalk.player.x,
    afterWalk.player.z - beforeWalk.player.z,
  ) * 1000) / 1000;
  assert.ok(walkedDuringPendingMeters > 0.5, `Expected movement while planning pending, got ${walkedDuringPendingMeters}m`);
  assert.ok(afterWalk.tick > beforeWalk.tick, 'World fixed ticks must advance while planning pending');
  assert.equal(afterWalk.revision, 0, 'World revision must remain 0 before authoritative commit');

  // Walk slightly back so player is cleanly outside build footprint before releasing authoritative rebind
  await page.locator('#world').focus();
  await page.keyboard.down('KeyS');
  await page.waitForTimeout(400);
  await page.keyboard.up('KeyS');

  // Release final NDJSON result with DIFFERENT planId, bounds width (8 vs 4), rewritten modules, blue-stone & 2 cutouts!
  releaseTurn1Final?.();
  let committed: Observation;
  try {
    committed = await waitRevision(page, 1, 30_000);
  } catch (err) {
    const diag = await page.evaluate(() => ({
      obs: (window as unknown as GameWindow).elsewhereObservation,
      messages: document.getElementById('messages')?.textContent?.trim(),
      modelStatus: document.getElementById('model-status')?.textContent?.trim(),
      constructionStatus: document.getElementById('construction-status')?.textContent?.trim(),
      controlsHidden: document.getElementById('construction-controls')?.hidden,
    }));
    console.error('Turn 1 commit diagnostic:', JSON.stringify({ diag, pageErrors }, null, 2));
    throw err;
  }
  assert.equal(committed.structures.length, 1);
  assert.equal(await constructionControls.isHidden(), true, 'Construction controls must hide after commit');
  await canvas.screenshot({ path: join(out, '02-committed-rebound.png') });

  // --- TURN 2: Early coarse -> Cancel -> 0 writes, clean UI, canvas redrawn (no ghost wireframe!) ---
  await field.fill('在旁边建一座高塔');
  await send.click();
  await turn2CoarseReady;
  await constructionControls.waitFor({ state: 'visible', timeout: 10_000 });
  await page.waitForFunction(() => (document.getElementById('construction-status')?.textContent ?? '').includes('施工范围已显示'), undefined, { timeout: 10_000 });
  const beforeCancelPng = await canvas.screenshot({ path: join(out, '03-before-cancel.png') });
  const beforeCancelHash = sha256(beforeCancelPng);

  await page.locator('#model-cancel').click();
  await constructionControls.waitFor({ state: 'hidden', timeout: 10_000 });
  await page.waitForTimeout(250);
  const afterCancelObs = await observe(page);
  assert.equal(afterCancelObs.revision, 1, 'Cancelled turn must cause 0 world writes');
  assert.equal((await constructionStatus.textContent())?.trim() ?? '', '', 'Construction status banner must reset on cancel');
  const afterCancelPng = await canvas.screenshot({ path: join(out, '04-after-cancel.png') });
  const afterCancelHash = sha256(afterCancelPng);
  assert.notEqual(afterCancelHash, beforeCancelHash, 'Canvas must redraw and clear early coarse wireframe on cancel (zero ghost frame)');

  // --- TURN 3: Invalid material negative -> fail-closed, 0 writes, UI stays clean ---
  await field.fill('造一块非法材质物体');
  await send.click();
  await page.getByRole('log').getByText('Codex 返回的规划无法通过游戏校验。', { exact: true }).waitFor({ timeout: 10_000 });
  assert.equal((await observe(page)).revision, 1, 'Invalid output must cause 0 world writes');
  assert.equal(await constructionControls.isHidden(), true, 'Construction controls must stay hidden after error');

  // --- Reload persistence ---
  await page.reload({ waitUntil: 'domcontentloaded' });
  const reloaded = await waitRevision(page, 1, 20_000);
  assert.equal(reloaded.structures.length, 1, 'Committed rebound structure must persist across reload');
  assert.deepEqual(pageErrors, [], `Unexpected page errors: ${pageErrors.join('; ')}`);

  const readback = {
    candidate: identity.gameSha,
    trackedClean: identity.trackedClean,
    sdkSha256: identity.sdkDigest,
    chrome: browser.version(),
    realModelCalls: 0,
    scope: 'WO-1 Thin-Chain Ordinary Player-Entry Gate (stream early coarse -> walk while pending -> atomic rebind with blue-stone & multi-cutouts -> cancel zero-ghost -> invalid fail-closed -> reload)',
    metrics: {
      feedbackClearMs: feedbackMs,
      walkedDuringPendingMeters,
      tickAdvanceDuringPending: afterWalk.tick - beforeWalk.tick,
      beforeCancelHash,
      afterCancelHash,
      cancelRedrawCleared: beforeCancelHash !== afterCancelHash,
      turn2CancelReceived,
    },
    initialRevision: initial.revision,
    committedRevision: committed.revision,
    reloadedRevision: reloaded.revision,
    structures: reloaded.structures,
    pageErrors,
  };
  await writeFile(join(out, 'readback.json'), JSON.stringify(readback, null, 2) + '\n');
  console.log(JSON.stringify(readback, null, 2));
} finally {
  await browser?.close();
  proxyServer?.close();
  lines.close();
  server.kill('SIGTERM');
}
