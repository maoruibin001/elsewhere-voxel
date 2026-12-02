import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { chromium, type Browser } from 'playwright';

const [stageArg, outArg] = process.argv.slice(2);
assert.ok(stageArg && outArg, 'Use: node browser-acceptance.module-services.ts STAGE OUTPUT');
const stage = resolve(stageArg);
const out = resolve(outArg);
const candidate = JSON.parse(await readFile(join(stage, 'candidate-manifest.json'), 'utf8'));
assert.equal(candidate.trackedClean, true);
await mkdir(out, { recursive: true });

const server = spawn(process.execPath, ['serve.mjs'], {
  cwd: stage, env: { ...process.env, EW_PROBE_PORT: '0' }, stdio: ['ignore', 'pipe', 'inherit'],
});
const lines = createInterface({ input: server.stdout! });
let browser: Browser | undefined;
try {
  const [port] = await once(lines, 'line', { signal: AbortSignal.timeout(10_000) });
  browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--disable-gpu'] });
  const page = await browser.newPage();
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('http://127.0.0.1:' + Number(port) + '/perf/runner/browser.html', { waitUntil: 'domcontentloaded' });
  const result = await page.evaluate(async () => {
    const gameEntry = '/game.js';
    const worldTokens = '/src/contracts/services/world.js';
    const contentTokens = '/src/contracts/services/content.js';
    const [{ startGameModules }, { StoreService }, { LggCompiler, RecipeRegistry }] = await Promise.all([
      import(gameEntry), import(worldTokens), import(contentTokens),
    ]);
    const runtime = await startGameModules({ sample() { throw new Error('This CPU scenario cannot submit a render'); } }, () => {});
    try {
      const compiler = runtime.read(LggCompiler);
      const recipes = runtime.read(RecipeRegistry);
      const store = runtime.read(StoreService);
      const bounds = { min: [0, 0, 0], max: [4, 3, 2] };
      const plan = { planId: 'trial-frame', bounds, modules: [{ moduleId: 'frame', bounds, dependsOn: [] }] };
      const modules = [{ moduleId: 'frame', revision: 1, description: { kind: 'grid-box-v1', materialId: 'copper',
        cutout: { min: [1, 0, 0], max: [3, 2, 2] } } }];
      const compiled = await compiler.compile(plan, modules, { worldRevision: 7, allowedMaterials: new Set(['copper']) });
      const rejected = await compiler.compile(plan, modules, { worldRevision: 7, allowedMaterials: new Set() });
      const recipeRead = await recipes.read({ name: '', revision: 1 });

      const slot = 'module-service-probe';
      await store.saveEpisodeParts(slot, [
        { id: 'journey', blob: new Blob(['world-proof']) },
        { id: 'journey.ewps', blob: new Blob(['motion-proof']) },
      ]);
      let conflict = '';
      try {
        await store.saveEpisodeParts(slot, [
          { id: 'partial', blob: new Blob(['new']) },
          { id: 'journey.ewps', blob: new Blob(['duplicate']) },
        ]);
      } catch (error) {
        conflict = (error as { code?: string })?.code ?? String(error);
      }
      const [storedWorld, storedMotion, rolledBack] = await Promise.all([
        store.loadEpisode(slot, 'journey'), store.loadEpisode(slot, 'journey.ewps'), store.loadEpisode(slot, 'partial'),
      ]);
      return { compiled, rejected, recipeRead, conflict, rolledBack,
        worldPart: await storedWorld?.text(), motionPart: await storedMotion?.text(), simTick: runtime.simTick };
    } finally {
      runtime.dispose();
    }
  });
  await writeFile(join(out, 'readback.json'), JSON.stringify({ candidate: candidate.gameSha, chrome: browser.version(),
    scope: 'real Chrome Worker and IndexedDB against staged module services, GPU disabled', result, errors }, null, 2) + '\n');
  assert.deepEqual(errors, []);
  assert.equal(result.compiled.ok, true);
  assert.equal(result.compiled.patch.ops.length, 3);
  assert.deepEqual(result.compiled.patch.dependencies, { worldRevision: 7 });
  assert.equal(result.rejected.code, 'INVALID_INPUT');
  assert.equal(result.recipeRead, null);
  assert.equal(result.conflict, 'EPISODE_PART_EXISTS');
  assert.equal(result.rolledBack, null);
  assert.equal(result.worldPart, 'world-proof');
  assert.equal(result.motionPart, 'motion-proof');
  assert.equal(result.simTick, 0);
} finally {
  await browser?.close();
  lines.close();
  server.kill('SIGTERM');
}
