import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { chromium } from 'playwright';
import { decodePlayerInputEpisode } from './src/kernel/index.ts';

const [stageArg, outArg] = process.argv.slice(2);
assert.ok(stageArg && outArg, 'Use: node browser-acceptance.input-episode.ts STAGE OUTPUT');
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
try {
  const [port] = await once(lines, 'line', { signal: AbortSignal.timeout(10_000) });
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  const page = await browser.newPage({ viewport: { width: 1320, height: 900 }, acceptDownloads: true });
  const pageErrors: string[] = [];
  page.on('pageerror', error => pageErrors.push(error.message));
  await page.goto('http://127.0.0.1:' + Number(port), { waitUntil: 'domcontentloaded', timeout: 20_000 });
  await page.waitForFunction(() => {
    const state = (window as unknown as { elsewhereObservation?: { revision: number } }).elsewhereObservation;
    return state?.revision === 0;
  }, undefined, { timeout: 25_000 });
  await page.getByText('RGB 与相机试采集', { exact: true }).click();
  const start = page.getByRole('button', { name: '记录 10 分钟输入', exact: true });
  const status = page.locator('#input-episode-status');
  const started = performance.now();
  await start.click();
  assert.match(await status.textContent() ?? '', /正在记录 60 Hz/);
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'world');

  async function walk(key: string, delayMs: number) {
    await page.keyboard.down(key);
    try {
      await new Promise(resolve => setTimeout(resolve, delayMs));
    } finally {
      await page.keyboard.up(key);
    }
  }

  await walk('KeyW', 400);
  await page.keyboard.down('ShiftLeft');
  try {
    await walk('KeyW', 300);
  } finally {
    await page.keyboard.up('ShiftLeft');
  }
  const canvas = page.locator('#world');
  const box = await canvas.boundingBox();
  assert.ok(box);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  try {
    await page.mouse.move(box.x + box.width / 2 + 90, box.y + box.height / 2 + 12, { steps: 4 });
  } finally {
    await page.mouse.up();
  }
  await page.screenshot({ path: join(out, 'recording.png') });
  console.log(`Recording 36,000 real player input ticks from ${candidate.gameSha}.`);

  await page.waitForFunction(() => {
    const startControl = document.querySelector<HTMLButtonElement>('#input-episode-start');
    return startControl?.disabled === false;
  }, undefined, { polling: 500, timeout: 630_000 });
  const wallMs = performance.now() - started;
  const finalStatus = await status.textContent();
  await writeFile(join(out, 'status.json'), JSON.stringify({ candidate: candidate.gameSha, finalStatus, wallMs, pageErrors }, null, 2) + '\n');
  assert.match(finalStatus ?? '', /已保存 36,000 个固定步输入/);
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('link', { name: '下载键鼠输入日志', exact: true }).click(),
  ]);
  const archive = join(out, 'player-input.ewpi');
  await download.saveAs(archive);
  const bytes = await readFile(archive);
  const { metadata, log } = await decodePlayerInputEpisode(new Blob([new Uint8Array(bytes)]));
  assert.equal(metadata.candidateId, candidate.gameSha);
  assert.equal(metadata.tickRateHz, 60);
  assert.equal(metadata.endTick - metadata.firstTick + 1, 36_000);
  assert.equal(log.samples.length, 36_000);
  assert.equal(log.discardedTicks, 0);
  assert.equal(log.discardedLookEvents, 0);
  assert.ok(log.samples.every((sample, index) => sample.simTick === metadata.firstTick + index));
  const motion = {
    forwardTicks: log.samples.filter(sample => sample.buttons & 1).length,
    shiftTicks: log.samples.filter(sample => (sample.buttons & 33) === 33).length,
    lookTicks: log.samples.filter(sample => sample.look.length).length,
  };
  assert.ok(motion.forwardTicks > 10 && motion.shiftTicks > 5 && motion.lookTicks > 0);
  assert.ok(wallMs >= 590_000 && wallMs < 625_000);
  assert.deepEqual(pageErrors, []);
  await page.screenshot({ path: join(out, 'saved.png') });
  await writeFile(join(out, 'readback.json'), JSON.stringify({
    scope: 'normal browser gameplay input capture and download; 36,000 real fixed steps',
    candidate: candidate.gameSha, sdkSha256: candidate.sdkDigest, chrome: browser.version(),
    wallMs, metadata, motion, archiveBytes: bytes.length,
    archiveSha256: createHash('sha256').update(bytes).digest('hex'), pageErrors,
  }, null, 2) + '\n');
  console.log(JSON.stringify({ out, wallMs, motion }));
} finally {
  await browser?.close();
  lines.close();
  server.kill('SIGTERM');
}
