/**
 * A8 Gate 2: 取消后粗框残影（纯 V16 建造取消正对照 + 规划期早取消探针 + 回种注入红灯对照）
 *
 * Usage:
 *   npx tsx a8-gate-2-cancel-ghost.ts <stageDir> <outputDir> [--mode=pure|injected-reseed] [--headed]
 *
 * Sub-checks:
 * 1. `pure-build-cancel` (when --mode=pure):
 *    Submits a controlled offline structure fixture -> coarse wireframe appears -> clicks `#construction-cancel`
 *    during staged construction -> waits 350ms with zero player input -> verifies `revision === 0`, `structures.length === 0`,
 *    and cyan wireframe pixel delta vs pre-submit baseline drops back to <= 15 pixels (V16 positive control: GREEN).
 * 2. `pure-early-planning-cancel` (when --mode=pure):
 *    Streams `coarse-plan` via a local chunked HTTP proxy (zero paid calls) so wireframe appears while `final` is still held ->
 *    clicks `#model-cancel` -> waits 350ms with zero player input -> measures whether cyan wireframe ghost pixels remain on canvas
 *    (probes the `game.mjs:1997` missing `scene.renderCommitted()` redraw gap on pure V16).
 * 3. `injected-ghost-reseed` (when --mode=injected-reseed):
 *    Re-seeds the classic ghosting bug on the build-cancel path by intercepting `scene.renderCommitted()` / `constructionPreview`
 *    redraw suppression via a local proxy modifying `/game.mjs` in memory (never touching disk!) so closing construction does NOT
 *    trigger `await scene.renderCommitted()`. Gate MUST detect residual cyan wireframe pixels and flip RED!
 */
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { join } from 'node:path';
import { chromium } from 'playwright';
import {
  type EvidenceKind,
  FIXTURE_CRATE_STRUCTURE,
  buildFixtureFinalResponse,
  ensureDirAndWriteJson,
  decodePngRgba,
  sha256Hex,
  startVerifiedStage,
  waitForSceneReady,
} from './lib/v16-stage-harness.ts';

function parseArgs(argv: string[]) {
  const positional = argv.filter(a => !a.startsWith('--'));
  const stage = positional[0];
  const output = positional[1];
  assert.ok(stage && output, 'Usage: npx tsx a8-gate-2-cancel-ghost.ts <stageDir> <outputDir> [--mode=pure|injected-reseed] [--headed]');
  const modeArg = argv.find(a => a.startsWith('--mode='))?.slice('--mode='.length) ?? 'pure';
  assert.ok(modeArg === 'pure' || modeArg === 'injected-reseed', `Invalid --mode=${modeArg}`);
  const headed = argv.includes('--headed');
  return { stage, output, mode: modeArg as EvidenceKind, headed };
}

interface ProxyConfig {
  upstreamOrigin: string;
  holdFinalAfterCoarse: boolean;
  injectOmitCancelRedraw: boolean;
}

/**
 * Local chunked HTTP proxy in front of the V16 stage server:
 * - Forwards all static assets from upstream stage (optionally injecting the A8 reseed fault into `/game.mjs` in memory ONLY)
 * - Serves `/api/model-plan/status` and true chunked NDJSON `/api/model-plan` with 0 real model calls
 */
async function startLocalFixtureProxy(cfg: ProxyConfig) {
  let releaseHeldFinal: (() => void) | null = null;
  let coarseEmittedResolve: (() => void) | null = null;
  const coarseEmitted = new Promise<void>(r => { coarseEmittedResolve = r; });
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
      await new Promise(r => setTimeout(r, 80));
      res.write(JSON.stringify({ kind: 'coarse-plan', requestId, plan: FIXTURE_CRATE_STRUCTURE.plan }) + '\n');
      coarseEmittedResolve?.();

      if (cfg.holdFinalAfterCoarse) {
        await new Promise<void>(resolve => {
          releaseHeldFinal = resolve;
          req.on('close', resolve);
          setTimeout(resolve, 6000);
        });
      } else {
        await new Promise(r => setTimeout(r, 120));
      }

      if (!res.writableEnded) {
        res.write(JSON.stringify({ kind: 'final', status: 200, body: buildFixtureFinalResponse(reqBody) }) + '\n');
        res.end();
      }
      return;
    }

    // Forward static stage assets
    const upstream = await fetch(`${cfg.upstreamOrigin}${url.pathname}${url.search}`);
    const headers: Record<string, string> = {};
    upstream.headers.forEach((v, k) => {
      if (k.toLowerCase() !== 'content-length' && k.toLowerCase() !== 'content-encoding') headers[k] = v;
    });
    let bodyBuf = Buffer.from(await upstream.arrayBuffer());

    if (cfg.injectOmitCancelRedraw && url.pathname === '/chunks/chunk-6TU5IPJH.js') {
      const original = bodyBuf.toString('utf8');
      const target = 'frame.release(owner);';
      assert.equal(original.split(target).length, 2, 'Expected exactly one construction overlay ownership release');
      const patched = original.replace(
        target,
        '/* A8 reseed: do not release the real editor overlay owner */ void owner;',
      );
      bodyBuf = Buffer.from(patched, 'utf8');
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
    coarseEmitted,
    releaseHeldFinal: () => releaseHeldFinal?.(),
    getMockPlanPosts: () => mockPlanPosts,
    async close() {
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) => server.close(err => (err ? reject(err) : resolve())));
    },
  };
}

function wireMaskEvidence(baseline: Uint8Array, wire: Uint8Array, check: Uint8Array) {
  const base = decodePngRgba(baseline);
  const preview = decodePngRgba(wire);
  const sample = decodePngRgba(check);
  assert.equal(preview.width, base.width);
  assert.equal(sample.width, base.width);
  assert.equal(preview.height, base.height);
  assert.equal(sample.height, base.height);
  const cyan = (a: Uint8Array, i: number) =>
    a[i]! < 140 && a[i+1]! > 155 && a[i+2]! > 155 && a[i+1]! - a[i]! > 50 && a[i+2]! - a[i]! > 50;
  let maskPixels = 0;
  let cyanDeltaPixels = 0;
  for (let y = Math.floor(.32 * base.height); y < .49 * base.height; y++) {
    for (let x = Math.floor(.45 * base.width); x < .56 * base.width; x++) {
      const offset = (y * base.width + x) * 4;
      if (!cyan(preview.rgba, offset) || cyan(base.rgba, offset)) continue;
      maskPixels++;
      if (cyan(sample.rgba, offset)) cyanDeltaPixels++;
    }
  }
  return {maskPixels, cyanDeltaPixels, roi:[.45,.32,.56,.49]};
}

async function runCancelCase(
  label: string,
  upstreamOrigin: string,
  browser: Awaited<ReturnType<typeof chromium.launch>>,
  outputDir: string,
  opts: { cancelKind: 'construction-cancel' | 'model-cancel'; injectOmitCancelRedraw: boolean },
) {
  const proxy = await startLocalFixtureProxy({
    upstreamOrigin,
    holdFinalAfterCoarse: opts.cancelKind === 'model-cancel',
    injectOmitCancelRedraw: opts.injectOmitCancelRedraw,
  });

  const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, serviceWorkers: 'block' });
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    return url.origin === proxy.origin ? route.continue() : route.abort();
  });

  const page = await context.newPage();
  const gameRequest = page.waitForResponse(response =>
    response.url() === proxy.origin + '/chunks/chunk-6TU5IPJH.js' && response.ok());
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));

  try {
    await page.goto(proxy.origin, { waitUntil: 'domcontentloaded', timeout: 25_000 });
    const ready = await waitForSceneReady(page, 25_000);
    const rendererChunkSha256 = sha256Hex(await (await gameRequest).body());
    // Ensure model catalog has settled so `codex` route is selectable
    await page.waitForTimeout(300);

    // Baseline canvas screenshot BEFORE submitting command
    const canvasLocator = page.locator('#world');
    const baselinePng = await canvasLocator.screenshot();
    writeFileSync(join(outputDir, `gate-2-${label}-baseline.png`), baselinePng);

    // Submit via normal UI
    await page.locator('#command').fill('在我正前方造一个能推的小木箱');
    await page.locator('#send').click();

    // Wait until coarse wireframe preview is rendered on canvas
    await page.waitForFunction(() => {
      const status = document.getElementById('construction-status')?.textContent ?? '';
      const controlsHidden = (document.getElementById('construction-controls') as HTMLElement | null)?.hidden ?? true;
      return !controlsHidden && (status.includes('施工范围已显示') || status.includes('正在逐段施工'));
    }, undefined, { timeout: 10_000 });

    const previewPng = await canvasLocator.screenshot();
    writeFileSync(join(outputDir, `gate-2-${label}-preview.png`), previewPng);
    const previewDiff = wireMaskEvidence(baselinePng, previewPng, previewPng);

    // Trigger cancel via normal UI button
    if (opts.cancelKind === 'model-cancel') {
      await page.locator('#model-cancel').click();
      proxy.releaseHeldFinal();
    } else {
      await page.locator('#construction-cancel').click();
    }

    // Wait for UI to return to idle/cancelled with NO player movement input
    await page.waitForFunction(() => {
      const controlsHidden = (document.getElementById('construction-controls') as HTMLElement | null)?.hidden ?? true;
      const send = document.getElementById('send') as HTMLButtonElement | null;
      return controlsHidden && Boolean(send && !send.disabled);
    }, undefined, { timeout: 10_000 });
    await page.waitForTimeout(350);

    const afterCancelPng = await canvasLocator.screenshot();
    writeFileSync(join(outputDir, `gate-2-${label}-after-cancel.png`), afterCancelPng);
    const afterCancelDiff = wireMaskEvidence(baselinePng, previewPng, afterCancelPng);

    const obs = await page.evaluate(() => {
      const state = (window as Window & { elsewhereObservation?: { revision: number; structures?: string[]; frame?: { editorAssistance?: boolean } } }).elsewhereObservation;
      return {
        revision: state?.revision ?? -1,
        structuresCount: state?.structures?.length ?? -1,
        editorAssistance: state?.frame?.editorAssistance ?? null,
        modelStatus: document.getElementById('model-status')?.textContent ?? '',
      };
    });

    const wireframeWasVisible = previewDiff.cyanDeltaPixels >= 40;
    const ghostCleared = afterCancelDiff.cyanDeltaPixels <= 15;
    const zeroWrite = obs.revision === 0 && obs.structuresCount === 0;
    const caseStatus = wireframeWasVisible && ghostCleared && zeroWrite && errors.length === 0 ? 'GREEN' : 'RED';

    return {
      caseLabel: label,
      cancelKind: opts.cancelKind,
      injectOmitCancelRedraw: opts.injectOmitCancelRedraw,
      ready,
      rendererChunkSha256,
      previewDiff,
      afterCancelDiff,
      wireframeWasVisible,
      ghostCleared,
      zeroWrite,
      obs,
      mockPlanPosts: proxy.getMockPlanPosts(),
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
    // 1) Pure V16 build-cancel positive control (expected GREEN)
    cases.push(await runCancelCase('pure-build-cancel', handle.origin, browser, output, {
      cancelKind: 'construction-cancel',
      injectOmitCancelRedraw: false,
    }));
    // 2) Pure V16 early-planning cancel probe (checks `game.mjs:1997` redraw gap)
    cases.push(await runCancelCase('pure-early-planning-cancel', handle.origin, browser, output, {
      cancelKind: 'model-cancel',
      injectOmitCancelRedraw: false,
    }));
  } else {
    // Re-seeded ghosting defect on build-cancel path (expected RED)
    cases.push(await runCancelCase('injected-ghost-reseed', handle.origin, browser, output, {
      cancelKind: 'construction-cancel',
      injectOmitCancelRedraw: true,
    }));
  }

  const gateStatus = cases.every(c => c.caseStatus === 'GREEN') ? 'GREEN' : 'RED';
  const evidence = {
    gateId: 'A8-GATE-2-CANCEL-ROUGH-BOX-GHOST',
    evidenceKind: mode,
    reseedFaultId: mode === 'injected-reseed' ? 'retain-editor-assistance-owner-on-cancel' : null,
    candidateSha: handle.candidate.gameSha,
    sdkDigest: handle.candidate.sdkDigest,
    stageManifestSha256: handle.stageManifestSha256,
    browserVersion: browser.version(),
    browserMode: headed ? 'headed' : 'headless diagnostic',
    genuineModelCalls: 0,
    cases,
    gateStatus,
  };

  const outFile = ensureDirAndWriteJson(output, `gate-2-cancel-ghost.${mode}.json`, evidence);
  console.log(JSON.stringify({
    gateId: evidence.gateId,
    mode,
    gateStatus,
    cases: cases.map(c => ({ label: c.caseLabel, status: c.caseStatus, previewCyan: c.previewDiff.cyanDeltaPixels, afterCyan: c.afterCancelDiff.cyanDeltaPixels })),
    outFile,
  }));
  process.exitCode = gateStatus === 'GREEN' ? 0 : 2;
} finally {
  await browser?.close();
  await handle.close();
}
