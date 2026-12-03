import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { chromium } from 'playwright';

interface WaterMotionObservation {
  readonly inputTick: number;
  readonly player: { readonly x: number; readonly y: number; readonly z: number };
  readonly revision: number;
}
type GameWindow = Window & {
  elsewhereObservation?: WaterMotionObservation;
  elsewhereWaterView?: () => { readonly surfaces: readonly string[] };
};
const [stageArg, outArg] = process.argv.slice(2);
assert.ok(stageArg && outArg, 'Use: node browser-acceptance.water-motion.ts STAGE OUTPUT');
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
  const origin = `http://127.0.0.1:${Number(port)}`;
  browser = await chromium.launch({ channel: 'chrome', headless: process.env.EW_ACCEPTANCE_HEADED !== '1' });
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));

  await page.goto(origin + '/runtime/empty.html', { waitUntil: 'domcontentloaded' });
  const archiveSummary = await page.evaluate(async () => {
    const [{ startGameModules }, { StoreService }, { WaterWorldService }, { initialWorldState, validateWorldState }] =
      await Promise.all([import('/game.js' as string), import('/src/contracts/services/world.js' as string),
        import('/src/contracts/services/water-world.js' as string), import('/world-state.mjs' as string)]);
    const runtime = await startGameModules({ sample() { throw new Error('The motion fixture prepares a water archive only'); } }, () => {});
    const store = await runtime.read(StoreService).openWorld({ slot: 'prairie',
      initialState: initialWorldState(), validateState: validateWorldState, seed: 0 });
    try {
      const width = 16, height = 40, originCellZ = -8;
      const depth = new Uint16Array(width * height);
      const barriers = new Uint8Array(depth.length);
      for (let row = 0; row < height; row++) {
        const z = originCellZ + row;
        if (z === 21 || z === 14 || z === 4) barriers.fill(1, row * width, (row + 1) * width);
        if (z >= 15 && z <= 20) depth.fill(49, row * width, (row + 1) * width);
        if (z >= 5 && z <= 13) depth.fill(110, row * width, (row + 1) * width);
      }
      const session = runtime.read(WaterWorldService).open({ regionId: 'motion-stripes', seed: 0, worldRevision: 0,
        originCellX: -8, originCellZ, width, height, metersPerCell: 0.25, metersPerHeightUnit: 0.01,
        floor: new Int32Array(depth.length), depth, barriers });
      const snapshot = session.exportState();
      const saved = snapshot && await store.saveSettledWater(snapshot);
      if (!saved?.ok) throw new Error('Unable to prepare the layered water save');
      return { id: snapshot.regionId, width, height, shallowMeters: 0.49, deepMeters: 1.1,
        revision: store.state.revision, waterUnits: snapshot.depth.reduce((sum: number, units: number) => sum + units, 0) };
    } finally {
      await store.close();
      runtime.dispose();
    }
  });

  await page.goto(origin, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => {
    const game = window as GameWindow;
    return game.elsewhereObservation?.revision === 0 && (game.elsewhereWaterView?.().surfaces.length ?? 0) >= 2;
  });
  const canvas = page.locator('#world');
  await canvas.focus();
  await canvas.screenshot({ path: join(out, '01-water-course.png') });
  const walking = page.evaluate(() => new Promise<WaterMotionObservation[]>((resolve, reject) => {
    const samples: WaterMotionObservation[] = [];
    let firstTime: number | undefined;
    function next(now: number) {
      firstTime ??= now;
      const observation = (window as GameWindow).elsewhereObservation;
      if (observation && observation.inputTick !== samples.at(-1)?.inputTick) samples.push(observation);
      if (observation && observation.player.z <= 0.2) resolve(samples);
      else if (now - firstTime > 12_000) reject(new Error('The player did not exit the wet course'));
      else requestAnimationFrame(next);
    }
    requestAnimationFrame(next);
  }));
  await page.keyboard.down('KeyW');
  let observed: WaterMotionObservation[];
  try { observed = await walking; }
  finally { await page.keyboard.up('KeyW'); }
  await canvas.screenshot({ path: join(out, '02-exited.png') });

  function motionIn(minimum: number, maximum: number) {
    const safe = (entry: WaterMotionObservation) => entry.player.z >= minimum && entry.player.z <= maximum;
    const speeds = observed.slice(1).flatMap((next, position) => {
      const prior = observed[position];
      if (!safe(prior) || !safe(next) || next.inputTick <= prior.inputTick) return [];
      return [(prior.player.z - next.player.z) * 60 / (next.inputTick - prior.inputTick)];
    });
    assert.ok(speeds.length >= 8, 'Too few ordinary player motion samples');
    const sorted = [...speeds].sort((left, right) => left - right);
    return { p50MetersPerSecond: sorted[Math.ceil(speeds.length / 2) - 1], speeds };
  }
  const dry = motionIn(5.75, 6.35);
  const shallow = motionIn(4, 5);
  const deep = motionIn(1.55, 3.15);
  const exit = motionIn(0.25, 0.9);
  const median = [dry, shallow, deep, exit].map(entry => entry.p50MetersPerSecond);
  assert.ok(Math.abs(median[0] - 3.06) < 0.06);
  assert.ok(median[1] > 1.7 && median[1] < 2.65);
  assert.ok(Math.abs(median[2] - 1.377) < 0.06);
  assert.ok(Math.abs(median[3] - median[0]) < 0.06);
  assert.deepEqual(errors, []);
  await writeFile(join(out, 'readback.json'), JSON.stringify({ candidate: candidate.gameSha, sdkSha256: candidate.sdkDigest,
    chrome: browser.version(), scope: 'ordinary keyboard travel over a valid prepared water save', archiveSummary, dry, shallow, deep,
    exit, observed, errors }, null, 2) + '\n');
} finally {
  await browser?.close();
  lines.close();
  server.kill('SIGTERM');
}
