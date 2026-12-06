import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { chromium, type Page } from 'playwright';
import type { StoredWorldEpisodePayload, StoredWorldEpisodeSnapshot } from '../../src/contracts/index.ts';
import { decodeWorldEditEpisode, replayStoredWorldEpisode } from '../../src/kernel/index.ts';

interface Observation {
  readonly revision: number;
  readonly structures: readonly string[];
  readonly player: { readonly x: number; readonly y: number; readonly z: number };
  readonly tick: number;
  readonly inputTick: number;
}
type GameWindow = Window & { elsewhereObservation?: Observation };

const [stageArg, outArg] = process.argv.slice(2);
assert.ok(stageArg && outArg, 'Use: node record-10min.ts STAGE OUTPUT');
const stage = resolve(stageArg);
const out = resolve(outArg);
const candidate = JSON.parse(await readFile(join(stage, 'candidate-manifest.json'), 'utf8'));
assert.equal(candidate.trackedClean, true, 'Stage must have trackedClean=true');
await mkdir(out, { recursive: true });

function sha256(buf: Uint8Array): string {
  return createHash('sha256').update(buf).digest('hex');
}
function observe(page: Page) {
  return page.evaluate(() => (window as unknown as GameWindow).elsewhereObservation!);
}
async function waitRevision(page: Page, expected: number, timeout = 30_000) {
  await page.waitForFunction(
    rev => (window as unknown as GameWindow).elsewhereObservation?.revision === rev,
    expected,
    { timeout },
  );
  return observe(page);
}

const server = spawn(process.execPath, ['serve.mjs'], {
  cwd: stage,
  env: { ...process.env, EW_PROBE_PORT: '0' },
  stdio: ['ignore', 'pipe', 'inherit'],
});
const lines = createInterface({ input: server.stdout! });

let releaseTurn1Final: (() => void) | undefined;
let turn1CoarseSent: (() => void) | undefined;
const turn1CoarseReady = new Promise<void>(r => { turn1CoarseSent = r; });
let turn2CoarseSent: (() => void) | undefined;
const turn2CoarseReady = new Promise<void>(r => { turn2CoarseSent = r; });
let turn2CancelReceived = false;
let turnCount = 0;

let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
let proxyServer: ReturnType<typeof createServer> | undefined;
let page: Page | undefined;
let started: number | undefined;
const pageErrors: string[] = [];

try {
  const [portLine] = await once(lines, 'line', { signal: AbortSignal.timeout(10_000) });
  const stagePort = Number(portLine);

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
        threadId: 'wo5-10min-thread',
        turnId: `wo5-10min-turn-${currentTurn}`,
        serviceTier: 'priority',
        requestedReasoningEffort: 'medium',
      };

      if (currentTurn === 1) {
        res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store' });
        const writeEvent = (evt: object) => res.write(JSON.stringify(evt) + '\n');
        writeEvent({ seq: 1, requestId: body.requestId, taskId: 'task-1', kind: 'plan-stage', event: { stage: 'drafting' } });
        writeEvent({
          seq: 2, requestId: body.requestId, taskId: 'task-1', kind: 'coarse-plan',
          plan: {
            planId: 'wo5-early-rough-arch',
            bounds: { min: [-2, 0, -2], max: [2, 6, 0] },
            modules: [{ moduleId: 'rough-mass', bounds: { min: [-2, 0, -2], max: [2, 6, 0] }, dependsOn: [] }],
          },
        });
        turn1CoarseSent?.();
        await new Promise<void>(r => { releaseTurn1Final = r; });

        const authPlan = {
          planId: 'wo5-rebound-blue-arch',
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
          seq: 3, requestId: body.requestId, taskId: 'task-1', kind: 'final', status: 200,
          body: { ok: true, requestId: body.requestId, route, result: { kind: 'structure', plan: authPlan, modules: authModules }, rawOutput },
        });
        res.end();
        return;
      }

      // Turn 2: early coarse held open for cancellation
      res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store' });
      res.write(JSON.stringify({
        seq: 1, requestId: body.requestId, taskId: 'task-2', kind: 'coarse-plan',
        plan: {
          planId: 'wo5-cancelled-tower',
          bounds: { min: [-3, 0, -3], max: [3, 12, 0] },
          modules: [{ moduleId: 'tower-base', bounds: { min: [-3, 0, -3], max: [3, 12, 0] }, dependsOn: [] }],
        },
      }) + '\n');
      turn2CoarseSent?.();
      req.once('close', () => { if (!res.writableEnded) res.end(); });
      return;
    }

    const upstream = await fetch(`http://127.0.0.1:${stagePort}${req.url ?? '/'}`);
    const headers: Record<string, string> = {};
    upstream.headers.forEach((v, k) => { headers[k] = v; });
    res.writeHead(upstream.status, headers);
    res.end(Buffer.from(await upstream.arrayBuffer()));
  });

  await new Promise<void>(r => proxyServer!.listen(0, '127.0.0.1', () => r()));
  const proxyAddr = proxyServer.address();
  assert.ok(proxyAddr && typeof proxyAddr !== 'string');
  const origin = `http://127.0.0.1:${proxyAddr.port}`;

  browser = await chromium.launch({ channel: 'chrome', headless: true });
  page = await browser.newPage({ viewport: { width: 1280, height: 720 }, acceptDownloads: true });
  page.setDefaultTimeout(30_000);
  page.on('pageerror', err => pageErrors.push(err.message));

  await page.goto(origin, { waitUntil: 'domcontentloaded' });
  await page.getByText('本地新档', { exact: true }).waitFor({ timeout: 30_000 });
  await waitRevision(page, 0);

  // Open scene settings -> confirm model ready -> open capture panel -> start 10-min world+input recording
  await page.locator('#scene-settings-toggle').click();
  await page.locator('#model-settings > summary').click();
  await page.locator('#model-settings').getByText('已选择 GPT-6.2 Sol。', { exact: true }).waitFor();
  await page.locator('#capture-panel > summary').click();
  const worldRecBtn = page.locator('#world-episode-start');
  await worldRecBtn.waitFor({ state: 'visible', timeout: 15_000 });
  await page.waitForFunction(() => !document.querySelector<HTMLButtonElement>('#world-episode-start')?.disabled);
  await worldRecBtn.click();
  await page.waitForFunction(
    () => (document.getElementById('input-episode-status')?.textContent ?? '').includes('正在记录 60 Hz'),
    undefined,
    { timeout: 10_000 },
  );
  started = performance.now();
  console.log(`[WO-5] Started 36,000-tick recording on ${candidate.gameSha} (realModelCalls=0)`);

  // Close scene settings modal so main viewport is clean
  await page.locator('#scene-settings-toggle').click();

  const field = page.getByLabel('世界指令');
  const send = page.getByRole('button', { name: '发送', exact: true });

  // Turn 1: Rebound construction commit during 10-minute recording
  await field.fill('在我前方建一座带门窗的蓝色拱门');
  await send.click();
  await turn1CoarseReady;
  await page.locator('#construction-controls').waitFor({ state: 'visible', timeout: 10_000 });
  // Move while pending
  await page.locator('#world').focus();
  await page.keyboard.down('KeyW');
  await page.waitForTimeout(500);
  await page.keyboard.up('KeyW');
  await page.keyboard.down('KeyS');
  await page.waitForTimeout(500);
  await page.keyboard.up('KeyS');
  releaseTurn1Final?.();
  await waitRevision(page, 1, 30_000);
  await page.screenshot({ path: join(out, '01-rebound-committed.png') });
  console.log('[WO-5] Turn 1 rebound construction committed (rev=1)');

  // Turn 2: Cancelled construction during 10-minute recording
  await field.fill('在旁边建一座高塔');
  await send.click();
  await turn2CoarseReady;
  await page.locator('#construction-controls').waitFor({ state: 'visible', timeout: 10_000 });
  await page.locator('#construction-cancel').click();
  await page.locator('#construction-controls').waitFor({ state: 'hidden', timeout: 10_000 });
  assert.equal((await observe(page)).revision, 1, 'Cancelled turn must not increment revision');
  await page.screenshot({ path: join(out, '02-cancelled-clean.png') });
  console.log('[WO-5] Turn 2 cancelled cleanly (rev=1, turn2CancelReceived=' + turn2CancelReceived + ')');

  // Interactive movement bursts across the 10-minute window
  const moveBursts = [
    { key: 'KeyD', ms: 600 },
    { key: 'KeyW', ms: 700 },
    { key: 'KeyA', ms: 600 },
    { key: 'KeyS', ms: 700 },
  ];
  for (const burst of moveBursts) {
    await page.locator('#world').focus();
    await page.keyboard.down(burst.key);
    await page.waitForTimeout(burst.ms);
    await page.keyboard.up(burst.key);
    await page.waitForTimeout(400);
  }
  await page.screenshot({ path: join(out, '03-after-movement.png') });

  // Wait for 36,000 ticks to finish (~10 minutes total wall time)
  await page.waitForFunction(
    () => (document.getElementById('input-episode-status')?.textContent ?? '').includes('已保存 36,000'),
    undefined,
    { polling: 1000, timeout: 680_000 },
  );
  const wallMs = performance.now() - started;
  const feedback = await page.locator('#input-episode-status').textContent();
  console.log(`[WO-5] Recording finished in ${(wallMs / 1000).toFixed(1)}s: ${feedback}`);
  assert.deepEqual(pageErrors, []);

  // Re-open scene settings to click download links
  await page.locator('#scene-settings-toggle').click();
  await page.locator('#input-episode-download').waitFor({ state: 'visible', timeout: 10_000 });

  const [worldDl] = await Promise.all([
    page.waitForEvent('download'),
    page.locator('#input-episode-download').click(),
  ]);
  const worldPath = join(out, 'world-episode.json');
  await worldDl.saveAs(worldPath);

  let playerStatePath: string | undefined;
  let playerStateBytes: Buffer | undefined;
  if (await page.locator('#player-episode-download').isVisible()) {
    const [playerDl] = await Promise.all([
      page.waitForEvent('download'),
      page.locator('#player-episode-download').click(),
    ]);
    playerStatePath = join(out, 'player-state.ewps');
    await playerDl.saveAs(playerStatePath);
    playerStateBytes = await readFile(playerStatePath);
  }

  let constructionPath: string | undefined;
  let constructionBytes: Buffer | undefined;
  if (await page.locator('#construction-episode-download').isVisible()) {
    const [consDl] = await Promise.all([
      page.waitForEvent('download'),
      page.locator('#construction-episode-download').click(),
    ]);
    constructionPath = join(out, 'construction-trace.json');
    await consDl.saveAs(constructionPath);
    constructionBytes = await readFile(constructionPath);
  }

  // Decode & verify double CPU replay (36,001 hashes tick 0..36,000)
  const worldBytes = await readFile(worldPath);
  const worldBlob = new Blob([new Uint8Array(worldBytes)]);
  const episode = await decodeWorldEditEpisode<StoredWorldEpisodeSnapshot, StoredWorldEpisodePayload>(worldBlob);
  assert.equal(episode.metadata.candidateId, candidate.gameSha);
  assert.equal(episode.metadata.tickRateHz, 60);
  assert.equal(episode.playerInput.samples.length, 36_000);
  const [replay1, replay2] = await Promise.all([
    replayStoredWorldEpisode(worldBlob),
    replayStoredWorldEpisode(worldBlob),
  ]);
  assert.equal(replay1.length, 36_001);
  assert.deepEqual(replay1, episode.hashes);
  assert.deepEqual(replay2, replay1);

  const summary = {
    candidate: candidate.gameSha,
    trackedClean: candidate.trackedClean,
    sdkSha256: candidate.sdkDigest,
    realModelCalls: 0,
    chrome: browser.version(),
    wallMs: Math.round(wallMs),
    feedback,
    turn2CancelReceived,
    metadata: episode.metadata,
    transactions: episode.transactions.map(t => ({ kind: t.kind, admittedTick: t.admittedTick, worldRevision: t.worldRevision, requestId: t.requestId })),
    hashRowsCompared: replay1.length,
    doubleReplayExactMatch: true,
    firstHash: replay1[0],
    lastHash: replay1.at(-1),
    worldEpisode: { path: worldPath, bytes: worldBytes.length, sha256: sha256(worldBytes) },
    ...(playerStateBytes ? { playerState: { path: playerStatePath, bytes: playerStateBytes.length, sha256: sha256(playerStateBytes) } } : {}),
    ...(constructionBytes ? { constructionTrace: { path: constructionPath, bytes: constructionBytes.length, sha256: sha256(constructionBytes) } } : {}),
    pageErrors,
  };
  await writeFile(join(out, 'recording-readback.json'), JSON.stringify(summary, null, 2) + '\n');
  console.log('[WO-5] Double replay verified 36,001/36,001 hashes exact match!');
} finally {
  await browser?.close();
  proxyServer?.close();
  lines.close();
  server.kill('SIGTERM');
}
