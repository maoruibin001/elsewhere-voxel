import { openSceneSettings, selectCommandLane } from './browser-acceptance.model-ui.ts';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { createReadStream } from 'node:fs';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { chromium, type Page } from 'playwright';
import type { CameraMetadata, FrameMetadata } from './src/contracts/capture.ts';
import type { Aabb, Vec3 } from './src/contracts/world.ts';
import type { PlayerInputLog } from './src/contracts/services/player-input.ts';
import type { BrowserWorldState } from './src/contracts/services/world.ts';
import { encodePlayerInputEpisode } from './src/kernel/index.ts';

type CaptureProgress = {
  stage?: string; simTick: number; gpuPending: number; pending: number; bytes?: number;
  bufferedBytes: number; archiveBytes: number; atMs: number;
};
type CapturePreRoll = {
  event: 'raw-pre-roll'; frame: FrameMetadata; snapshot: BrowserWorldState;
  preRoll: { camera: CameraMetadata; receipt: { frameId: number; deviceGeneration: number; graphGeneration: number }; historyVersion: number };
};
export type ConstructionFrame = { phase: 'building'; progress: readonly number[]; simTick: number };
export type ConstructionClip = {
  readonly start: ConstructionFrame & { requestId: string; anchorMeters: Vec3; planId: string; bounds: Aabb;
    modules: readonly { moduleId: string; bounds: Aabb }[];
    geometry: readonly { moduleId: string; occupiedLocalCells: readonly Aabb[] }[] };
  readonly frames: readonly ConstructionFrame[];
};
type CaptureTraceEntry = CaptureProgress | CapturePreRoll |
  (ConstructionClip['start'] & { event: 'raw-construction-pre-roll' }) |
  (ConstructionFrame & { event: 'raw-construction-frame'; frameId: number });
type CaptureWindow = Window & { elsewhereCaptureTiming?: () => CaptureTraceEntry[]; elsewhereInputLog?: () => PlayerInputLog };

const [stageArg, outArg, mode] = process.argv.slice(2);
assert.ok(stageArg && outArg && (!mode || mode === '--with-overview' || mode === '--with-construction' || mode === '--with-environment'),
  'Use: node browser-acceptance.full-capture.ts STAGE OUTPUT [--with-overview | --with-construction | --with-environment]');
const overview = mode === '--with-overview';
const construction = mode === '--with-construction';
const withEnvironment = mode === '--with-environment';
const stage = resolve(stageArg);
const out = resolve(outArg);
const candidate = JSON.parse(await readFile(join(stage, 'candidate-manifest.json'), 'utf8'));
assert.equal(candidate.trackedClean, true);
await mkdir(out, { recursive: true });

const server = spawn(process.execPath, ['serve.mjs'], {
  cwd: stage, env: { ...process.env, EW_PROBE_PORT: '0' }, stdio: ['ignore', 'pipe', 'inherit'],
});
const lines = createInterface({ input: server.stdout! });
let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
let page: Page | undefined;
const pageErrors: string[] = [];
try {
  const [port] = await once(lines, 'line', { signal: AbortSignal.timeout(10_000) });
  browser = await chromium.launch({ channel: 'chrome', headless: process.env.EW_ACCEPTANCE_HEADED !== '1' });
  page = await browser.newPage({ viewport: { width: 1320, height: 900 }, acceptDownloads: true });
  page.on('pageerror', error => pageErrors.push(error.message));
  const origin = 'http://127.0.0.1:' + Number(port);
  let fixtureRequests = 0;
  if (construction) await page.route(origin + '/api/model-plan', async route => {
    fixtureRequests++;
    const { requestId, query, water } = route.request().postDataJSON();
    const bounds = { min: [-8, 0, 0], max: [8, 8, 2] };
    const structure = { plan: { planId: 'captured-wall', bounds, modules: [{ moduleId: 'wall', bounds, dependsOn: [] }] },
      modules: [{ moduleId: 'wall', revision: 1, description: { kind: 'grid-box-v1', materialId: 'stone' } }] };
    await route.fulfill({ json: { ok: true, requestId, route: { kind: 'codex', provider: 'openai', model: 'local-acceptance-fixture',
      threadId: 'fixture-thread', turnId: 'fixture-turn' }, result: { kind: 'structure', ...structure },
      rawOutput: JSON.stringify({ action: 'structure', color: null, message: null, structure,
        ...(query === 'allow' && { query: null }), ...(water && { water: null }) }) } });
  });
  await page.goto(origin, { waitUntil: 'domcontentloaded', timeout: 20_000 });
  await openSceneSettings(page);
  await page.getByText('RGB 与相机试采集', { exact: true }).click({ timeout: 25_000 });
  await page.getByRole('link', { name: '打开八通道采集档', exact: true }).click();
  await page.waitForURL(url => url.searchParams.get('capture') === 'channels');
  const start = page.getByRole('button', { name: '采集 8 帧', exact: true });
  await openSceneSettings(page);
  await start.waitFor({ state: 'visible', timeout: 25_000 });

  const revision = construction ? 0 : withEnvironment ? 2 : 1;
  if (!construction) await selectCommandLane(page, 'local');
  await page.getByLabel('世界指令', { exact: true }).fill(construction ? '在前方施工一面石墙' : '造一间小屋');
  await page.getByRole('button', { name: '发送', exact: true }).click();
  await page.getByText(construction ? '正在逐段施工。' : '已保存 · 版本 1', { exact: true }).waitFor({ timeout: 25_000 });
  if (withEnvironment) {
    const panel = page.locator('#environment-panel');
    await openSceneSettings(page);
    await panel.getByText('环境', { exact: true }).click();
    await panel.getByLabel('预设', { exact: true }).selectOption({ label: '黄昏' });
    await panel.getByText('环境预览已显示。', { exact: true }).waitFor();
    await panel.getByLabel('曝光（EV）').press('ArrowRight');
    await panel.getByText('环境预览已显示。', { exact: true }).waitFor();
    await panel.getByRole('button', { name: '应用环境', exact: true }).click();
    await page.getByText('已保存 · 版本 2', { exact: true }).waitFor();
  }
  if (overview) {
    const canvas = page.locator('#world');
    await canvas.focus();
    await page.keyboard.press('F6');
    await page.getByText('全景视图', { exact: true }).waitFor();
    await canvas.hover();
    await page.mouse.wheel(0, -100);
  }
  await openSceneSettings(page);
  await start.click();
  if (!construction) await page.keyboard.down('KeyW');
  try {
    await page.waitForFunction(() => document.querySelector('#full-capture-status')?.textContent?.startsWith('已采集'),
      undefined, { timeout: 30_000 });
  } finally {
    if (!construction) await page.keyboard.up('KeyW');
  }
  const feedback = await page.locator('#full-capture-status').textContent();
  assert.equal(feedback, '已采集 8 帧八通道原始记录。');
  assert.deepEqual(pageErrors, []);
  const progress = await page.evaluate(() => (window as CaptureWindow).elsewhereCaptureTiming?.()
    .filter((row): row is CaptureProgress => 'stage' in row && Boolean(row.stage)) ?? []);
  const starts = progress.filter(row => row.stage === 'gpu-start');
  assert.equal(starts.length, 8);
  const ticks = starts.map(row => row.simTick);
  assert.deepEqual(ticks, Array.from({ length: 8 }, (_, index) => ticks[0] + index * 2));
  for (const phase of ['gpu-settled', 'write-start', 'write-settled']) {
    assert.deepEqual(progress.filter(row => row.stage === phase).map(row => row.simTick).sort((a, b) => a - b), ticks);
  }
  assert.ok(progress.every(row => row.gpuPending >= 0 && row.gpuPending <= 2 && row.pending >= 0 && row.pending <= 8));
  assert.ok(progress.every(row => row.bufferedBytes >= 0 && row.bufferedBytes <= row.archiveBytes && row.archiveBytes <= 256 * 1024 ** 2));
  assert.ok(progress.filter(row => row.stage === 'write-settled').every(row => (row.bytes ?? 0) >= 1280 * 720 * 32));
  const download = page.waitForEvent('download', { timeout: 12_000 });
  await page.getByRole('link', { name: '下载八通道原始记录', exact: true }).click();
  const rawPath = join(out, 'channels.tar');
  await (await download).saveAs(rawPath);
  const { preRoll, input, constructionRun, constructionFrames } = await page.evaluate(() => ({
    preRoll: (window as CaptureWindow).elsewhereCaptureTiming?.()
      .find((row): row is CapturePreRoll => 'event' in row && row.event === 'raw-pre-roll'),
    input: (window as CaptureWindow).elsewhereInputLog?.(),
    constructionRun: (window as CaptureWindow).elsewhereCaptureTiming?.()
      .find((row): row is ConstructionClip['start'] & { event: 'raw-construction-pre-roll' } =>
        'event' in row && row.event === 'raw-construction-pre-roll'),
    constructionFrames: (window as CaptureWindow).elsewhereCaptureTiming?.()
      .filter((row): row is ConstructionFrame & { event: 'raw-construction-frame'; frameId: number } =>
        'event' in row && row.event === 'raw-construction-frame'),
  }));
  assert.ok(preRoll);
  assert.ok(input);
  if (overview) {
    assert.ok(input.samples.some(sample => sample.overviewToggle));
    assert.ok(input.samples.some(sample => sample.overviewWheel === 1));
    assert.ok(preRoll.preRoll.camera.cameraToWorld[13] > 27);
  }
  assert.equal(preRoll.snapshot.revision, revision);
  assert.equal(preRoll.snapshot.houses.length, construction ? 0 : 1);
  if (withEnvironment) {
    assert.equal(preRoll.snapshot.environmentState?.current.preset, 'golden-hour');
    assert.equal(preRoll.snapshot.environmentState.current.exposure, -0.2);
  }
  assert.equal(preRoll.preRoll.camera.simTick, preRoll.frame.simTick);
  assert.ok(preRoll.frame.simTick < ticks[0]);
  const endTick = ticks.at(-1)!;
  const clipInputs = encodePlayerInputEpisode({ candidateId: candidate.gameSha, seed: 0, tickRateHz: 60, firstTick: 1, endTick },
    { ...input, samples: input.samples.filter(row => row.simTick <= endTick) });
  await writeFile(join(out, 'pre-roll.json'), JSON.stringify(preRoll, null, 2) + '\n');
  await writeFile(join(out, 'clip-input.ewpi'), new Uint8Array(await clipInputs.arrayBuffer()));
  if (construction) {
    assert.ok(constructionRun && constructionFrames);
    assert.equal(fixtureRequests, 1);
    assert.equal(constructionRun.simTick, preRoll.frame.simTick);
    assert.deepEqual(constructionFrames.map(frame => frame.simTick), ticks);
    assert.ok(constructionFrames.at(-1)!.progress[0] > constructionRun.progress[0]);
    await writeFile(join(out, 'construction-clip.json'), JSON.stringify({ start: constructionRun, frames: constructionFrames }, null, 2) + '\n');
  }
  const sha256 = createHash('sha256');
  for await (const chunk of createReadStream(rawPath)) sha256.update(chunk);
  await writeFile(join(out, 'download.json'), JSON.stringify({
    candidate: candidate.gameSha, sdkSha256: candidate.sdkDigest, chrome: browser.version(),
    width: 1280, height: 720, fps: 30, frameCount: 8, worldRevision: revision,
    viewMode: overview ? 'overview' : 'player', planningFixtureRequests: fixtureRequests, realModelCalls: 0,
    file: 'channels.tar', byteLength: (await stat(rawPath)).size, sha256: sha256.digest('hex'),
  }, null, 2) + '\n');
} finally {
  try {
    if (page) {
      const status = await page.evaluate(() => ({
        feedback: document.querySelector('#full-capture-status')?.textContent,
        messages: document.querySelector('#messages')?.textContent,
        timings: (window as CaptureWindow).elsewhereCaptureTiming?.(),
      })).catch(() => ({}));
      await writeFile(join(out, 'status.json'), JSON.stringify({ candidate: candidate.gameSha, ...status, pageErrors }, null, 2) + '\n');
      await page.screenshot({ path: join(out, 'result.png') }).catch(() => {});
    }
  } finally {
    await browser?.close();
    lines.close();
    server.kill();
  }
}
