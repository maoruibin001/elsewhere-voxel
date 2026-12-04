/**
 * A7 度量校准：外部录屏逐帧测“回车到线框出现”，与内部时间戳对比（偏差 <= 2 帧）
 *
 * Usage:
 *   npx tsx a7-wireframe-calibration.ts <stageDir> <outputDir> [--samples=5] [--headed]
 *
 * Design (reuses V16 cold-start `measure.ts` stage & server conventions, 0 real model calls,
 * sequential execution — do NOT run concurrently with GPU performance suite):
 * - Intercepts `/api/model-plan` with a deterministic local chunked NDJSON stream (`coarse-plan` at +350ms,
 *   `final` at +1400ms) so the cyan rough-box wireframe (`[.08, .82, .95, 1]`) renders deterministically.
 * - Starts CDP `Page.startScreencast` (`format: 'png'`, `everyNthFrame: 1`) BEFORE pressing `Enter` on `#command`.
 * - Anchors `enterAtEpochMs` (Date.now()) and browser `enterAtPerfMs` (`performance.now()`) right at `keydown Enter`.
 * - Decodes each external screencast PNG frame in Node and locates the exact first external frame where cyan
 *   wireframe pixels (`cyanDeltaPixels >= 40`) appear compared to the pre-Enter baseline frame.
 * - Reads internal telemetry `window.elsewhereP0Telemetry().creationSamples.at(-1).t2CoarseMs` and computes:
 *     deltaMs = externalEnterToWireframeMs - internalT2CoarseMs
 *     deltaFrames60Hz = Math.abs(deltaMs) / (1000 / 60)
 * - Gate passes when all samples succeed and `maxDeltaFrames60Hz <= 2` (EXPERT-execution-plan-v2.md §2 A7).
 */
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { join } from 'node:path';
import { chromium } from 'playwright';
import {
  FIXTURE_CRATE_STRUCTURE,
  buildFixtureFinalResponse,
  ensureDirAndWriteJson,
  measureCyanWireframeDiff,
  startVerifiedStage,
  waitForSceneReady,
} from './lib/v16-stage-harness.ts';

function parseArgs(argv: string[]) {
  const positional = argv.filter(a => !a.startsWith('--'));
  const stage = positional[0];
  const output = positional[1];
  assert.ok(stage && output, 'Usage: npx tsx a7-wireframe-calibration.ts <stageDir> <outputDir> [--samples=5] [--headed]');
  const samples = Number(argv.find(a => a.startsWith('--samples='))?.slice('--samples='.length) ?? 5);
  assert.ok(Number.isInteger(samples) && samples >= 1 && samples <= 30, `--samples must be 1..30`);
  const headed = argv.includes('--headed');
  return { stage, output, samples, headed };
}

async function startCalibrationProxy(upstreamOrigin: string) {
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
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
      const reqBody = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') as Record<string, unknown>;
      const requestId = String(reqBody.requestId ?? 'a7-req');
      res.writeHead(200, { 'content-type': 'application/x-ndjson; charset=utf-8', 'cache-control': 'no-store' });
      res.write(JSON.stringify({ kind: 'plan-stage', requestId, event: { stage: 'turn-started', model: 'gpt-6.2-sol' } }) + '\n');
      await new Promise(r => setTimeout(r, 350));
      res.write(JSON.stringify({ kind: 'coarse-plan', requestId, plan: FIXTURE_CRATE_STRUCTURE.plan }) + '\n');
      await new Promise(r => setTimeout(r, 900));
      if (!res.writableEnded) {
        res.write(JSON.stringify({ kind: 'final', status: 200, body: buildFixtureFinalResponse(reqBody) }) + '\n');
        res.end();
      }
      return;
    }

    const upstream = await fetch(`${upstreamOrigin}${url.pathname}${url.search}`);
    const headers: Record<string, string> = {};
    upstream.headers.forEach((v, k) => {
      if (k.toLowerCase() !== 'content-length' && k.toLowerCase() !== 'content-encoding') headers[k] = v;
    });
    res.writeHead(upstream.status, headers);
    res.end(Buffer.from(await upstream.arrayBuffer()));
  });

  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  return {
    origin: `http://127.0.0.1:${addr.port}`,
    async close() {
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) => server.close(err => (err ? reject(err) : resolve())));
    },
  };
}

interface ScreencastFrame {
  readonly receivedEpochMs: number;
  readonly metadataTimestampMs: number | null;
  readonly png: Uint8Array;
}

const { stage, output, samples, headed } = parseArgs(process.argv.slice(2));
mkdirSync(output, { recursive: true });
const handle = await startVerifiedStage(stage, { verifyGameMjsDigest: true });
const proxy = await startCalibrationProxy(handle.origin);

interface CalibrationRow {
  sample: number;
  enterEpochMs: number;
  externalWireframeEpochMs: number | null;
  externalEnterToWireframeMs: number | null;
  internalT2CoarseMs: number | null;
  internalT1ReceiptMs: number | null;
  deltaMs: number | null;
  deltaFrames60Hz: number | null;
  screencastFramesCaptured: number;
  firstWireframeCyanPixels: number | null;
  within2Frames: boolean;
  errors: string[];
}

const rows: CalibrationRow[] = [];
let browserVersion = 'unknown';

try {
  for (let sample = 1; sample <= samples; sample++) {
    const errors: string[] = [];
    const frames: ScreencastFrame[] = [];
    let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
    const row: CalibrationRow = {
      sample,
      enterEpochMs: 0,
      externalWireframeEpochMs: null,
      externalEnterToWireframeMs: null,
      internalT2CoarseMs: null,
      internalT1ReceiptMs: null,
      deltaMs: null,
      deltaFrames60Hz: null,
      screencastFramesCaptured: 0,
      firstWireframeCyanPixels: null,
      within2Frames: false,
      errors,
    };

    try {
      browser = await chromium.launch({ channel: 'chrome', headless: !headed, timeout: 15_000 });
      browserVersion = browser.version();
      const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, serviceWorkers: 'block' });
      await context.route('**/*', route => {
        const url = new URL(route.request().url());
        return url.origin === proxy.origin ? route.continue() : route.abort();
      });

      const page = await context.newPage();
      page.on('pageerror', e => errors.push(e.message));
      await page.goto(proxy.origin, { waitUntil: 'domcontentloaded', timeout: 25_000 });
      await waitForSceneReady(page, 25_000);
      await page.waitForTimeout(300);

      // Prepare command text BEFORE starting external screencast
      const input = page.locator('#command');
      await input.fill('在我正前方造一个能推的小木箱');
      await input.focus();

      const cdp = await context.newCDPSession(page);
      cdp.on('Page.screencastFrame', async (ev: { data: string; metadata?: { timestamp?: number }; sessionId: number }) => {
        const receivedEpochMs = Date.now();
        frames.push({
          receivedEpochMs,
          metadataTimestampMs: typeof ev.metadata?.timestamp === 'number' ? ev.metadata.timestamp * 1000 : null,
          png: Buffer.from(ev.data, 'base64'),
        });
        try {
          await cdp.send('Page.screencastFrameAck', { sessionId: ev.sessionId });
        } catch {}
      });

      await cdp.send('Page.startScreencast', { format: 'png', everyNthFrame: 1 });
      // Wait for at least 1 baseline external frame before pressing Enter
      const waitBaseDeadline = Date.now() + 2000;
      while (frames.length < 1 && Date.now() < waitBaseDeadline) {
        await page.waitForTimeout(30);
      }
      assert.ok(frames.length >= 1, 'Failed to capture baseline external screencast frame');
      const baselineFrame = frames[frames.length - 1]!;

      // Press Enter and record exact wall-clock anchor
      row.enterEpochMs = Date.now();
      await page.keyboard.press('Enter');

      // Wait until internal t2CoarseMs is populated AND at least 300ms more for external screencast to flush
      await page.waitForFunction(() => {
        const t = (window as Window & { elsewhereP0Telemetry?: () => { creationSamples?: { t2CoarseMs: number | null }[] } }).elsewhereP0Telemetry?.();
        const last = t?.creationSamples?.at(-1);
        return Boolean(last && typeof last.t2CoarseMs === 'number');
      }, undefined, { timeout: 10_000 });
      await page.waitForTimeout(350);
      await cdp.send('Page.stopScreencast');

      const telemetry = await page.evaluate(() => {
        const t = (window as Window & { elsewhereP0Telemetry?: () => { creationSamples?: { t1ReceiptMs: number | null; t2CoarseMs: number | null }[] } }).elsewhereP0Telemetry?.();
        return t?.creationSamples?.at(-1) ?? null;
      });
      row.internalT1ReceiptMs = telemetry?.t1ReceiptMs ?? null;
      row.internalT2CoarseMs = telemetry?.t2CoarseMs ?? null;
      row.screencastFramesCaptured = frames.length;

      // Scan external frames captured AFTER Enter for the first frame displaying the cyan wireframe
      const postEnterFrames = frames.filter(f => f.receivedEpochMs >= row.enterEpochMs);
      for (const frame of postEnterFrames) {
        const diff = measureCyanWireframeDiff(baselineFrame.png, frame.png);
        if (diff.cyanDeltaPixels >= 40) {
          const tsMs = frame.metadataTimestampMs ?? frame.receivedEpochMs;
          row.externalWireframeEpochMs = Math.round(tsMs * 100) / 100;
          row.externalEnterToWireframeMs = Math.round((tsMs - row.enterEpochMs) * 100) / 100;
          row.firstWireframeCyanPixels = diff.cyanDeltaPixels;
          if (sample === 1) {
            writeFileSync(join(output, 'a7-sample1-baseline.png'), baselineFrame.png);
            writeFileSync(join(output, 'a7-sample1-first-wireframe.png'), frame.png);
          }
          break;
        }
      }

      if (row.externalEnterToWireframeMs !== null && row.internalT2CoarseMs !== null) {
        row.deltaMs = Math.round((row.externalEnterToWireframeMs - row.internalT2CoarseMs) * 100) / 100;
        row.deltaFrames60Hz = Math.round((Math.abs(row.deltaMs) / (1000 / 60)) * 100) / 100;
        row.within2Frames = row.deltaFrames60Hz <= 2;
      }
    } catch (err) {
      errors.push(String(err));
    } finally {
      await browser?.close();
    }

    rows.push(row);
    appendFileSync(join(output, 'a7-calibration-samples.jsonl'), JSON.stringify(row) + '\n');
    console.log(JSON.stringify({
      sample,
      externalMs: row.externalEnterToWireframeMs,
      internalT2CoarseMs: row.internalT2CoarseMs,
      deltaMs: row.deltaMs,
      deltaFrames60Hz: row.deltaFrames60Hz,
      within2Frames: row.within2Frames,
    }));
  }

  const valid = rows.filter(r => r.errors.length === 0 && r.deltaFrames60Hz !== null);
  const maxDeltaFrames60Hz = valid.length ? Math.max(...valid.map(r => r.deltaFrames60Hz!)) : null;
  const meanDeltaMs = valid.length
    ? Math.round((valid.reduce((acc, r) => acc + r.deltaMs!, 0) / valid.length) * 100) / 100
    : null;
  const calibrationPassed = valid.length === rows.length && maxDeltaFrames60Hz !== null && maxDeltaFrames60Hz <= 2;

  const summary = {
    taskId: 'A7-WIREFRAME-CALIBRATION',
    evidenceKind: 'pure',
    candidateSha: handle.candidate.gameSha,
    sdkDigest: handle.candidate.sdkDigest,
    stageManifestSha256: handle.stageManifestSha256,
    browserVersion,
    browserMode: headed ? 'headed' : 'headless diagnostic',
    genuineModelCalls: 0,
    samples: rows.length,
    successful: valid.length,
    meanDeltaMs,
    maxDeltaFrames60Hz,
    thresholdFrames60Hz: 2,
    calibrationPassed,
  };

  const outFile = ensureDirAndWriteJson(output, 'a7-calibration-summary.json', summary);
  console.log(JSON.stringify({ ...summary, outFile }));
  process.exitCode = calibrationPassed ? 0 : 2;
} finally {
  await proxy.close();
  await handle.close();
}
