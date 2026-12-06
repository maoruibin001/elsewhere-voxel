import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { chromium, type Page } from 'playwright';

interface Observation {
  readonly revision: number;
  readonly structures: readonly string[];
  readonly player: { readonly x: number; readonly y: number; readonly z: number };
  readonly frame?: { readonly frameId: number };
}

type GameWindow = Window & { elsewhereObservation?: Observation };
const PINNED_SDK_SHA256 = '070659ea57569a07f0de394e738df0b7adb740025f6c152964b20c91c0b0d27b';

function sha256(buf: Buffer): string {
  return createHash('sha256').update(buf).digest('hex');
}

function percentile(values: readonly number[], p: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Number((sorted[idx] ?? 0).toFixed(2));
}

function observe(page: Page) {
  return page.evaluate(() => (window as unknown as GameWindow).elsewhereObservation);
}

const args = process.argv.slice(2);
const allowDirty = args.includes('--allow-dirty');
const positional = args.filter(a => !a.startsWith('--'));
const [stageArg, outArg] = positional;
assert.ok(stageArg && outArg, 'Use: node browser-acceptance.wo4.ts STAGE OUTPUT [--allow-dirty]');

const stage = resolve(stageArg);
const out = resolve(outArg);
const headed = process.env.EW_ACCEPTANCE_HEADED === '1';
const identity = JSON.parse(await readFile(join(stage, 'candidate-manifest.json'), 'utf8'));
assert.equal(identity.sdkDigest, PINNED_SDK_SHA256, 'Pinned ForgeaX SDK SHA-256 mismatch');
if (!allowDirty) {
  assert.equal(identity.trackedClean, true, 'Formal WO-4 acceptance requires trackedClean=true');
}
await mkdir(out, { recursive: true });

const server = spawn(process.execPath, ['serve.mjs'], {
  cwd: stage,
  env: { ...process.env, EW_PROBE_PORT: '0' },
  stdio: ['ignore', 'pipe', 'inherit'],
});
const lines = createInterface({ input: server.stdout! });

let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
let proxyServer: ReturnType<typeof createServer> | undefined;

let releaseCoarse: (() => void) | undefined;
let releaseFinal: (() => void) | undefined;
let activeTurnMode: 'hold-for-cancel' | 'staged-3seg' = 'hold-for-cancel';

try {
  const [portLine] = await once(lines, 'line', { signal: AbortSignal.timeout(10_000) });
  const stagePort = Number(portLine);
  assert.ok(Number.isInteger(stagePort) && stagePort > 0);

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
      res.end(JSON.stringify({ configured: true, model: 'gpt-6.2-sol', provider: 'openai' }));
      return;
    }
    if (url.pathname === '/api/model-plan/cancel') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ ok: true, cancelled: true }));
      return;
    }
    if (url.pathname === '/api/model-plan' && req.method === 'POST') {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk as Buffer);
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
        requestId: string;
        accepts?: string;
        query?: string;
        water?: unknown;
      };
      res.writeHead(200, {
        'Content-Type': 'application/x-ndjson; charset=utf-8',
        'Cache-Control': 'no-store',
      });
      res.write(JSON.stringify({
        seq: 1,
        requestId: body.requestId,
        taskId: 'wo4-task-' + body.requestId,
        kind: 'plan-stage',
        event: { stage: 'turn-started', model: 'gpt-6.2-sol' },
      }) + '\n');

      if (activeTurnMode === 'hold-for-cancel') {
        await new Promise<void>(resolveWait => {
          const done = () => resolveWait();
          req.once('close', done);
          res.once('close', done);
          setTimeout(done, 8_000);
        });
        if (!res.writableEnded) res.end();
        return;
      }

      // Staged 3-segment turn: wait for test harness to trigger early-coarse, then authoritative final
      await new Promise<void>(resolveWait => { releaseCoarse = resolveWait; });
      if (res.destroyed) return;
      const coarsePlan = {
        planId: 'wo4-arch-coarse',
        title: '蓝色石拱门',
        bounds: { min: [-4, 0, -2], max: [4, 10, 2] },
        modules: [{ moduleId: 'arch-shell', bounds: { min: [-4, 0, -2], max: [4, 10, 2] }, dependsOn: [] }],
      };
      res.write(JSON.stringify({
        seq: 2,
        requestId: body.requestId,
        taskId: 'wo4-task-' + body.requestId,
        kind: 'coarse-plan',
        plan: coarsePlan,
      }) + '\n');

      await new Promise<void>(resolveWait => { releaseFinal = resolveWait; });
      if (res.destroyed) return;
      const authPlan = {
        planId: 'wo4-arch-authoritative',
        title: '蓝色石拱门',
        bounds: { min: [-4, 0, -2], max: [4, 10, 2] },
        modules: [
          { moduleId: 'left-pillar', bounds: { min: [-4, 0, -2], max: [-2, 8, 2] }, dependsOn: [] },
          { moduleId: 'right-pillar', bounds: { min: [2, 0, -2], max: [4, 8, 2] }, dependsOn: [] },
          { moduleId: 'top-lintel', bounds: { min: [-4, 8, -2], max: [4, 10, 2] }, dependsOn: ['left-pillar', 'right-pillar'] },
        ],
      };
      const authModules = [
        { moduleId: 'left-pillar', revision: 1, description: { kind: 'grid-box-v1', materialId: 'blue-stone' } },
        { moduleId: 'right-pillar', revision: 1, description: { kind: 'grid-box-v1', materialId: 'blue-stone' } },
        { moduleId: 'top-lintel', revision: 1, description: { kind: 'grid-box-v1', materialId: 'blue-stone' } },
      ];
      const rawOutput = JSON.stringify({
        action: 'structure',
        color: null,
        message: null,
        structure: { plan: authPlan, modules: authModules },
        ...(body.accepts === 'structure-edit-v1' && { edit: null }),
        ...(body.query === 'allow' && { query: null }),
        ...(body.water ? { water: null } : {}),
      });
      res.write(JSON.stringify({
        seq: 3,
        requestId: body.requestId,
        taskId: 'wo4-task-' + body.requestId,
        kind: 'final',
        status: 200,
        body: {
          ok: true,
          requestId: body.requestId,
          route: { kind: 'codex', provider: 'openai', model: 'gpt-6.2-sol', threadId: 'wo4-t', turnId: 'wo4-u' },
          result: { kind: 'structure', plan: authPlan, modules: authModules },
          rawOutput,
        },
      }) + '\n');
      res.end();
      return;
    }

    const upstream = await fetch(`http://127.0.0.1:${stagePort}${url.pathname}${url.search}`);
    const data = Buffer.from(await upstream.arrayBuffer());
    const headers: Record<string, string> = {};
    upstream.headers.forEach((v, k) => { headers[k] = v; });
    res.writeHead(upstream.status, headers);
    res.end(data);
  });

  await new Promise<void>(resolveListen => proxyServer!.listen(0, '127.0.0.1', () => resolveListen()));
  const proxyAddress = proxyServer.address();
  assert.ok(proxyAddress && typeof proxyAddress === 'object');
  const origin = `http://127.0.0.1:${proxyAddress.port}`;

  browser = await chromium.launch({ channel: 'chrome', headless: !headed });

  // =========================================================================
  // PART 1: D6 Dual-Tab Web Locks Queueing
  // =========================================================================
  const d6Context = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  const tab1 = await d6Context.newPage();
  const tab1Errors: string[] = [];
  tab1.on('pageerror', e => tab1Errors.push(e.message));
  await tab1.goto(origin + '/', { waitUntil: 'domcontentloaded' });
  await tab1.waitForFunction(() => ((window as unknown as GameWindow).elsewhereObservation?.frame?.frameId ?? 0) > 0, { timeout: 30_000 });
  await tab1.waitForFunction(() => !(document.getElementById('send') as HTMLButtonElement | null)?.disabled, { timeout: 10_000 });

  // Open Tab 2 in the SAME context while Tab 1 holds the prairie Web Lock
  const tab2 = await d6Context.newPage();
  await tab2.bringToFront();
  const tab2Errors: string[] = [];
  tab2.on('pageerror', e => tab2Errors.push(e.message));
  const tOpen2 = performance.now();
  await tab2.goto(origin + '/', { waitUntil: 'commit' });
  await tab2.waitForFunction(() => {
    const el = document.getElementById('model-status');
    return el?.dataset.stage === 'occupied' && (el.textContent ?? '').includes('排队等待');
  }, { timeout: 5_000, polling: 20 });
  const queueNoticeMs = Number((performance.now() - tOpen2).toFixed(2));
  const tab2QueuedStatus = await tab2.locator('#model-status').textContent();
  const tab2QueuedSaveStatus = await tab2.locator('#save-status').textContent();
  const tab2SendDisabledWhileQueued = await tab2.locator('#send').isDisabled();
  assert.ok(queueNoticeMs <= 1000, `D6 tab2 queue notice must appear <= 1000 ms (got ${queueNoticeMs} ms)`);
  assert.ok(!tab2QueuedStatus?.includes('正在进入草原'), 'D6 tab2 must NOT hang on 正在进入草原');
  assert.equal(tab2SendDisabledWhileQueued, true);

  // Wait for Tab 2's module script to enter the Web Locks pending queue and finish background scene pre-warm
  // (must be synchronous predicate — Playwright waitForFunction treats Promise return values as truthy!)
  await tab2.waitForFunction(() => {
    const el = document.getElementById('model-status');
    return el?.dataset.stage === 'occupied' && document.documentElement.dataset.prairiePrewarmed === '1';
  }, { timeout: 25_000, polling: 50 });
  const locksBeforeClose = await tab2.evaluate(() => navigator.locks.query());
  assert.ok(
    locksBeforeClose.pending?.some(entry => entry.name === 'elsewhere-voxel-world:prairie'),
    'Tab 2 must be queued in navigator.locks pending list before Tab 1 closes',
  );

  const d6QueuedPng = join(out, 'd6-tab2-queued.png');
  await tab2.screenshot({ path: d6QueuedPng });

  // Close Tab 1 and verify Tab 2 automatically acquires lock and enters playable prairie <= 2000 ms
  const tClose1 = performance.now();
  await tab1.close();
  await tab2.waitForFunction(() => {
    const obs = (window as unknown as GameWindow).elsewhereObservation;
    const sendBtn = document.getElementById('send') as HTMLButtonElement | null;
    return Boolean(obs?.frame?.frameId && obs.frame.frameId > 0 && sendBtn && !sendBtn.disabled);
  }, { timeout: 10_000, polling: 20 });
  const takeoverMs = Number((performance.now() - tClose1).toFixed(2));
  assert.ok(takeoverMs <= 2000, `D6 tab2 takeover after tab1 close must complete <= 2000 ms (got ${takeoverMs} ms)`);

  const d6PlayablePng = join(out, 'd6-tab2-playable.png');
  await tab2.screenshot({ path: d6PlayablePng });
  const tab2FinalObs = await observe(tab2);
  assert.equal(tab1Errors.length, 0, `tab1 pageerrors: ${tab1Errors.join('; ')}`);
  assert.equal(tab2Errors.length, 0, `tab2 pageerrors: ${tab2Errors.join('; ')}`);

  const d6Readback = {
    scenario: 'WO-4 D6 Dual-Tab Web Locks Queue',
    candidateSha: identity.gameSha,
    sdkDigest: identity.sdkDigest,
    trackedClean: identity.trackedClean,
    realModelCalls: 0,
    queueNoticeMs,
    queueNoticeBudgetMs: 1000,
    tab2QueuedStatus,
    tab2QueuedSaveStatus,
    tab2SendDisabledWhileQueued,
    takeoverMs,
    takeoverBudgetMs: 2000,
    tab2FinalRevision: tab2FinalObs?.revision ?? null,
    tab2FinalFrameId: tab2FinalObs?.frame?.frameId ?? null,
    screenshots: {
      queued: { path: d6QueuedPng, sha256: sha256(await readFile(d6QueuedPng)) },
      playable: { path: d6PlayablePng, sha256: sha256(await readFile(d6PlayablePng)) },
    },
    passed: true,
  };
  await writeFile(join(out, 'd6-readback.json'), JSON.stringify(d6Readback, null, 2) + '\n');
  await d6Context.close();

  // =========================================================================
  // PART 2: D4 <= 350 ms Tentative Wireframe (5 trials: 4 cancels + 1 3-segment commit)
  // =========================================================================
  const d4Context = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  const page = await d4Context.newPage();
  const d4Errors: string[] = [];
  page.on('pageerror', e => d4Errors.push(e.message));
  await page.goto(origin + '/', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => ((window as unknown as GameWindow).elsewhereObservation?.frame?.frameId ?? 0) > 0, { timeout: 30_000 });
  await page.waitForFunction(() => !(document.getElementById('send') as HTMLButtonElement | null)?.disabled, { timeout: 10_000 });
  // Ensure codex route is active (default is codex; open #scene-settings only if needed)
  const currentRoute = await page.evaluate(() => (document.getElementById('command-route') as HTMLSelectElement | null)?.value);
  if (currentRoute !== 'codex') {
    await page.click('#scene-settings-toggle');
    await page.selectOption('#command-route', 'codex');
    await page.click('#scene-settings-close');
  }
  await page.waitForFunction(() => !(document.getElementById('send') as HTMLButtonElement | null)?.disabled, { timeout: 10_000 });

  const clearReceiptSamplesMs: number[] = [];
  const tentativeWireframeSamplesMs: number[] = [];
  const trialDetails: object[] = [];
  const d4TentativePng = join(out, 'd4-tentative-wireframe.png');
  const d4AfterCancelPng = join(out, 'd4-after-cancel.png');
  const d4EarlyCoarsePng = join(out, 'd4-early-coarse.png');
  const d4CommittedPng = join(out, 'd4-authoritative-committed.png');

  for (let trial = 1; trial <= 5; trial++) {
    const isFinal3Seg = trial === 5;
    activeTurnMode = isFinal3Seg ? 'staged-3seg' : 'hold-for-cancel';
    const promptText = isFinal3Seg ? '造一个蓝色石拱门' : `造一个可推木箱 试次${trial}`;
    await page.fill('#command', promptText);

    // Measure synchronously from click in the browser so IPC overhead doesn't distort sub-100ms p95!
    const timing = await page.evaluate(async () => {
      const sendBtn = document.getElementById('send') as HTMLButtonElement;
      const inputEl = document.getElementById('command') as HTMLInputElement;
      const statusEl = document.getElementById('construction-status') as HTMLElement;
      const controlsEl = document.getElementById('construction-controls') as HTMLElement;
      const messagesEl = document.getElementById('messages') as HTMLElement;
      const beforeMsgCount = messagesEl.children.length;

      const t0 = performance.now();
      let clearReceiptMs = -1;
      let tentativeMs = -1;
      let tentativeStatusText = '';

      sendBtn.click();

      const check = () => {
        const now = performance.now();
        if (clearReceiptMs < 0 && inputEl.value === '' && messagesEl.children.length > beforeMsgCount) {
          clearReceiptMs = now - t0;
        }
        if (tentativeMs < 0 && !controlsEl.hidden && statusEl.dataset.segmentKind === 'tentative' && (statusEl.textContent ?? '').includes('暂定')) {
          tentativeMs = now - t0;
          tentativeStatusText = statusEl.textContent ?? '';
        }
      };

      check();
      await new Promise<void>((resolveWait, rejectWait) => {
        const deadline = performance.now() + 3000;
        const step = () => {
          check();
          if (clearReceiptMs >= 0 && tentativeMs >= 0) {
            resolveWait();
            return;
          }
          if (performance.now() > deadline) {
            rejectWait(new Error(`Timed out waiting for D4 clear/tentative: clear=${clearReceiptMs}, tentative=${tentativeMs}`));
            return;
          }
          requestAnimationFrame(step);
        };
        if (clearReceiptMs >= 0 && tentativeMs >= 0) resolveWait();
        else requestAnimationFrame(step);
      });

      return {
        clearReceiptMs: Number(clearReceiptMs.toFixed(2)),
        tentativeMs: Number(tentativeMs.toFixed(2)),
        tentativeStatusText,
      };
    });

    clearReceiptSamplesMs.push(timing.clearReceiptMs);
    tentativeWireframeSamplesMs.push(timing.tentativeMs);

    const obsDuringTentative = await observe(page);
    assert.equal(obsDuringTentative?.revision, 0, 'Tentative wireframe must perform 0 world writes');

    if (trial === 1) {
      await page.waitForTimeout(100);
      await page.screenshot({ path: d4TentativePng });
    }

    if (!isFinal3Seg) {
      // Cancel during tentative phase -> verify immediate cleanup + 0 writes + 0 ghosting
      await page.click('#construction-cancel');
      await page.waitForFunction(() => {
        const ctrl = document.getElementById('construction-controls');
        const st = document.getElementById('construction-status');
        const sendBtn = document.getElementById('send') as HTMLButtonElement | null;
        return Boolean(ctrl?.hidden && (st?.textContent ?? '') === '' && sendBtn && !sendBtn.disabled);
      }, { timeout: 10_000 });
      const obsAfterCancel = await observe(page);
      assert.equal(obsAfterCancel?.revision, 0, 'Cancelled tentative turn must leave revision=0');
      if (trial === 1) {
        await page.waitForTimeout(100);
        await page.screenshot({ path: d4AfterCancelPng });
      }
      trialDetails.push({ trial, mode: 'cancel-tentative', ...timing, revisionAfter: obsAfterCancel?.revision });
    } else {
      // 3-segment transition: tentative -> early-coarse -> authoritative -> committed
      assert.ok(releaseCoarse, 'proxy must be waiting for releaseCoarse');
      releaseCoarse!();
      await page.waitForFunction(() => document.getElementById('construction-status')?.dataset.segmentKind === 'early-coarse', { timeout: 10_000 });
      await page.waitForTimeout(120);
      await page.screenshot({ path: d4EarlyCoarsePng });

      assert.ok(releaseFinal, 'proxy must be waiting for releaseFinal');
      releaseFinal!();
      await page.waitForFunction(() => (window as unknown as GameWindow).elsewhereObservation?.revision === 1, { timeout: 25_000 });
      await page.waitForTimeout(150);
      await page.screenshot({ path: d4CommittedPng });
      const finalObs = await observe(page);
      assert.equal(finalObs?.revision, 1);
      assert.equal(finalObs?.structures.length, 1);
      trialDetails.push({
        trial,
        mode: '3-segment-commit',
        ...timing,
        segmentsObserved: ['tentative', 'early-coarse', 'authoritative'],
        revisionAfter: finalObs?.revision,
        structures: finalObs?.structures,
      });
    }
  }

  const clearReceiptP95Ms = percentile(clearReceiptSamplesMs, 95);
  const tentativeWireframeP95Ms = percentile(tentativeWireframeSamplesMs, 95);
  assert.ok(clearReceiptP95Ms <= 100, `D4 clear+receipt p95 must be <= 100 ms (got ${clearReceiptP95Ms} ms)`);
  assert.ok(tentativeWireframeP95Ms <= 350, `D4 tentative wireframe p95 must be <= 350 ms (got ${tentativeWireframeP95Ms} ms)`);
  assert.equal(d4Errors.length, 0, `D4 pageerrors: ${d4Errors.join('; ')}`);

  const d4Readback = {
    scenario: 'WO-4 D4 <=350ms Tentative Wireframe + 3-Segment Rebind',
    candidateSha: identity.gameSha,
    sdkDigest: identity.sdkDigest,
    trackedClean: identity.trackedClean,
    realModelCalls: 0,
    trialCount: 5,
    clearReceiptSamplesMs,
    clearReceiptP50Ms: percentile(clearReceiptSamplesMs, 50),
    clearReceiptP95Ms,
    clearReceiptBudgetP95Ms: 100,
    tentativeWireframeSamplesMs,
    tentativeWireframeP50Ms: percentile(tentativeWireframeSamplesMs, 50),
    tentativeWireframeP95Ms,
    tentativeWireframeBudgetP95Ms: 350,
    trials: trialDetails,
    screenshots: {
      tentative: { path: d4TentativePng, sha256: sha256(await readFile(d4TentativePng)) },
      afterCancel: { path: d4AfterCancelPng, sha256: sha256(await readFile(d4AfterCancelPng)) },
      earlyCoarse: { path: d4EarlyCoarsePng, sha256: sha256(await readFile(d4EarlyCoarsePng)) },
      committed: { path: d4CommittedPng, sha256: sha256(await readFile(d4CommittedPng)) },
    },
    passed: true,
  };
  await writeFile(join(out, 'd4-readback.json'), JSON.stringify(d4Readback, null, 2) + '\n');
  await d4Context.close();

  console.log(JSON.stringify({
    ok: true,
    d6: { queueNoticeMs, takeoverMs },
    d4: { clearReceiptP95Ms, tentativeWireframeP95Ms },
    out,
  }, null, 2));
} finally {
  await browser?.close();
  proxyServer?.close();
  lines.close();
  server.kill('SIGTERM');
}
