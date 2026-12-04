import { openSceneSettings, selectCommandLane } from './browser-acceptance.model-ui.ts';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { chromium, type Locator } from 'playwright';
import type { SceneReviewCapture, SceneReviewSightline } from './src/contracts/services/scene-review.ts';

interface ReviewData {
  readonly slot: number;
  readonly captures: readonly (Omit<SceneReviewCapture, 'png'> | null)[];
  readonly sameCamera: boolean | null;
  readonly sightline: SceneReviewSightline;
}

const [stageArg, outArg] = process.argv.slice(2);
assert.ok(stageArg && outArg, 'Use: node browser-acceptance.scene-review.ts STAGE OUTPUT');
const stage = resolve(stageArg), out = resolve(outArg);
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
  const page = await browser.newPage({ viewport: { width: 1320, height: 945 }, acceptDownloads: true });
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(`http://127.0.0.1:${Number(port)}`, { waitUntil: 'domcontentloaded' });
  const review = page.locator('#scene-review');
  const world = page.locator('#world');
  const field = page.getByLabel('世界指令');
  const slot = review.getByLabel('机位');
  const captureA = review.getByRole('button', { name: '截图 A', exact: true });
  const captureB = review.getByRole('button', { name: '截图 B', exact: true });
  async function submit(input: string, version: number) {
    await field.fill(input);
    await page.getByRole('button', { name: '发送', exact: true }).click();
    await page.getByText(`已保存 · 版本 ${version}`, { exact: true }).waitFor();
  }
  async function download(link: Locator, filename: string) {
    const [value] = await Promise.all([page.waitForEvent('download'), link.click()]);
    const target = join(out, filename);
    await value.saveAs(target);
    return readFile(target);
  }
  async function data(filename: string) {
    const value = await download(review.getByRole('link', { name: '下载评审读回' }), filename);
    return JSON.parse(value.toString()) as ReviewData;
  }
  async function sightline(target: readonly [number, number, number], expected: RegExp, filename: string) {
    for (const [axis, value] of ['X', 'Y', 'Z'].map((axis, index) => [axis, target[index]] as const)) {
      await review.getByLabel(`目标 ${axis}（m）`).fill(String(value));
    }
    await review.getByRole('button', { name: '检查视线' }).click();
    await review.getByText(expected).waitFor();
    return (await data(filename)).sightline;
  }
  await selectCommandLane(page, 'local');
  await submit('造一间小屋', 1);
  await openSceneSettings(page);
  await review.getByText('场景评审', { exact: true }).click();
  const blocked = await sightline([-2, 1, -1.5], /^有遮挡/u, 'blocked-ray.json');
  assert.ok(blocked.ok && blocked.blocked);
  assert.equal(blocked.ref?.entityId, 'house-1');
  const clear = await sightline([6, 1, 2], /^无遮挡/u, 'clear-ray.json');
  assert.ok(clear.ok && clear.visible);
  assert.deepEqual(clear.pointMeters, [6, 1, 2]);

  await openSceneSettings(page);
  await captureA.click();
  await review.getByText('已保存评审截图。', { exact: true }).waitFor();
  const aPng = await download(review.getByRole('link', { name: /下载 A/u }), 'view-A.png');
  await submit('把门刷成蓝色', 2);
  await world.focus();
  await page.keyboard.press('F6');
  await page.getByText('全景视图', { exact: true }).waitFor();
  await openSceneSettings(page);
  await captureB.click();
  await review.getByText('两张截图的实际机位一致。', { exact: true }).waitFor();
  const bPng = await download(review.getByRole('link', { name: /下载 B/u }), 'view-B.png');
  const pair = await data('same-view-pair.json');
  const [a, b] = pair.captures;
  assert.ok(a && b && pair.sameCamera);
  assert.equal(a.cameraKey, b.cameraKey);
  assert.deepEqual(a.camera, b.camera);
  assert.equal(a.stamp.worldRevision, 1);
  assert.equal(b.stamp.worldRevision, 2);
  assert.ok(b.frameId > a.frameId);
  for (const png of [aPng, bPng]) {
    assert.equal(png.readUInt32BE(16), 1280);
    assert.equal(png.readUInt32BE(20), 720);
  }
  const sha = (value: Uint8Array) => createHash('sha256').update(value).digest('hex');
  assert.notEqual(sha(aPng), sha(bPng));
  await page.getByText('全景视图', { exact: true }).waitFor();
  await page.screenshot({ path: join(out, 'comparison-panel.png') });

  const cameraKeys = [a.cameraKey];
  for (const index of [2, 3, 4]) {
    await slot.selectOption(String(index));
    if (index > 2) {
      await world.focus();
      await world.hover();
      const oldFov = await page.evaluate(() => (window as unknown as { elsewhereObservation: { overview: { horizontalFovRadians: number } } })
        .elsewhereObservation.overview.horizontalFovRadians);
      await page.mouse.wheel(0, -100);
      await page.waitForFunction(value => (window as unknown as { elsewhereObservation: { overview: { horizontalFovRadians: number } } })
        .elsewhereObservation.overview.horizontalFovRadians < value, oldFov);
    }
    await openSceneSettings(page);
    await captureA.click();
    await review.getByText('已保存评审截图。', { exact: true }).waitFor();
    const another = (await data(`camera-${index}.json`)).captures[0];
    assert.ok(another);
    cameraKeys.push(another.cameraKey);
  }
  assert.equal(new Set(cameraKeys).size, 4);
  await review.evaluate(element => {
    element.querySelector<HTMLButtonElement>('#review-capture-b')!.click();
    element.querySelector<HTMLButtonElement>('#review-cancel')!.click();
  });
  await review.getByText('截图已取消。', { exact: true }).waitFor();
  assert.equal((await data('cancelled-capture.json')).captures[1], null);
  const timing = JSON.parse((await download(review.getByRole('button', { name: '下载最近帧时' }), 'frame-times.json')).toString());
  assert.ok(timing.frameMs.length >= 30 && timing.frameMs.length <= 240);
  assert.ok(timing.frameMs.every((value: number) => Number.isFinite(value) && value > 0));
  assert.deepEqual(errors, []);
  await writeFile(join(out, 'readback.json'), JSON.stringify({ candidate: candidate.gameSha, sdkSha256: candidate.sdkDigest,
    chrome: browser.version(), blocked, clear, pair, cameraKeys, captureSha256: [sha(aPng), sha(bPng)],
    timingSamples: timing.frameMs.length, errors,
  }, null, 2) + '\n');
} finally {
  await browser?.close();
  lines.close();
  server.kill('SIGTERM');
}
