import { openSceneSettings } from './browser-acceptance.model-ui.ts';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { chromium } from 'playwright';
import type { CameraMetadata } from './src/contracts/capture.ts';
import type { EncodedCaptureChannel } from './src/contracts/services/capture.ts';
import type { PlayerInputLog } from './src/contracts/services/player-input.ts';
import { encodePlayerInputEpisode } from './src/kernel/index.ts';

type Pair = { rgb: EncodedCaptureChannel; camera: EncodedCaptureChannel };
type TestWindow = {
  elsewhereObservation?: { revision: number };
  elsewhereReadCapture(): readonly Pair[] | undefined;
  elsewhereCaptureTiming(): readonly { event: string }[];
  elsewhereInputLog(): PlayerInputLog;
};
type CameraRow = CameraMetadata & { renderer: { frameId: number; deviceGeneration: number; graphGeneration: number } };

const [stageArg, outArg] = process.argv.slice(2);
assert.ok(stageArg && outArg, 'Use: node browser-acceptance.capture.ts STAGE OUTPUT');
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
  const page = await browser.newPage({ viewport: { width: 1320, height: 900 } });
  const pageErrors: string[] = [];
  page.on('pageerror', error => pageErrors.push(error.message));
  await page.goto('http://127.0.0.1:' + Number(port), { waitUntil: 'domcontentloaded', timeout: 20_000 });
  await page.waitForFunction(() => {
    return (window as unknown as TestWindow).elsewhereObservation?.revision === 0;
  }, undefined, { timeout: 25_000 });
  await openSceneSettings(page);
  await page.getByText('RGB 与相机试采集', { exact: true }).click();
  await page.getByRole('button', { name: '录制 1 秒', exact: true }).click();
  await page.waitForFunction(() => {
    const button = document.querySelector<HTMLButtonElement>('#capture-start');
    return !button?.disabled || document.querySelector('#capture-status')?.textContent?.includes('正在采集');
  });
  await page.keyboard.down('KeyW');
  try {
    await page.waitForFunction(() => !document.querySelector<HTMLButtonElement>('#capture-start')?.disabled);
  } finally {
    await page.keyboard.up('KeyW');
  }
  const feedback = await page.locator('#capture-status').textContent();
  await page.screenshot({ path: join(out, 'result.png') });
  const traceComplete = await page.waitForFunction(() => {
    const entries = (window as unknown as TestWindow).elsewhereCaptureTiming();
    return entries.filter(entry => entry.event === 'request').length === entries.filter(entry => entry.event === 'settled').length;
  }, undefined, { timeout: 1_500 }).then(() => true, () => false);
  const timings = await page.evaluate(() => (window as unknown as TestWindow).elsewhereCaptureTiming());
  await writeFile(join(out, 'status.json'), JSON.stringify({ candidate: candidate.gameSha, feedback, traceComplete, timings, pageErrors }, null, 2) + '\n');
  assert.match(feedback ?? '', /已采集 30 帧/, 'Normal root capture did not finish');

  const rows = await page.evaluate(() => {
    const capture = (window as unknown as TestWindow).elsewhereReadCapture()!;
    const decoder = new TextDecoder();
    return capture.map(({ rgb, camera }) => ({
      rgb: rgb.metadata, camera: camera.metadata, cameraLine: decoder.decode(camera.bytes),
    }));
  });
  assert.equal(rows.length, 30);
  const frameProof: { name: string; sha256: string; bytes: number; camera: CameraRow }[] = [];
  for (const [index, row] of rows.entries()) {
    const { rgb, camera, cameraLine } = row;
    assert.equal(rgb.channel, 'rgb');
    assert.equal(camera.channel, 'camera');
    assert.equal(rgb.encoding, 'png');
    assert.equal(camera.encoding, 'jsonl');
    assert.equal(rgb.candidateId, candidate.gameSha);
    assert.equal(rgb.episodeId, rows[0].rgb.episodeId);
    assert.equal(rgb.frameId, index);
    assert.equal(rgb.simTick, rows[0].rgb.simTick + index * 2);
    assert.equal(rgb.worldRevision, 0);
    assert.equal(rgb.width, 1280);
    assert.equal(rgb.height, 720);
    for (const field of ['candidateId', 'episodeId', 'frameId', 'simTick', 'worldRevision', 'width', 'height'] as const) {
      assert.equal(camera[field], rgb[field]);
    }
    const parsedCamera: CameraRow = JSON.parse(cameraLine);
    assert.equal(parsedCamera.simTick, rgb.simTick);
    assert.ok(Number.isFinite(parsedCamera.renderer.frameId));
    assert.equal(parsedCamera.cameraToWorld.length, 16);
    const previous = frameProof.at(-1);
    if (previous) assert.ok(parsedCamera.renderer.frameId > previous.camera.renderer.frameId);

    const base64 = await page.evaluate(async (ordinal) => {
      const png = (window as unknown as TestWindow).elsewhereReadCapture()![ordinal].rgb.bytes;
      const reader = new FileReader();
      const data = await new Promise<string>((resolve, reject) => {
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(new Blob([new Uint8Array(png)], { type: 'image/png' }));
      });
      return data.slice(data.indexOf(',') + 1);
    }, index);
    const png = Buffer.from(base64, 'base64');
    assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
    assert.equal(png.readUInt32BE(16), 1280);
    assert.equal(png.readUInt32BE(20), 720);
    const name = 'rgb-' + String(index).padStart(2, '0') + '.png';
    await writeFile(join(out, name), png);
    frameProof.push({ name, sha256: createHash('sha256').update(png).digest('hex'), bytes: png.length, camera: parsedCamera });
  }
  assert.notEqual(frameProof[0].sha256, frameProof.at(-1)!.sha256);
  assert.notDeepEqual(frameProof[0].camera.cameraToWorld, frameProof.at(-1)!.camera.cameraToWorld);
  const clipInputs = await page.evaluate(() => (window as unknown as TestWindow).elsewhereInputLog());
  const endTick = frameProof.at(-1)!.camera.simTick;
  const inputBlob = encodePlayerInputEpisode({
    candidateId: candidate.gameSha, seed: 0, tickRateHz: 60, firstTick: 1, endTick,
  }, { ...clipInputs, samples: clipInputs.samples.filter(sample => sample.simTick <= endTick) });
  await writeFile(join(out, 'clip-input.ewpi'), new Uint8Array(await inputBlob.arrayBuffer()));

  const episodeStatus = page.locator('#input-episode-status');
  const cancel = page.getByRole('button', { name: '取消输入记录', exact: true });
  await openSceneSettings(page);
  await page.getByRole('button', { name: '记录 10 分钟输入', exact: true }).click();
  const episodeDuringRecord = await episodeStatus.textContent();
  assert.match(episodeDuringRecord ?? '', /正在记录 60 Hz/);
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'world');
  await cancel.click();
  const episodeAfterCancel = await episodeStatus.textContent();
  assert.equal(episodeAfterCancel, '输入记录已取消。');
  assert.equal(await page.getByRole('link', { name: '下载键鼠输入日志', exact: true }).isVisible(), false);
  await page.screenshot({ path: join(out, 'input-episode-cancelled.png') });

  assert.deepEqual(pageErrors, []);
  await writeFile(join(out, 'camera.jsonl'), rows.map(row => row.cameraLine.trim()).join('\n') + '\n');
  await writeFile(join(out, 'readback.json'), JSON.stringify({
    scope: 'normal root with movement, 30 real SDK RGB/camera pairs, nominal 30 fps sampled every two fixed ticks',
    candidate: candidate.gameSha, sdkSha256: candidate.sdkDigest, chrome: browser.version(), feedback, frameProof,
    inputEpisodeControls: { episodeDuringRecord, episodeAfterCancel }, pageErrors,
  }, null, 2) + '\n');
  console.log(JSON.stringify({ out, candidate: candidate.gameSha, frames: rows.length, width: 1280, height: 720 }));
} finally {
  await browser?.close();
  lines.close();
  server.kill('SIGTERM');
}
