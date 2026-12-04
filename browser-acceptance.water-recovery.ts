import { openSceneSettings, selectCommandLane } from './browser-acceptance.model-ui.ts';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { chromium } from 'playwright';

interface WaterView {
  readonly account: { readonly worldRevision: number; readonly totalUnits: number } | null;
  readonly sources: readonly string[];
  readonly surfaces: readonly string[];
}
type GameWindow = Window & {
  elsewhereObservation?: { readonly revision: number };
  elsewhereWaterView?: () => WaterView;
};
const [stageArg, outArg] = process.argv.slice(2);
assert.ok(stageArg && outArg, 'Use: node browser-acceptance.water-recovery.ts STAGE OUTPUT');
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
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  const page = await browser.newPage({ viewport: { width: 1320, height: 960 } });
  page.setDefaultTimeout(30_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  async function observe(revision: number, wet: boolean) {
    await page.waitForFunction(({ revision, wet }) => {
      const game = window as GameWindow;
      const water = game.elsewhereWaterView?.();
      if (game.elsewhereObservation?.revision !== revision || !water) return false;
      return wet ? water.account?.worldRevision === revision && water.surfaces.length > 0 : water.account === null;
    }, { revision, wet });
    return page.evaluate(() => (window as GameWindow).elsewhereWaterView!());
  }
  const canvas = page.locator('#world');
  async function screenshot(name: string) {
    return createHash('sha256').update(await canvas.screenshot({ path: join(out, name) })).digest('hex');
  }

  await page.goto(origin, { waitUntil: 'domcontentloaded' });
  await observe(0, false);
  const dry = await screenshot('01-initial-dry.png');

  await page.goto(origin + '/runtime/empty.html', { waitUntil: 'domcontentloaded' });
  const seeded = await page.evaluate(async () => {
    const [
      { startGameModules }, { StoreService }, { StoredWaterService }, { WaterWorldService }, { initialWorldState, validateWorldState },
    ] = await Promise.all([
      import('/game.js' as string), import('/src/contracts/services/world.js' as string),
      import('/src/contracts/services/stored-water.js' as string), import('/src/contracts/services/water-world.js' as string),
      import('/world-state.mjs' as string),
    ]);
    const runtime = await startGameModules({ sample() { throw new Error('No capture used while preparing the save'); } }, () => {});
    const store = await runtime.read(StoreService).openWorld({
      slot: 'prairie', initialState: initialWorldState(), validateState: validateWorldState, seed: 0,
    });
    try {
      const region = { regionId: 'historic-prairie', originCellX: -8, originCellZ: 8, width: 16, height: 16,
        metersPerCell: 0.25, metersPerHeightUnit: 0.01, seed: 0 };
      const source = { id: 'historic-spring', cellX: 0, cellZ: 16, targetDepthUnits: 80, maxUnitsPerTick: 20 };
      const author = runtime.read(StoredWaterService);
      const plan = author.planEdit(store.state, { expectedRevision: 0, region, sources: [{ kind: 'set', source }] });
      if (!plan.ok) throw new Error(plan.message);
      const field = runtime.read(WaterWorldService).open({ ...region, worldRevision: 0, floor: new Int32Array(256) });
      const delta = author.projectDelta(store.state, plan.nextState, 0, () => null);
      if (!delta.ok || !delta.change) throw new Error('No saved water source delta');
      const change = field.prepare(delta.change);
      if (!change.ok) throw new Error('Unable to prepare the save fixture');
      const accepted = await store.commit({ requestId: 'historic-water-fixture', fingerprint: 'historic-water-fixture',
        expectedRevision: 0, nextState: plan.nextState, receipt: plan.receipt, admittedTick: 1 });
      if (!accepted.ok) throw new Error(accepted.message);
      const joined = runtime.structureAdmissionClock.schedule((tick: number) => {
        if (!field.publish(change.prepared, tick).ok) throw new Error('Fixed save fixture publication failed');
      });
      runtime.stepTo(50);
      await joined;
      const archive = field.exportState();
      const persisted = archive && await store.saveSettledWater(archive);
      if (!persisted?.ok) throw new Error('The solved water was not saved');
      const checkpoint = await store.saveCheckpoint('历史水源', archive);
      if (!checkpoint.ok) throw new Error(checkpoint.message);
      return { revision: store.state.revision, localTick: archive.localTick,
        nativeDepthUnits: archive.depth.reduce((sum: number, value: number) => sum + value, 0) };
    } finally {
      await store.close();
      runtime.dispose();
    }
  });
  assert.ok(seeded.nativeDepthUnits > 0);

  await page.goto(origin, { waitUntil: 'domcontentloaded' });
  const restored = await observe(1, true);
  assert.deepEqual(restored.sources, ['historic-spring']);
  const wet = await screenshot('02-historic-water-restored.png');
  assert.notEqual(wet, dry);
  await selectCommandLane(page, 'local');
  await page.getByLabel('世界指令').fill('撤销刚才的操作');
  await page.getByRole('button', { name: '发送', exact: true }).click();
  await page.getByRole('log').getByText('已撤销刚才的水场修改。', { exact: true }).waitFor();
  const removed = await observe(2, true);
  assert.deepEqual(removed.sources, []);
  assert.ok(removed.account!.totalUnits > 0);
  await page.reload({ waitUntil: 'domcontentloaded' });
  const reopened = await observe(2, true);
  assert.deepEqual(reopened.sources, []);
  assert.equal(reopened.account!.totalUnits, removed.account!.totalUnits);

  await page.getByText('世界检查点', { exact: true }).click();
  await page.getByLabel('恢复目标', { exact: true }).selectOption('历史水源');
  await openSceneSettings(page);
  await page.getByRole('button', { name: '恢复检查点', exact: true }).click();
  await page.getByText('已恢复检查点「历史水源」。', { exact: true }).waitFor();
  const recovered = await observe(3, true);
  assert.deepEqual(recovered.sources, ['historic-spring']);
  await screenshot('03-recovered-checkpoint.png');
  assert.deepEqual(errors, []);
  await writeFile(join(out, 'readback.json'), JSON.stringify({ candidate: candidate.gameSha, sdkSha256: candidate.sdkDigest,
    chrome: browser.version(), scope: 'valid generated IndexedDB save loaded through the ordinary WebGPU game',
    seedFixture: seeded, restored, removed, reopened, recovered, dry, wet, errors }, null, 2) + '\n');
} finally {
  await browser?.close();
  lines.close();
  server.kill('SIGTERM');
}
