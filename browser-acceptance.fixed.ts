import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { chromium } from 'playwright';

type Observation = { runtime: string; inputTick: number; player: { x: number; y: number; z: number } };
type InputLog = {
  schemaVersion: number;
  discardedTicks: number;
  discardedLookEvents: number;
  samples: { simTick: number; buttons: number; look: number[]; paused: boolean }[];
};
type TestWindow = { elsewhereObservation?: Observation; elsewhereInputLog(): InputLog };

const [stageArg, outArg] = process.argv.slice(2);
assert.ok(stageArg && outArg, 'Use: node browser-acceptance.fixed.ts STAGE OUTPUT');
const stage = resolve(stageArg);
const out = resolve(outArg);
const candidate = JSON.parse(await readFile(join(stage, 'candidate-manifest.json'), 'utf8'));
assert.equal(candidate.trackedClean, true);
await mkdir(out, { recursive: true });
const server = spawn(process.execPath, ['serve.mjs'], {
  cwd: stage, env: { ...process.env, EW_PROBE_PORT: '0' },
  stdio: ['ignore', 'pipe', 'inherit'],
});
const lines = createInterface({ input: server.stdout! });
let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
try {
  const [port] = await once(lines, 'line', { signal: AbortSignal.timeout(10_000) });
  const origin = 'http://127.0.0.1:' + Number(port);
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  const page = await browser.newPage({ viewport: { width: 1320, height: 858 } });
  const pageErrors: string[] = [];
  page.on('pageerror', error => pageErrors.push(error.message));
  await page.goto(origin, { waitUntil: 'domcontentloaded', timeout: 20_000 });
  await page.waitForFunction(() => {
    return (window as unknown as TestWindow).elsewhereObservation?.runtime === 'fixed-60hz';
  }, undefined, { timeout: 25_000 });
  const canvas = page.locator('#world');
  await canvas.focus();

  const observe = () => page.evaluate(() => (window as unknown as TestWindow).elsewhereObservation!);
  const initial = await observe();
  await page.screenshot({ path: join(out, 'before.png') });
  await page.keyboard.down('Space');
  try {
    await page.waitForFunction((baselineY) => {
      return ((window as unknown as TestWindow).elsewhereObservation?.player.y ?? 0) > baselineY + .35;
    }, initial.player.y, { timeout: 4_000 });
  } finally {
    await page.keyboard.up('Space');
  }
  const airborne = await observe();
  await page.screenshot({ path: join(out, 'airborne.png') });
  await page.waitForFunction((baselineY) => {
    const y = (window as unknown as TestWindow).elsewhereObservation?.player.y;
    return typeof y === 'number' && y <= baselineY + .04;
  }, initial.player.y, { timeout: 4_000 });
  const landed = await observe();

  const box = await canvas.boundingBox();
  assert.ok(box);
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  try {
    await page.mouse.move(x + 200, y + 20, { steps: 6 });
  } finally {
    await page.mouse.up();
  }
  await page.waitForFunction((tick) => {
    return ((window as unknown as TestWindow).elsewhereObservation?.inputTick ?? 0) > tick;
  }, landed.inputTick, { timeout: 4_000 });
  const looked = await observe();
  assert.ok(Math.hypot(looked.player.x - landed.player.x, looked.player.z - landed.player.z) < .0001,
    'Dragging the camera should not translate the player beyond contact rounding');
  assert.ok(Math.abs(looked.player.y - landed.player.y) < .08);
  await page.screenshot({ path: join(out, 'after-look.png') });
  await page.keyboard.down('KeyW');
  try {
    await page.waitForFunction((initialX) => {
      const xCoordinate = (window as unknown as TestWindow).elsewhereObservation?.player.x;
      return typeof xCoordinate === 'number' && Math.abs(xCoordinate - initialX) > .3;
    }, looked.player.x, { timeout: 4_000 });
  } finally {
    await page.keyboard.up('KeyW');
  }
  const walked = await observe();
  const input = await page.evaluate(() => (window as unknown as TestWindow).elsewhereInputLog());
  assert.equal(input.schemaVersion, 1);
  assert.equal(input.discardedTicks, 0);
  assert.equal(input.discardedLookEvents, 0);
  assert.ok(input.samples.length > 5);
  assert.ok(input.samples.every((sample, index) => sample.simTick === index + 1));
  assert.ok(input.samples.some(sample => (sample.buttons & 16) !== 0), 'Space missing from fixed ticks');
  assert.ok(input.samples.some(sample => (sample.buttons & 1) !== 0), 'W missing from fixed ticks');
  assert.ok(input.samples.some(sample => sample.look.length > 0), 'Mouse motion missing from fixed ticks');
  assert.equal(walked.runtime, 'fixed-60hz');
  assert.deepEqual(pageErrors, []);
  await writeFile(join(out, 'readback.json'), JSON.stringify({
    scope: 'normal root page; ordinary jump, mouse drag and walk; read-only input diagnostics',
    candidate: candidate.gameSha, sdkSha256: candidate.sdkDigest,
    chrome: browser.version(), initial, airborne, landed, looked, walked, input, pageErrors,
  }, null, 2) + '\n');
  console.log(JSON.stringify({ out, candidate: candidate.gameSha, inputTicks: input.samples.length }));
} finally {
  await browser?.close();
  lines.close();
  server.kill('SIGTERM');
}
