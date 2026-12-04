import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { chromium } from 'playwright';
import type { PlayerOverviewPose } from './src/contracts/services/player-camera.ts';
import type { PlayerInputLog } from './src/contracts/services/player-input.ts';
import { decodePlayerInputEpisode, encodePlayerInputEpisode } from './src/kernel/index.ts';

interface Observation {
  readonly inputTick: number;
  readonly viewMode: 'player' | 'overview';
  readonly player: { readonly x: number; readonly y: number; readonly z: number };
  readonly overview?: PlayerOverviewPose;
}

interface TestWindow {
  readonly elsewhereObservation?: Observation;
  elsewhereInputLog(): PlayerInputLog;
}

const [stageArg, outArg] = process.argv.slice(2);
assert.ok(stageArg && outArg, 'Use: node browser-acceptance.overview.ts STAGE OUTPUT');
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
  const [port] = await once(lines, 'line', { signal: AbortSignal.timeout(10000) });
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  const page = await browser.newPage({ viewport: { width: 1320, height: 900 } });
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('http://127.0.0.1:' + Number(port), { waitUntil: 'domcontentloaded' });
  const canvas = page.locator('#world');
  await canvas.focus();
  const observe = () => page.evaluate(() => (window as unknown as TestWindow).elsewhereObservation!);
  const waitMode = async (mode: Observation['viewMode']) => {
    await page.waitForFunction(expected => (window as unknown as TestWindow).elsewhereObservation?.viewMode === expected, mode);
    return observe();
  };
  const picture = async (name: string) => createHash('sha256')
    .update(await canvas.screenshot({ path: join(out, name + '.png') })).digest('hex');

  const initial = await waitMode('player');
  const before = await picture('01-player');
  await page.keyboard.press('F6');
  const entered = await waitMode('overview');
  assert.ok(entered.overview);
  assert.equal(entered.overview.y, initial.player.y + 27);
  assert.equal(entered.overview.z, initial.player.z + 35);
  assert.equal(entered.overview.horizontalFovRadians, Math.PI / 2);
  assert.deepEqual(entered.player, initial.player);
  const overview = await picture('02-overview');
  assert.notEqual(overview, before);

  await page.keyboard.down('KeyW');
  try {
    await page.waitForFunction(z => ((window as unknown as TestWindow).elsewhereObservation?.overview?.z ?? Infinity) < z - 4,
      entered.overview.z);
  } finally {
    await page.keyboard.up('KeyW');
  }
  const moved = await observe();
  assert.deepEqual(moved.player, initial.player);
  const bounds = await canvas.boundingBox();
  assert.ok(bounds);
  await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
  await page.mouse.wheel(0, -100);
  await page.waitForFunction(() => ((window as unknown as TestWindow).elsewhereObservation?.overview?.horizontalFovRadians ?? Infinity) < Math.PI / 2);
  const zoomed = await observe();
  assert.ok(zoomed.overview && Math.abs(zoomed.overview.horizontalFovRadians - 86 * Math.PI / 180) < 0.000001);
  const zoom = await picture('03-panned-and-zoomed');
  assert.notEqual(zoom, overview);

  await page.keyboard.press('F6');
  const returned = await waitMode('player');
  assert.deepEqual(returned.player, initial.player);
  const after = await picture('04-returned');
  assert.equal(after, before);
  await page.keyboard.press('F6');
  const revisited = await waitMode('overview');
  assert.equal(revisited.overview?.horizontalFovRadians, zoomed.overview.horizontalFovRadians);
  await page.keyboard.press('F6');
  await waitMode('player');
  await page.keyboard.down('KeyW');
  try {
    await page.waitForFunction(z => ((window as unknown as TestWindow).elsewhereObservation?.player.z ?? Infinity) < z - 0.3, initial.player.z);
  } finally {
    await page.keyboard.up('KeyW');
  }
  const walked = await observe();
  assert.deepEqual(errors, []);
  const input = await page.evaluate(() => (window as unknown as TestWindow).elsewhereInputLog());
  assert.equal(input.samples.filter(sample => sample.overviewToggle).length, 4);
  assert.deepEqual(input.samples.flatMap(sample => sample.overviewWheel ?? []), [1]);
  const { samples } = input;
  assert.ok(samples.length > 1);
  const bytes = encodePlayerInputEpisode({ candidateId: candidate.gameSha, seed: 0,
    tickRateHz: 60, firstTick: samples[0].simTick, endTick: samples.at(-1)!.simTick }, input);
  const decoded = await decodePlayerInputEpisode(bytes);
  assert.deepEqual(decoded.log, input);
  const archive = new Uint8Array(await bytes.arrayBuffer());
  await writeFile(join(out, 'short-input.ewpi'), archive);
  await writeFile(join(out, 'readback.json'), JSON.stringify({
    scope: 'normal Chrome WebGPU canvas; F6, WASD, wheel, stationary character and input archive',
    candidate: candidate.gameSha, sdkSha256: candidate.sdkDigest, chrome: browser.version(),
    initial, entered, moved, zoomed, returned, revisited, walked, errors,
    imageHashes: { before, overview, zoom, after },
    input: { samples: samples.length, version: new DataView(archive.buffer).getUint16(4, true),
      sha256: createHash('sha256').update(archive).digest('hex') },
  }, null, 2) + '\n');
} finally {
  await browser?.close();
  lines.close();
  server.kill('SIGTERM');
}
