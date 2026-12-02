import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { createReadStream } from 'node:fs';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { chromium, type Page } from 'playwright';

type CaptureProgress = {
  stage?: string; simTick: number; gpuPending: number; pending: number; bytes?: number;
  bufferedBytes: number; archiveBytes: number; atMs: number;
};
type CaptureWindow = Window & { elsewhereCaptureTiming?: () => CaptureProgress[] };

const [stageArg, outArg] = process.argv.slice(2);
assert.ok(stageArg && outArg, 'Use: node browser-acceptance.full-capture.ts STAGE OUTPUT');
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
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  page = await browser.newPage({ viewport: { width: 1320, height: 900 }, acceptDownloads: true });
  page.on('pageerror', error => pageErrors.push(error.message));
  await page.goto('http://127.0.0.1:' + Number(port), { waitUntil: 'domcontentloaded', timeout: 20_000 });
  await page.getByText('RGB 与相机试采集', { exact: true }).click({ timeout: 25_000 });
  await page.getByRole('link', { name: '打开八通道采集档', exact: true }).click();
  await page.waitForURL(url => url.searchParams.get('capture') === 'channels');
  const start = page.getByRole('button', { name: '采集 8 帧', exact: true });
  await start.waitFor({ state: 'visible', timeout: 25_000 });

  // The authored doorway supplies two real draw parts in the same moving sample.
  // This local fixture exercises capture only and does not make a model request.
  await page.getByLabel('世界指令', { exact: true }).fill('造一间小屋');
  await page.getByRole('button', { name: '发送', exact: true }).click();
  await page.getByText('已保存 · 版本 1', { exact: true }).waitFor({ timeout: 25_000 });
  await start.click();
  await page.keyboard.down('KeyW');
  try {
    await page.waitForFunction(() => !document.querySelector<HTMLButtonElement>('#full-capture-start')?.disabled,
      undefined, { timeout: 30_000 });
  } finally {
    await page.keyboard.up('KeyW');
  }
  const feedback = await page.locator('#full-capture-status').textContent();
  assert.equal(feedback, '已采集 8 帧八通道原始记录。');
  assert.deepEqual(pageErrors, []);
  const progress = await page.evaluate(() => (window as CaptureWindow).elsewhereCaptureTiming?.().filter(row => row.stage) ?? []);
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
  const sha256 = createHash('sha256');
  for await (const chunk of createReadStream(rawPath)) sha256.update(chunk);
  await writeFile(join(out, 'download.json'), JSON.stringify({
    candidate: candidate.gameSha, sdkSha256: candidate.sdkDigest, chrome: browser.version(),
    width: 1280, height: 720, fps: 30, frameCount: 8, worldRevision: 1,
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
