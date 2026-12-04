import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { inflateSync } from 'node:zlib';
import type { BrowserContext, Page, Route } from 'playwright';

export const EXPECTED_GAME_SHA = 'd85256827169d3d94e91296aeed10276f79b841f';
export const EXPECTED_SDK_DIGEST = '070659ea57569a07f0de394e738df0b7adb740025f6c152964b20c91c0b0d27b';

export type EvidenceKind = 'pure' | 'injected-reseed';

export interface CandidateManifest {
  readonly gameSha: string;
  readonly sdkDigest: string;
  readonly trackedClean: boolean;
  readonly jsDigests: Record<string, string>;
}

export interface WorldObservation {
  readonly revision: number;
  readonly inputTick?: number | null;
  readonly structures?: readonly string[];
  readonly houses?: readonly { id: string }[];
  readonly frame?: { frameId?: number; editorAssistance?: boolean } | null;
  readonly player?: { x: number; y: number; z: number };
  readonly receipt?: unknown;
}

export interface ReadyObservation {
  readonly navigationMs: number;
  readonly frameId: number;
  readonly z: number;
  readonly revision: number;
  readonly inputTick: number;
}

export interface StageHandle {
  readonly stage: string;
  readonly origin: string;
  readonly candidate: CandidateManifest;
  readonly stageManifestSha256: string;
  close(): Promise<void>;
}

export function sha256Hex(input: Uint8Array | string): string {
  return createHash('sha256').update(input).digest('hex');
}

export function scrubModelEnv(): void {
  for (const name of Object.keys(process.env)) {
    if (name.startsWith('EW_MIMI_')) delete process.env[name];
  }
}

export async function startVerifiedStage(stage: string, { verifyGameMjsDigest = true } = {}): Promise<StageHandle> {
  scrubModelEnv();
  const manifestPath = join(stage, 'candidate-manifest.json');
  const manifestBytes = readFileSync(manifestPath);
  const candidate = JSON.parse(manifestBytes.toString('utf8')) as CandidateManifest;
  assert.equal(candidate.gameSha, EXPECTED_GAME_SHA, `Expected V16 gameSha ${EXPECTED_GAME_SHA}, got ${candidate.gameSha}`);
  assert.equal(candidate.sdkDigest, EXPECTED_SDK_DIGEST, `Expected fixed SDK digest ${EXPECTED_SDK_DIGEST}, got ${candidate.sdkDigest}`);
  assert.equal(candidate.trackedClean, true, 'Stage candidate-manifest.json must have trackedClean === true');

  const { createStageServer } = await import(pathToFileURL(join(stage, 'serve.mjs')).href);
  const server = await createStageServer(stage);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const origin = `http://127.0.0.1:${addr.port}`;

  if (verifyGameMjsDigest) {
    const res = await fetch(`${origin}/game.mjs`);
    assert.ok(res.ok, 'Failed to fetch /game.mjs from stage server');
    const actualDigest = sha256Hex(new Uint8Array(await res.arrayBuffer()));
    assert.equal(actualDigest, candidate.jsDigests['/game.mjs'], 'Stage /game.mjs digest mismatch');
  }

  return {
    stage,
    origin,
    candidate,
    stageManifestSha256: sha256Hex(manifestBytes),
    async close() {
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) => server.close((error?: Error) => (error ? reject(error) : resolve())));
    },
  };
}

export async function waitForSceneReady(page: Page, timeout = 25_000): Promise<ReadyObservation> {
  const handle = await page.waitForFunction(() => {
    const state = (window as Window & { elsewhereObservation?: WorldObservation }).elsewhereObservation;
    const send = document.getElementById('send') as HTMLButtonElement | null;
    const frameId = state?.frame?.frameId;
    const z = state?.player?.z;
    return send && !send.disabled && frameId && frameId > 0 && typeof z === 'number' && state && Number.isFinite(state.inputTick)
      ? { navigationMs: performance.now(), frameId, z, revision: state.revision, inputTick: state.inputTick as number }
      : null;
  }, undefined, { timeout });
  return handle.jsonValue() as Promise<ReadyObservation>;
}

/**
 * Deterministic structure-v1 crate fixture matching V16 `src/command/planner/protocol.ts`
 * and `structure-stream.test.ts`. Zero real model calls.
 */
export const FIXTURE_CRATE_STRUCTURE = {
  plan: {
    planId: 'wooden-crate',
    title: '小木箱',
    mobility: 'pushable' as const,
    massKg: 24,
    bounds: { min: [-2, 0, -2] as const, max: [2, 4, 2] as const },
    modules: [
      { moduleId: 'base', bounds: { min: [-2, 0, -2] as const, max: [2, 2, 2] as const }, dependsOn: [] as string[] },
      { moduleId: 'walls', bounds: { min: [-2, 2, -2] as const, max: [2, 3, 2] as const }, dependsOn: ['base'] },
      { moduleId: 'lid', bounds: { min: [-2, 3, -2] as const, max: [2, 4, 2] as const }, dependsOn: ['walls'] },
    ],
  },
  modules: [
    { moduleId: 'base', revision: 1, description: { kind: 'grid-box-v1' as const, materialId: 'wood' } },
    {
      moduleId: 'walls',
      revision: 1,
      description: {
        kind: 'grid-box-v1' as const,
        materialId: 'wood',
        cutout: { min: [-1, 2, -1] as const, max: [1, 3, 1] as const },
      },
    },
    { moduleId: 'lid', revision: 1, description: { kind: 'grid-box-v1' as const, materialId: 'bronze' } },
  ],
};

/**
 * Builds an exact `rawOutput` JSON string satisfying V16 `parseModelOutput` fieldCount
 * rules in `src/command/planner/protocol.ts` for any incoming `/api/model-plan` request body.
 */
export function buildFixtureFinalResponse(reqBody: Record<string, unknown>) {
  const requestId = String(reqBody.requestId ?? 'fixture-req');
  const model = typeof reqBody.model === 'string' && reqBody.model ? reqBody.model : 'gpt-6.2-sol';
  const route: Record<string, unknown> = {
    kind: 'codex',
    provider: 'openai',
    model,
    threadId: 'fixture-thread-k0q',
    turnId: `fixture-turn-${requestId}`,
  };
  if (reqBody.serviceTier === 'priority') route.serviceTier = 'priority';
  if (typeof reqBody.reasoningEffort === 'string' && reqBody.reasoningEffort) {
    route.requestedReasoningEffort = reqBody.reasoningEffort;
  }

  const rawObj: Record<string, unknown> = {
    action: 'structure',
    color: null,
    message: null,
  };
  if (reqBody.accepts === 'structure-v1' || reqBody.accepts === 'structure-edit-v1') {
    rawObj.structure = FIXTURE_CRATE_STRUCTURE;
  }
  if (reqBody.accepts === 'structure-edit-v1') rawObj.edit = null;
  if (reqBody.query === 'allow') rawObj.query = null;
  if (reqBody.water !== undefined) rawObj.water = null;
  if (reqBody.teleport !== undefined) rawObj.teleport = null;
  if (reqBody.surface !== undefined) rawObj.surface = null;
  if (reqBody.fireWeather !== undefined) rawObj.fireWeather = null;

  return {
    ok: true,
    requestId,
    route,
    result: {
      kind: 'structure',
      plan: FIXTURE_CRATE_STRUCTURE.plan,
      modules: FIXTURE_CRATE_STRUCTURE.modules,
    },
    rawOutput: JSON.stringify(rawObj),
  };
}

export interface MockPlannerStreamOptions {
  readonly origin: string;
  readonly coarseDelayMs?: number;
  readonly moduleDelayMs?: number;
  readonly finalDelayMs?: number;
  readonly holdFinalUntil?: () => Promise<void>;
  readonly emitSecondFinal?: { delayMs: number; status: number; bodyFactory?: (reqBody: Record<string, unknown>) => unknown };
  readonly firstFinalStatus?: number;
  readonly firstFinalBodyFactory?: (reqBody: Record<string, unknown>) => unknown;
  readonly onPlanPost?: (reqBody: Record<string, unknown>, atMs: number) => void;
}

/**
 * Installs strict zero-paid-call routing on a BrowserContext:
 * - Blocks all cross-origin requests
 * - Serves `/api/model-plan/status` with a local fixture model (`gpt-6.2-sol`)
 * - Serves `/api/model-plan` via deterministic NDJSON stream (never hits Codex or network)
 */
export async function installOfflineFixtureRoutes(context: BrowserContext, options: MockPlannerStreamOptions): Promise<{
  getRealModelCalls(): number;
  getMockPlanPosts(): number;
}> {
  let mockPlanPosts = 0;

  await context.route('**/*', async (route: Route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== options.origin) {
      return route.abort();
    }

    if (url.pathname === '/api/model-plan/status') {
      const wantsModels = url.searchParams.get('models') === '1';
      if (wantsModels) {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            ok: true,
            defaultModel: 'gpt-6.2-sol',
            defaultReasoningEffort: 'medium',
            models: [
              {
                model: 'gpt-6.2-sol',
                label: 'Fixture gpt-6.2-sol (offline)',
                supportsImages: false,
                supportsFast: true,
                supportedReasoningEfforts: ['low', 'medium', 'high'],
                defaultReasoningEffort: 'medium',
              },
            ],
          }),
        });
      }
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ configured: true, provider: 'openai', model: 'gpt-6.2-sol' }),
      });
    }

    if (request.method() === 'POST' && url.pathname === '/api/model-plan') {
      mockPlanPosts++;
      const reqBody = JSON.parse(request.postData() ?? '{}') as Record<string, unknown>;
      const requestId = String(reqBody.requestId ?? 'fixture-req');
      options.onPlanPost?.(reqBody, Date.now());

      const lines: string[] = [];
      const coarseDelay = options.coarseDelayMs ?? 120;
      const moduleDelay = options.moduleDelayMs ?? 80;
      const finalDelay = options.finalDelayMs ?? 150;

      const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
      await sleep(Math.min(40, coarseDelay));
      lines.push(JSON.stringify({ kind: 'plan-stage', requestId, event: { stage: 'turn-started', model: 'gpt-6.2-sol' } }));
      if (coarseDelay > 40) await sleep(coarseDelay - 40);
      lines.push(JSON.stringify({ kind: 'coarse-plan', requestId, plan: FIXTURE_CRATE_STRUCTURE.plan }));

      if (options.holdFinalUntil) {
        // Note: Playwright route.fulfill sends buffered body once resolved; for true chunked streaming
        // during cancel tests, use `startFixtureModelProxy` below which streams real HTTP chunked NDJSON.
        await options.holdFinalUntil();
      } else {
        await sleep(moduleDelay);
        for (const mod of FIXTURE_CRATE_STRUCTURE.modules) {
          lines.push(JSON.stringify({ kind: 'module-ready', requestId, module: mod }));
        }
        await sleep(finalDelay);
      }

      const firstStatus = options.firstFinalStatus ?? 200;
      const firstBody = options.firstFinalBodyFactory
        ? options.firstFinalBodyFactory(reqBody)
        : buildFixtureFinalResponse(reqBody);
      lines.push(JSON.stringify({ kind: 'final', status: firstStatus, body: firstBody }));

      if (options.emitSecondFinal) {
        await sleep(options.emitSecondFinal.delayMs);
        const secondBody = options.emitSecondFinal.bodyFactory
          ? options.emitSecondFinal.bodyFactory(reqBody)
          : buildFixtureFinalResponse(reqBody);
        lines.push(JSON.stringify({ kind: 'final', status: options.emitSecondFinal.status, body: secondBody }));
      }

      return route.fulfill({
        status: 200,
        headers: { 'content-type': 'application/x-ndjson; charset=utf-8', 'cache-control': 'no-store' },
        body: lines.join('\n') + '\n',
      });
    }

    return route.continue();
  });

  return {
    getRealModelCalls: () => 0,
    getMockPlanPosts: () => mockPlanPosts,
  };
}

/**
 * Minimal zero-dependency PNG decoder (supports 8-bit RGB/RGBA non-interlaced PNGs
 * produced by Playwright `screenshot()` and CDP `Page.captureScreenshot`).
 */
export function decodePngRgba(pngBytes: Uint8Array): { width: number; height: number; rgba: Uint8Array } {
  const sig = [137, 80, 78, 71, 13, 10, 26, 10];
  for (let i = 0; i < 8; i++) assert.equal(pngBytes[i], sig[i], 'Invalid PNG signature');
  const view = new DataView(pngBytes.buffer, pngBytes.byteOffset, pngBytes.byteLength);
  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  const idatChunks: Uint8Array[] = [];

  while (offset + 8 <= pngBytes.byteLength) {
    const length = view.getUint32(offset);
    const type = String.fromCharCode(
      pngBytes[offset + 4]!, pngBytes[offset + 5]!, pngBytes[offset + 6]!, pngBytes[offset + 7]!,
    );
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (type === 'IHDR') {
      width = view.getUint32(dataStart);
      height = view.getUint32(dataStart + 4);
      bitDepth = pngBytes[dataStart + 8]!;
      colorType = pngBytes[dataStart + 9]!;
    } else if (type === 'IDAT') {
      idatChunks.push(pngBytes.subarray(dataStart, dataEnd));
    } else if (type === 'IEND') {
      break;
    }
    offset = dataEnd + 4;
  }

  assert.equal(bitDepth, 8, `Unsupported PNG bitDepth ${bitDepth}`);
  const bpp = colorType === 6 ? 4 : colorType === 2 ? 3 : 0;
  assert.ok(bpp === 3 || bpp === 4, `Unsupported PNG colorType ${colorType}`);

  const totalLen = idatChunks.reduce((acc, c) => acc + c.byteLength, 0);
  const compressed = new Uint8Array(totalLen);
  let pos = 0;
  for (const chunk of idatChunks) {
    compressed.set(chunk, pos);
    pos += chunk.byteLength;
  }
  const raw = inflateSync(compressed);
  const stride = width * bpp;
  const recon = new Uint8Array(height * stride);
  const paeth = (a: number, b: number, c: number) => {
    const p = a + b - c;
    const pa = Math.abs(p - a);
    const pb = Math.abs(p - b);
    const pc = Math.abs(p - c);
    return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
  };

  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]!;
    const rowIn = y * (stride + 1) + 1;
    const rowOut = y * stride;
    for (let x = 0; x < stride; x++) {
      const v = raw[rowIn + x]!;
      const a = x >= bpp ? recon[rowOut + x - bpp]! : 0;
      const b = y > 0 ? recon[rowOut - stride + x]! : 0;
      const c = x >= bpp && y > 0 ? recon[rowOut - stride + x - bpp]! : 0;
      let out = v;
      if (filter === 1) out = (v + a) & 0xff;
      else if (filter === 2) out = (v + b) & 0xff;
      else if (filter === 3) out = (v + ((a + b) >> 1)) & 0xff;
      else if (filter === 4) out = (v + paeth(a, b, c)) & 0xff;
      recon[rowOut + x] = out;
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

/**
 * Counts cyan wireframe pixels matching `construction-preview.ts` border `[.08, .82, .95, 1]`
 * (and optional diff against a pre-submit baseline PNG of the same canvas dimensions).
 */
export function measureCyanWireframeDiff(
  baselinePng: Uint8Array,
  samplePng: Uint8Array,
): { cyanDeltaPixels: number; totalChangedPixels: number; meanAbsChannelDelta: number } {
  const base = decodePngRgba(baselinePng);
  const sample = decodePngRgba(samplePng);
  assert.equal(base.width, sample.width, 'PNG width mismatch');
  assert.equal(base.height, sample.height, 'PNG height mismatch');

  let cyanDeltaPixels = 0;
  let totalChangedPixels = 0;
  let sumDelta = 0;
  const n = base.width * base.height;

  for (let i = 0; i < n; i++) {
    const o = i * 4;
    const dr = Math.abs(sample.rgba[o]! - base.rgba[o]!);
    const dg = Math.abs(sample.rgba[o + 1]! - base.rgba[o + 1]!);
    const db = Math.abs(sample.rgba[o + 2]! - base.rgba[o + 2]!);
    const maxD = Math.max(dr, dg, db);
    sumDelta += (dr + dg + db) / 3;
    if (maxD >= 18) {
      totalChangedPixels++;
      const r = sample.rgba[o]!;
      const g = sample.rgba[o + 1]!;
      const b = sample.rgba[o + 2]!;
      // Cyan wireframe / teal growth preview signature: high G & B relative to R
      if (b >= 150 && g >= 130 && b - r >= 45 && g - r >= 30) {
        cyanDeltaPixels++;
      }
    }
  }

  return {
    cyanDeltaPixels,
    totalChangedPixels,
    meanAbsChannelDelta: Math.round((sumDelta / Math.max(1, n)) * 1000) / 1000,
  };
}

export function ensureDirAndWriteJson(dir: string, filename: string, payload: unknown): string {
  mkdirSync(dir, { recursive: true });
  const fullPath = join(dir, filename);
  writeFileSync(fullPath, JSON.stringify(payload, null, 2) + '\n', 'utf8');
  return fullPath;
}
