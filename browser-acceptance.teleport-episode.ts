import { openSceneSettings, selectCommandLane } from './browser-acceptance.model-ui.ts';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { chromium } from 'playwright';
import type { ModelTeleportContext } from './src/contracts/services/planner.ts';
import { decodePlayerTeleportEpisodeCompanion, validatePlayerTeleportEpisodeCompanion } from './src/kernel/index.ts';

const [stageArg, outputArg] = process.argv.slice(2);
assert.ok(stageArg && outputArg, 'Use: node browser-acceptance.teleport-episode.ts STAGE OUTPUT');
const stage = resolve(stageArg), out = resolve(outputArg);
const candidate = JSON.parse(await readFile(join(stage, 'candidate-manifest.json'), 'utf8'));
assert.equal(candidate.trackedClean, true);
await mkdir(out, { recursive: true });
const server = spawn(process.execPath, ['serve.mjs'], {
  cwd: stage, env: { ...process.env, EW_PROBE_PORT: '0' }, stdio: ['ignore', 'pipe', 'inherit'],
});
const lines = createInterface({ input: server.stdout! });
let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;

type Player = { x: number; y: number; z: number };
type GameWindow = Window & { elsewhereObservation?: { revision: number; player: Player; level?: { storageSlot: string };
  writerEpoch?: number }; elsewhereInputEpisodeFailure?: unknown };
interface ModelRequest { requestId: string; input: string; accepts?: string; water?: unknown; query?: string; teleport?: ModelTeleportContext }

try {
  const [port] = await once(lines, 'line', { signal: AbortSignal.timeout(10_000) });
  const origin = 'http://127.0.0.1:' + Number(port);
  browser = await chromium.launch({ channel: 'chrome', headless: false });
  const page = await browser.newPage({ viewport: { width: 1320, height: 900 }, acceptDownloads: true });
  const errors: string[] = [];
  const requests: ModelRequest[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route(origin + '/api/model-plan', endpoint => {
    const request = endpoint.request().postDataJSON() as ModelRequest;
    requests.push(request);
    const teleport = { targetRef: 't1' };
    return endpoint.fulfill({ json: { ok: true, requestId: request.requestId,
      route: { kind: 'codex', provider: 'openai', model: 'fixture-teleport', threadId: 'fixture-episode-thread',
        turnId: 'fixture-episode-teleport' }, result: { kind: 'teleport', teleport },
      rawOutput: JSON.stringify({ action: 'teleport', message: null, color: null, teleport,
        ...(request.accepts && { structure: null }), ...(request.accepts === 'structure-edit-v1' && { edit: null }),
        ...(request.water !== undefined && { water: null }), ...(request.query === 'allow' && { query: null }) }),
    } });
  });
  await page.goto(origin, { waitUntil: 'domcontentloaded' });
  const observe = () => page.evaluate(() => (window as GameWindow).elsewhereObservation!);
  const field = page.getByLabel('世界指令', { exact: true });
  const send = page.getByRole('button', { name: '发送', exact: true });
  await selectCommandLane(page, 'local');
  await field.fill('造一间小屋');
  await send.click();
  await page.waitForFunction(() => (window as GameWindow).elsewhereObservation?.revision === 1);
  await page.waitForFunction(() => !document.querySelector('#entity-query')?.hasAttribute('inert'));
  const before = await observe();
  assert.equal(before.level?.storageSlot, 'prairie');
  assert.ok(before.writerEpoch);
  await openSceneSettings(page);
  await page.getByText('RGB 与相机试采集', { exact: true }).click();
  await page.getByRole('button', { name: '记录 10 分钟世界与输入', exact: true }).click();
  const status = page.locator('#input-episode-status');
  await status.getByText('正在记录 60 Hz 键鼠输入、世界编辑和玩家运动轨迹。', { exact: true }).waitFor();
  const startedAt = performance.now();

  await selectCommandLane(page, 'codex');
  await field.fill('现在把我送到小屋 1 边');
  await send.click();
  await page.getByRole('log').getByText('已传送，角色落在可站立的位置。', { exact: true }).waitFor();
  const landed = await observe();
  assert.notDeepEqual(landed.player, before.player);
  assert.equal(landed.revision, 1);
  assert.equal(requests.length, 1);
  assert.deepEqual(requests[0]?.teleport, { targets: [{ ref: 't1', label: '小屋 1' }] });
  await page.screenshot({ path: join(out, 'after-landing.png') });
  assert.match(await status.textContent() ?? '', /正在记录/u);
  console.log('Reporting six hundred seconds of ordinary player capture after one native teleport.');
  await page.waitForFunction(() => {
    const state = document.querySelector('#input-episode-status')?.textContent ?? '';
    return state.startsWith('已保存') || state.includes('停止') || state.includes('失败');
  }, undefined, { polling: 500, timeout: 645_000 });
  const wallMs = performance.now() - startedAt;
  const feedback = await status.textContent();
  const failure = await page.evaluate(() => (window as GameWindow).elsewhereInputEpisodeFailure);
  await writeFile(join(out, 'status.json'), JSON.stringify({ candidate: candidate.gameSha, wallMs, feedback, failure, errors }, null, 2) + '\n');
  assert.equal(feedback, '已保存 36,000 个固定步输入与世界编辑。');
  assert.ok(wallMs >= 590_000 && wallMs < 645_000);
  assert.deepEqual(errors, []);
  async function download(link: string, filename: string) {
    const [download] = await Promise.all([
      page.waitForEvent('download'), page.getByRole('link', { name: link, exact: true }).click(),
    ]);
    await download.saveAs(join(out, filename));
    const bytes = await readFile(join(out, filename));
    return { blob: new Blob([new Uint8Array(bytes)]), sha256: createHash('sha256').update(bytes).digest('hex') };
  }
  const world = await download('下载世界和输入日志', 'world-episode.json');
  const poses = await download('下载玩家运动轨迹', 'player-state.ewps');
  const teleport = await download('下载传送轨迹', 'player-teleport.teleport.json');
  const identity = { worldId: before.level.storageSlot, sessionEpoch: before.writerEpoch,
    candidateId: candidate.gameSha, sdkSha256: candidate.sdkDigest };
  const companion = await decodePlayerTeleportEpisodeCompanion(teleport.blob);
  const verified = await validatePlayerTeleportEpisodeCompanion(companion, { world: world.blob, poses: poses.blob, identity });
  assert.equal(verified.events.length, 1);
  assert.equal(verified.events[0]?.requestId, requests[0]?.requestId);
  assert.deepEqual(verified.events[0]?.centerMeters, [landed.player.x, landed.player.y, landed.player.z]);
  await writeFile(join(out, 'readback.json'), JSON.stringify({ ...identity, chrome: browser.version(), realModelCalls: 0,
    scope: 'ordinary capture and ordinary text entry with local Codex response fixture', wallMs, before, landed, requests, metadata: verified.metadata,
    events: verified.events, teleportTraceSha256: teleport.sha256, worldSha256: world.sha256, posesSha256: poses.sha256,
  }, null, 2) + '\n');
} finally {
  await browser?.close();
  lines.close();
  server.kill('SIGTERM');
}
