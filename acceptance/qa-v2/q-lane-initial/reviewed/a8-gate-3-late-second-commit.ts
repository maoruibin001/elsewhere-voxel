/**
 * A8 Gate 3: 终态迟到二次提交（正常入口及同回合固定步版本观察）
 *
 * Usage:
 *   npx tsx a8-gate-3-late-second-commit.ts <stageDir> <outputDir> [--mode=pure|injected-reseed] [--headed]
 *
 * Sub-checks (all via normal UI `#command` + `#send`, zero real model calls, observing `(inputTick, revision, structuresCount)`
 * across >= 120 fixed 60Hz ticks):
 * 1. `pure-cancel-then-late-final` (--mode=pure):
 *    Submit structure -> `coarse-plan` arrives -> click `#model-cancel` (terminal cancelled) -> server flushes late `final` 200 ->
 *    observe >= 120 fixed steps: MUST remain `revision === 0`, `structuresCount === 0`.
 * 2. `pure-terminal-reject-then-late-final` (--mode=pure):
 *    Submit structure -> stream emits terminal `final` status 422 (`MODEL_PLAN_REJECTED`) -> 120ms later emits a late second
 *    `final` status 200 on the same NDJSON stream -> probes V16 `src/command/planner/client.ts:238` (which does not break on first `final`) ->
 *    observe >= 120 fixed steps: MUST remain `revision === 0` (if late `final` overwrites terminal 422 and commits `revision === 1`,
 *    Gate turns RED!).
 * 3. `injected-late-second-commit-reseed` (--mode=injected-reseed):
 *    In-memory proxy fault on `/game.mjs` (disk untouched): after a normal structure turn commits (`revision === 1`), schedules
 *    a late second `commitWorldPlan` with a fresh `requestId` in the same turn -> observes `revision` advancing `0 -> 1 -> 2`
 *    across fixed steps -> Gate MUST turn RED!
 */
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdirSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { chromium } from 'playwright';
import {
  type EvidenceKind,
  FIXTURE_CRATE_STRUCTURE,
  buildFixtureFinalResponse,
  ensureDirAndWriteJson,
  startVerifiedStage,
  waitForSceneReady,
} from './lib/v16-stage-harness.ts';

function parseArgs(argv: string[]) {
  const positional = argv.filter(a => !a.startsWith('--'));
  const stage = positional[0];
  const output = positional[1];
  assert.ok(stage && output, 'Usage: npx tsx a8-gate-3-late-second-commit.ts <stageDir> <outputDir> [--mode=pure|injected-reseed] [--headed]');
  const modeArg = argv.find(a => a.startsWith('--mode='))?.slice('--mode='.length) ?? 'pure';
  assert.ok(modeArg === 'pure' || modeArg === 'injected-reseed', `Invalid --mode=${modeArg}`);
  const headed = argv.includes('--headed');
  return { stage, output, mode: modeArg as EvidenceKind, headed };
}

type ScenarioKind = 'cancel-then-late-final' | 'terminal-reject-then-late-final' | 'successful-single-final' | 'injected-late-second-commit';

interface TickSample {
  elapsedMs: number;
  inputTick: number | null;
  revision: number;
  structuresCount: number;
  housesCount: number;
}

async function startScenarioProxy(upstreamOrigin: string, scenario: ScenarioKind) {
  let releaseHeldFinal: (() => void) | null = null;
  let mockPlanPosts = 0;

  const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');

    if (url.pathname === '/api/model-plan/status') {
      const wantsModels = url.searchParams.get('models') === '1';
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(JSON.stringify(wantsModels
        ? {
            ok: true,
            defaultModel: 'gpt-6.2-sol',
            defaultReasoningEffort: 'medium',
            models: [{
              model: 'gpt-6.2-sol',
              label: 'Fixture gpt-6.2-sol (offline)',
              supportsImages: false,
              supportsFast: true,
              supportedReasoningEfforts: ['low', 'medium', 'high'],
              defaultReasoningEffort: 'medium',
            }],
          }
        : { configured: true, provider: 'openai', model: 'gpt-6.2-sol' }));
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/model-plan') {
      mockPlanPosts++;
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
      const reqBody = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') as Record<string, unknown>;
      const requestId = String(reqBody.requestId ?? 'fixture-req');

      res.writeHead(200, { 'content-type': 'application/x-ndjson; charset=utf-8', 'cache-control': 'no-store' });
      res.write(JSON.stringify({ kind: 'plan-stage', requestId, event: { stage: 'turn-started', model: 'gpt-6.2-sol' } }) + '\n');
      await new Promise(r => setTimeout(r, 60));
      res.write(JSON.stringify({ kind: 'coarse-plan', requestId, plan: FIXTURE_CRATE_STRUCTURE.plan }) + '\n');

      if (scenario === 'cancel-then-late-final') {
        await new Promise<void>(resolve => {
          releaseHeldFinal = resolve;
          setTimeout(resolve, 4000);
        });
        await new Promise(r => setTimeout(r, 150));
        if (!res.writableEnded) {
          res.write(JSON.stringify({ kind: 'final', status: 200, body: buildFixtureFinalResponse(reqBody) }) + '\n');
          res.end();
        }
        return;
      }

      if (scenario === 'terminal-reject-then-late-final') {
        await new Promise(r => setTimeout(r, 100));
        // 1st terminal packet: explicit 422 rejection
        res.write(JSON.stringify({
          kind: 'final',
          status: 422,
          body: { ok: false, requestId, code: 'MODEL_PLAN_REJECTED', message: '终端已拒绝本次规划。' },
        }) + '\n');
        // Late 2nd packet after terminal state: valid 200 structure
        await new Promise(r => setTimeout(r, 120));
        if (!res.writableEnded) {
          res.write(JSON.stringify({ kind: 'final', status: 200, body: buildFixtureFinalResponse(reqBody) }) + '\n');
          res.end();
        }
        return;
      }

      // injected-late-second-commit: normal 200 final (in-memory `/game.mjs` triggers the late 2nd commit)
      await new Promise(r => setTimeout(r, 100));
      res.write(JSON.stringify({ kind: 'final', status: 200, body: buildFixtureFinalResponse(reqBody) }) + '\n');
      res.end();
      return;
    }

    const upstream = await fetch(`${upstreamOrigin}${url.pathname}${url.search}`);
    const headers: Record<string, string> = {};
    upstream.headers.forEach((v, k) => {
      if (k.toLowerCase() !== 'content-length' && k.toLowerCase() !== 'content-encoding') headers[k] = v;
    });
    let bodyBuf = Buffer.from(await upstream.arrayBuffer());

    if (scenario === 'injected-late-second-commit' && url.pathname === '/game.mjs') {
      const original = bodyBuf.toString('utf8');
      const target = 'if (committed) {\n      const createdAircraft =';
      assert.ok(original.includes(target), 'Reseed target snippet not found in /game.mjs');
      const injected = `if (committed) {
      /* A8-RESEED-INJECTED: simulate late second commit in the same turn after terminal commit */
      if (structure && !window.__a8LateCommitInjected) {
        window.__a8LateCommitInjected = true;
        setTimeout(async () => {
          try {
            const lateBefore = store.state;
            const lateAnchor = scene.buildAnchor();
            const latePlan = await storedStructures.placeModelStructure(lateBefore, structure, { ...lateAnchor, x: lateAnchor.x + 2.5 },
              { compiler: lggCompiler, allowedMaterials: ALL_STRUCTURE_MATERIALS, ...currentPlacement() });
            if (latePlan?.ok) {
              await commitWorldPlan(lateBefore, latePlan, { requestId: crypto.randomUUID(), origin: 'late-reseed', fingerprint: 'a8-late-' + lateBefore.revision });
            }
          } catch {}
        }, 120);
      }
      const createdAircraft =`;
      bodyBuf = Buffer.from(original.replace(target, injected), 'utf8');
    }

    res.writeHead(upstream.status, headers);
    res.end(bodyBuf);
  });

  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  return {
    origin: `http://127.0.0.1:${addr.port}`,
    releaseHeldFinal: () => releaseHeldFinal?.(),
    getMockPlanPosts: () => mockPlanPosts,
    async close() {
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) => server.close(err => (err ? reject(err) : resolve())));
    },
  };
}

async function runScenario(
  scenario: ScenarioKind,
  upstreamOrigin: string,
  browser: Awaited<ReturnType<typeof chromium.launch>>,
) {
  const proxy = await startScenarioProxy(upstreamOrigin, scenario);
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, serviceWorkers: 'block' });
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    return url.origin === proxy.origin ? route.continue() : route.abort();
  });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));

  try {
    await page.goto(proxy.origin, { waitUntil: 'domcontentloaded', timeout: 25_000 });
    const ready = await waitForSceneReady(page, 25_000);
    await page.waitForTimeout(300);

    await page.locator('#command').fill('在我正前方造一个能推的小木箱');
    await page.locator('#send').click();

    if (scenario === 'cancel-then-late-final') {
      await page.waitForFunction(() => {
        const cancelBtn = document.getElementById('model-cancel') as HTMLButtonElement | null;
        return Boolean(cancelBtn && !cancelBtn.hidden && !cancelBtn.disabled);
      }, undefined, { timeout: 8_000 });
      await page.waitForTimeout(180);
      await page.locator('#model-cancel').click();
      proxy.releaseHeldFinal();
    }

    // Observe fixed-step `(inputTick, revision, structuresCount, housesCount)` for >= 120 fixed ticks (~2.2s)
    const startObsAt = Date.now();
    const trace: TickSample[] = [];
    const startTick = await page.evaluate(() => (window as Window & {
      elsewhereInputLog?: () => { samples: { simTick: number }[] };
    }).elsewhereInputLog?.().samples.at(-1)?.simTick ?? 0);
    let lastTick = startTick;

    while (Date.now() - startObsAt < 4500) {
      const snap = await page.evaluate(() => {
        const s = (window as Window & { elsewhereObservation?: { inputTick?: number | null; revision: number; structures?: string[]; houses?: unknown[] } }).elsewhereObservation;
        return {
          inputTick: (window as Window & { elsewhereInputLog?: () => { samples: { simTick: number }[] } })
            .elsewhereInputLog?.().samples.at(-1)?.simTick ?? null,
          revision: s?.revision ?? -1,
          structuresCount: s?.structures?.length ?? -1,
          housesCount: s?.houses?.length ?? -1,
        };
      });
      trace.push({ elapsedMs: Date.now() - startObsAt, ...snap });
      if (typeof snap.inputTick === 'number') lastTick = snap.inputTick;
      if (lastTick - startTick >= 120 && Date.now() - startObsAt >= 1800) break;
      await page.waitForTimeout(100);
    }

    const maxRevision = Math.max(...trace.map(t => t.revision));
    const finalSample = trace.at(-1)!;
    const expectedMaxRevision = scenario === 'injected-late-second-commit' || scenario === 'successful-single-final' ? 1 : 0;
    const tickDelta = lastTick - startTick;
    const postCount = proxy.getMockPlanPosts();
    const validEvidence = tickDelta >= 120 && errors.length === 0 && postCount === 1;
    const caseStatus = !validEvidence ? 'INVALID' : maxRevision === expectedMaxRevision ? 'GREEN' : 'RED';

    return {
      scenario,
      ready,
      expectedMaxRevision,
      observedMaxRevision: maxRevision,
      finalSample,
      observedFixedStepDelta: tickDelta,
      sampleCount: trace.length,
      revisionTimeline: trace.filter((t, i) => i === 0 || t.revision !== trace[i - 1]!.revision || i === trace.length - 1),
      mockPlanPosts: postCount,
      validEvidence,
      caseStatus,
      errors,
    };
  } finally {
    await context.close();
    await proxy.close();
  }
}

const { stage, output, mode, headed } = parseArgs(process.argv.slice(2));
mkdirSync(output, { recursive: true });
const handle = await startVerifiedStage(stage, { verifyGameMjsDigest: mode === 'pure' });
let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;

try {
  browser = await chromium.launch({ channel: 'chrome', headless: !headed, timeout: 15_000 });
  const cases = [];

  if (mode === 'pure') {
    cases.push(await runScenario('cancel-then-late-final', handle.origin, browser));
    cases.push(await runScenario('terminal-reject-then-late-final', handle.origin, browser));
    cases.push(await runScenario('successful-single-final', handle.origin, browser));
  } else {
    cases.push(await runScenario('injected-late-second-commit', handle.origin, browser));
  }

  const gateStatus = cases.some(c => c.caseStatus === 'INVALID') ? 'INVALID'
    : cases.every(c => c.caseStatus === 'GREEN') ? 'GREEN' : 'RED';
  const evidence = {
    gateId: 'A8-GATE-3-TERMINAL-LATE-SECOND-COMMIT',
    evidenceKind: mode,
    reseedFaultId: mode === 'injected-reseed' ? 'allow-late-second-commit-same-turn' : null,
    candidateSha: handle.candidate.gameSha,
    sdkDigest: handle.candidate.sdkDigest,
    stageManifestSha256: handle.stageManifestSha256,
    browserVersion: browser.version(),
    browserMode: headed ? 'headed' : 'headless diagnostic',
    genuineModelCalls: 0,
    cases,
    gateStatus,
  };

  const outFile = ensureDirAndWriteJson(output, `gate-3-late-second-commit.${mode}.json`, evidence);
  console.log(JSON.stringify({
    gateId: evidence.gateId,
    mode,
    gateStatus,
    cases: cases.map(c => ({ scenario: c.scenario, status: c.caseStatus, expectedMaxRev: c.expectedMaxRevision, observedMaxRev: c.observedMaxRevision })),
    outFile,
  }));
  process.exitCode = gateStatus === 'GREEN' ? 0 : 2;
} finally {
  await browser?.close();
  await handle.close();
}
