import { openSceneSettings, selectCommandLane } from './browser-acceptance.model-ui.ts';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { chromium, type Page } from 'playwright';
import type { StoredWorldEpisodePayload, StoredWorldEpisodeSnapshot } from './src/contracts/index.ts';
import { decodeWorldEditEpisode, replayStoredWorldEpisode } from './src/kernel/index.ts';

const [stageArg, outArg, traceArg] = process.argv.slice(2);
assert.ok(stageArg && outArg && (!traceArg || traceArg === '--with-player-trace'),
  'Use: node browser-acceptance.world-episode.ts STAGE OUTPUT [--with-player-trace]');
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
let started: number | undefined;
const pageErrors: string[] = [];

async function worldRevision(page: Page, revision: number) {
  await page.getByText(`已保存 · 版本 ${revision}`, { exact: true }).waitFor();
}

async function submit(page: Page, words: string, revision: number) {
  await selectCommandLane(page, 'local');
  await page.getByLabel('世界指令', { exact: true }).fill(words);
  await page.getByRole('button', { name: '发送', exact: true }).click();
  await worldRevision(page, revision);
}

async function saveCheckpoint(page: Page, name: string) {
  await page.getByLabel('检查点名称', { exact: true }).fill(name);
  await openSceneSettings(page);
  await page.getByRole('button', { name: '保存检查点', exact: true }).click();
  await page.getByText('已保存检查点「' + name + '」。', { exact: true }).waitFor();
}

try {
  const [port] = await once(lines, 'line', { signal: AbortSignal.timeout(10_000) });
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  page = await browser.newPage({ viewport: { width: 1320, height: 900 }, acceptDownloads: true });
  page.setDefaultTimeout(25_000);
  page.on('pageerror', error => pageErrors.push(error.message));
  await page.goto('http://127.0.0.1:' + Number(port), { waitUntil: 'domcontentloaded', timeout: 20_000 });
  await submit(page, '造一间小屋', 1);
  await page.getByText('世界检查点', { exact: true }).click();
  await saveCheckpoint(page, '开场');
  await submit(page, '把门刷成蓝色', 2);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await worldRevision(page, 2);
  await page.getByText('世界检查点', { exact: true }).click();
  await openSceneSettings(page);
  await page.getByText('RGB 与相机试采集', { exact: true }).click();

  const record = page.getByRole('button', { name: '记录 10 分钟世界与输入', exact: true });
  await record.click();
  const recordingMessage = traceArg ? '正在记录 60 Hz 键鼠输入、世界编辑和玩家运动轨迹。' :
    '正在记录 60 Hz 键鼠输入和已保存的世界编辑。';
  await page.getByText(recordingMessage, { exact: true }).waitFor();
  started = performance.now();
  await submit(page, '给刚才那间加一层', 3);
  await saveCheckpoint(page, '二层');
  await submit(page, '把门刷成红色', 4);
  await page.getByLabel('恢复目标', { exact: true }).selectOption('开场');
  await openSceneSettings(page);
  await page.getByRole('button', { name: '恢复检查点', exact: true }).click();
  await worldRevision(page, 5);
  await submit(page, '撤销刚才的操作', 6);
  assert.match(await page.locator('#property').textContent() ?? '', /2 层.*红色门框/);
  await page.locator('#world').focus();
  await page.keyboard.down('KeyW');
  try {
    await new Promise(resolve => setTimeout(resolve, 400));
  } finally {
    await page.keyboard.up('KeyW');
  }
  await page.screenshot({ path: join(out, 'recording.png') });
  console.log(`Recording 36,000 real player ticks with completed world edits from ${candidate.gameSha}.`);

  await page.waitForFunction(() => !document.querySelector<HTMLButtonElement>('#world-episode-start')?.disabled,
    undefined, { polling: 500, timeout: 650_000 });
  const feedback = await page.locator('#input-episode-status').textContent();
  const wallMs = performance.now() - started;
  assert.equal(feedback, '已保存 36,000 个固定步输入与世界编辑。');
  assert.ok(wallMs >= 590_000 && wallMs < 645_000);
  assert.deepEqual(pageErrors, []);
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('link', { name: '下载世界和输入日志', exact: true }).click(),
  ]);
  const archive = join(out, 'world-episode.json');
  await download.saveAs(archive);
  let playerTraceBytes: Buffer | undefined;
  if (traceArg) {
    const [playerTrace] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('link', { name: '下载玩家运动轨迹', exact: true }).click(),
    ]);
    const filename = join(out, 'player-state.ewps');
    assert.equal(playerTrace.suggestedFilename(), download.suggestedFilename().replace(/\.json$/, '.ewps'));
    await playerTrace.saveAs(filename);
    playerTraceBytes = await readFile(filename);
  }
  await page.screenshot({ path: join(out, 'saved.png') });

  const bytes = await readFile(archive);
  const blob = new Blob([new Uint8Array(bytes)]);
  const episode = await decodeWorldEditEpisode<StoredWorldEpisodeSnapshot, StoredWorldEpisodePayload>(blob);
  assert.equal(episode.metadata.candidateId, candidate.gameSha);
  assert.equal(episode.metadata.initialRevision, 2);
  assert.equal(episode.metadata.tickRateHz, 60);
  assert.equal(episode.initialState.world.houses[0].doorColor, '#315ebf');
  assert.deepEqual(episode.initialState.checkpoints.map(entry => [entry.name, entry.state.revision]), [['开场', 1]]);
  assert.equal(episode.playerInput.samples.length, 36_000);
  assert.ok(episode.playerInput.samples.some(sample => (sample.buttons & 1) !== 0));
  if (playerTraceBytes) {
    const rowBytes = 81;
    const headerBytes = 24;
    assert.equal(playerTraceBytes.toString('ascii', 0, 4), 'EWPS');
    assert.equal(playerTraceBytes.readUInt16LE(4), 1);
    assert.equal(playerTraceBytes.readUInt16LE(6), rowBytes);
    assert.equal(playerTraceBytes.readDoubleLE(8), episode.metadata.firstTick - 1);
    assert.equal(playerTraceBytes.readDoubleLE(16), episode.metadata.endTick);
    assert.equal(playerTraceBytes.length, headerBytes + rowBytes * 36_001);
    assert.notEqual(playerTraceBytes.readDoubleLE(headerBytes + 16), playerTraceBytes.readDoubleLE(playerTraceBytes.length - rowBytes + 16));
  }
  const activity = episode.transactions.map(({ kind, admittedTick, worldRevision, payload }) => ({
    kind, admittedTick, worldRevision, action: 'receipt' in payload ? payload.receipt.type : payload.checkpoint.name,
  }));
  assert.deepEqual(activity.map(({ kind, worldRevision, action }) => [kind, worldRevision, action]), [
    ['commit', 3, 'add-floor'], ['checkpoint', 3, '二层'], ['commit', 4, 'paint-door'],
    ['commit', 5, 'restore-checkpoint'], ['commit', 6, 'undo-checkpoint-restore'],
  ]);
  const [first, second] = await Promise.all([replayStoredWorldEpisode(blob), replayStoredWorldEpisode(blob)]);
  assert.equal(first.length, 36_001);
  assert.deepEqual(first, episode.hashes);
  assert.deepEqual(second, first);
  for (const tick of new Set(activity.map(event => event.admittedTick))) {
    const index = tick - episode.metadata.firstTick + 1;
    assert.notEqual(first[index].sha256, first[index - 1].sha256);
  }
  await writeFile(join(out, 'readback.json'), JSON.stringify({
    scope: 'normal local gameplay, durable world and checkpoints with two CPU replays',
    candidate: candidate.gameSha, sdkSha256: candidate.sdkDigest, chrome: browser.version(),
    wallMs, metadata: episode.metadata, activity, hashRowsCompared: first.length,
    firstHash: first[0], lastHash: first.at(-1), archiveBytes: bytes.length,
    archiveSha256: createHash('sha256').update(bytes).digest('hex'), pageErrors,
    ...(playerTraceBytes ? { playerTrace: { rows: 36_001, byteLength: playerTraceBytes.length,
      sha256: createHash('sha256').update(playerTraceBytes).digest('hex') } } : {}),
  }, null, 2) + '\n');
} finally {
  try {
    if (page) {
      const status = await page.locator('#input-episode-status').textContent({ timeout: 1_500 }).catch(() => null);
      const failure = await page.evaluate(() => (window as Window & { elsewhereInputEpisodeFailure?: unknown })
        .elsewhereInputEpisodeFailure).catch(() => undefined);
      await writeFile(join(out, 'status.json'), JSON.stringify({ candidate: candidate.gameSha, status,
        wallMs: started === undefined ? null : performance.now() - started, failure, pageErrors }, null, 2) + '\n');
    }
  } finally {
    await browser?.close();
    lines.close();
    server.kill('SIGTERM');
  }
}
