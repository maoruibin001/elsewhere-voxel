import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { chromium, type Browser } from 'playwright';
import type { ModuleContext } from './src/contracts/kernel.ts';
import type {
  ChunkPatchPublication, ChunkPatchPublisher, ChunkPatchService as ChunkPatchContract, PreparedChunkPatch,
} from './src/contracts/services/chunk-patch.ts';

const [stageArg, outArg, chunkArg] = process.argv.slice(2);
const catalogProbe = chunkArg === '--with-level-registry';
const surfaceProbe = chunkArg === '--with-chunk-artifacts' || catalogProbe;
const simulationProbe = chunkArg === '--with-world-services' || surfaceProbe;
const presentationProbe = chunkArg === '--with-presenter';
const chunkProbe = chunkArg === '--with-chunk-publisher' || simulationProbe;
assert.ok(stageArg && outArg && (!chunkArg || chunkProbe || presentationProbe),
  'Use: node browser-acceptance.module-services.ts STAGE OUTPUT [--with-chunk-publisher | --with-world-services | --with-chunk-artifacts | --with-level-registry | --with-presenter]');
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
  const result = await page.evaluate(async ({ checkChunks, checkSimulation, checkSurfaces, checkLevels, checkPresenter }) => {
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

      let chunkPublication;
      let simulation;
      let chunkArtifacts;
      let catalog;
      let presentation;
      if (checkChunks) {
        if (!compiled.ok) throw new Error('The real D1 Worker did not produce a patch');
        const worldEntry = '/src/world/index.js';
        const kernelEntry = '/src/kernel/index.js';
        const patchTokens = '/src/contracts/services/chunk-patch.js';
        const [{ module: world }, { bootstrap }, { ChunkPatchService }] = await Promise.all([
          import(worldEntry), import(kernelEntry), import(patchTokens),
        ]);
        const scope: { publisher?: ChunkPatchPublisher; next?: PreparedChunkPatch; result?: ChunkPatchPublication } = {};
        const consumer = { id: 'chunk-publication-probe', requires: [ChunkPatchService], install(ctx: ModuleContext) {
          const service = ctx.use<ChunkPatchContract>(ChunkPatchService);
          const active = service.create({ worldRevision: 7, allowedMaterials: new Set(['copper']) });
          scope.publisher = active;
          ctx.schedule({ id: 'chunk-publication-probe.admit', phase: 'admit', run() {
            if (scope.next) scope.result = active.publish(scope.next);
          } });
        } };
        const worldHost = await bootstrap([world, consumer], { seed: 0 });
        try {
          const { publisher } = scope;
          if (!publisher) throw new Error('Missing public chunk publisher from the staged world module');
          const before = publisher.snapshot();
          const prepared = publisher.prepare(compiled.patch);
          if (!prepared.ok) throw new Error(prepared.message);
          scope.next = prepared.prepared;
          worldHost.stepTo(1);
          const first = scope.result;
          if (!first?.ok) throw new Error(first?.message ?? 'No fixed-step publication');
          const record = first.snapshot.readChunk('0,0,0');
          if (!record) throw new Error('The published solid has no chunk');
          let filledCells = 0;
          for (const cell of record.cells) filledCells += Number(cell !== 0);
          worldHost.stepTo(2);
          const duplicate = scope.result as ChunkPatchPublication | undefined;
          chunkPublication = { revisionBefore: before.worldRevision, oldChunkCountAfter: before.chunkKeys().length,
            revisionAfter: first.snapshot.worldRevision, diffCount: first.chunkDiffs.length,
            filledCells, materials: record.palette, duplicate: duplicate?.ok === false ? duplicate.code : null };
        } finally {
          worldHost.dispose();
        }
      }

      if (checkSimulation) {
        const patchTokens = '/src/contracts/services/chunk-patch.js';
        const ruleTokens = '/src/contracts/services/rules.js';
        const fieldTokens = '/src/contracts/services/field.js';
        const [{ ChunkPatchService }, { RuleService }, { FieldService }] = await Promise.all([
          import(patchTokens), import(ruleTokens), import(fieldTokens),
        ]);
        const initial = runtime.read(ChunkPatchService).create({ worldRevision: 0, allowedMaterials: new Set(['copper']) });
        const rules = runtime.read(RuleService);
        const field = runtime.read(FieldService);
        rules.configure(['pulse-b', 'pulse-a'].map(behaviorId => ({ behaviorId, type: 'periodic-trigger',
          parameters: { firstTick: 1, periodTicks: 2, cooldownTicks: 0 } })));
        field.configureWater({ regionId: 'closed-plot', originCellX: 0, originCellZ: 0, width: 2, height: 1,
          floor: new Int32Array([0, 0]), depth: new Uint16Array([8, 0]), worldRevision: 7, metersPerHeightUnit: .125,
          edgesPerTick: 1, unitsPerEdge: 2 });
        runtime.stepTo(1);
        const sample = { simTick: 0, worldRevision: 0, depthUnits: 0, depthMeters: 0, wet: false };
        const found = field.readWater('closed-plot', 1, 0, sample);
        const beforeMissing = { ...sample };
        const missing = field.readWater('closed-plot', 2, 0, sample);
        simulation = { initialRevision: initial.snapshot().worldRevision, requests: rules.snapshot().requests,
          worldEdited: initial.snapshot().chunkKeys().length !== 0, found, sample, beforeMissing, missing,
          accounting: field.waterAccount('closed-plot') };
      }

      if (checkSurfaces) {
        if (!compiled.ok) throw new Error(compiled.message);
        const patchTokens = '/src/contracts/services/chunk-patch.js';
        const renderTokens = '/src/contracts/services/render.js';
        const [{ ChunkPatchService }, { ChunkSurfaceService }] = await Promise.all([
          import(patchTokens) as Promise<typeof import('./src/contracts/services/chunk-patch.ts')>,
          import(renderTokens) as Promise<typeof import('./src/contracts/services/render.ts')>,
        ]);
        const publisher = runtime.read(ChunkPatchService).create({ worldRevision: 7, allowedMaterials: new Set(['copper']) });
        const preparation = publisher.prepare(compiled.patch);
        if (!preparation.ok) throw new Error(preparation.message);
        const next = publisher.inspectPrepared(preparation.prepared);
        if (!next.ok) throw new Error(next.message);
        const surfaces: import('./src/contracts/services/render.ts').ChunkSurfaceService = runtime.read(ChunkSurfaceService);
        const artifacts = await surfaces.prepare(next.snapshot, ['1,0,0', '0,0,0']);
        chunkArtifacts = { currentRevision: publisher.snapshot().worldRevision, cancelled: publisher.cancel(preparation.prepared).ok,
          artifacts: artifacts.map(({ key, worldRevision, mesh, materialIds, collisionRegions }) => ({
            key, worldRevision, hasMesh: mesh !== null, materials: materialIds, boxes: collisionRegions.length / 6,
          })) };
      }

      if (checkLevels) {
        const token = '/src/contracts/services/levels.js';
        const { LevelService } = await import(token) as typeof import('./src/contracts/services/levels.ts');
        const levels: import('./src/contracts/services/levels.ts').LevelService = runtime.read(LevelService);
        const listed = levels.list().map(({ id, revision }) => ({ id, revision }));
        const canPrepare = { worldRevision: 13, services: new Set(['chunk-patch@1']), materials: new Set(['stone']),
          rules: new Set<string>(), panels: new Set<string>() };
        const prepared = levels.prepare('gravel-court', 1, canPrepare);
        const absentVersion = levels.get('gravel-court', 2);
        const dependencyError = levels.prepare('gravel-court', 1, { ...canPrepare, services: new Set<string>() });
        catalog = { listed,
          prepared: prepared.ok ? { worldRevision: prepared.worldRevision, patch: prepared.patch } : prepared,
          absentVersion, dependencyError,
        };
      }

      if (checkPresenter) {
        const token = '/src/contracts/services/presenter.js';
        const { PresenterService } = await import(token) as typeof import('./src/contracts/services/presenter.ts');
        const presenter: import('./src/contracts/services/presenter.ts').PresenterService = runtime.read(PresenterService);
        const planBounds = { min: [0, 0, 0], max: [4, 5, 2] } as const;
        const handle = presenter.open({ planId: 'construction-probe', bounds: planBounds, modules: [
          { moduleId: 'base', bounds: { min: [0, 0, 0], max: [4, 3, 2] }, dependsOn: [] },
          { moduleId: 'top', bounds: { min: [0, 3, 0], max: [4, 5, 2] }, dependsOn: ['base'] },
        ] }, { firstTick: 1, previewTicks: 1, moduleTicks: 2, mode: 'staged' });
        handle.markReady('base');
        handle.markReady('top');
        const ticks = [];
        for (let tick = 1; tick <= 4; tick++) {
          runtime.stepTo(tick);
          ticks.push({ tick: handle.tick, phase: handle.phase, progress: handle.modules.map(module => module.progress) });
        }
        const cancelQueued = handle.requestCancel();
        runtime.stepTo(5);
        presentation = { ticks, cancelQueued, finalPhase: handle.phase, admissionStarted: handle.admissionStarted,
          closed: presenter.close(handle) };
      }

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
      return { compiled, rejected, recipeRead, conflict, rolledBack, chunkPublication, simulation, chunkArtifacts, catalog, presentation,
        worldPart: await storedWorld?.text(), motionPart: await storedMotion?.text(), simTick: runtime.simTick };
    } finally {
      runtime.dispose();
    }
  }, { checkChunks: chunkProbe, checkSimulation: simulationProbe, checkSurfaces: surfaceProbe, checkLevels: catalogProbe,
    checkPresenter: presentationProbe });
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
  assert.equal(result.simTick, presentationProbe ? 5 : Number(simulationProbe));
  if (chunkProbe) {
    assert.deepEqual(result.chunkPublication, { revisionBefore: 7, oldChunkCountAfter: 0,
      revisionAfter: 8, diffCount: 1, filledCells: 16, materials: ['copper'], duplicate: 'PUBLISH_REJECTED' });
  }
  if (simulationProbe) {
    const resultAtTick = result.simulation;
    assert.ok(resultAtTick);
    assert.equal(resultAtTick.initialRevision, 0);
    assert.equal(resultAtTick.worldEdited, false);
    assert.deepEqual(resultAtTick.requests, [{ ruleId: 'pulse-a', simTick: 1 }, { ruleId: 'pulse-b', simTick: 1 }]);
    assert.equal(resultAtTick.found, true);
    assert.equal(resultAtTick.missing, false);
    assert.deepEqual(resultAtTick.sample, resultAtTick.beforeMissing);
    assert.equal(resultAtTick.sample.simTick, 1);
    assert.equal(resultAtTick.sample.worldRevision, 7);
    assert.equal(resultAtTick.sample.wet, true);
    assert.equal(resultAtTick.accounting.totalUnits, 8);
  }
  if (surfaceProbe) {
    assert.equal(result.chunkArtifacts?.currentRevision, 7);
    assert.equal(result.chunkArtifacts?.cancelled, true);
    assert.deepEqual(result.chunkArtifacts?.artifacts, [
      { key: '1,0,0', worldRevision: 8, hasMesh: false, materials: [], boxes: 0 },
      { key: '0,0,0', worldRevision: 8, hasMesh: true, materials: ['copper'], boxes: 3 },
    ]);
  }
  if (catalogProbe) {
    assert.ok(result.catalog);
    assert.deepEqual(result.catalog.listed, [{ id: 'gravel-court', revision: 1 }]);
    const { prepared } = result.catalog;
    assert.ok('patch' in prepared && prepared.patch);
    assert.equal(prepared.worldRevision, 13);
    assert.deepEqual(prepared.patch.dependencies, { worldRevision: 13 });
    assert.equal(prepared.patch.ops.length, 5);
    assert.equal(result.catalog.absentVersion.ok ? null : result.catalog.absentVersion.code, 'NOT_FOUND');
    assert.equal(result.catalog.dependencyError.ok ? null : result.catalog.dependencyError.code, 'MISSING_DEPENDENCY');
  }
  if (presentationProbe) {
    assert.deepEqual(result.presentation, {
      ticks: [
        { tick: 1, phase: 'preview', progress: [0, 0] },
        { tick: 2, phase: 'building', progress: [0, 0] },
        { tick: 3, phase: 'building', progress: [0.5, 0] },
        { tick: 4, phase: 'building', progress: [1, 0] },
      ],
      cancelQueued: true, finalPhase: 'cancelled', admissionStarted: false, closed: true,
    });
  }
} finally {
  await browser?.close();
  lines.close();
  server.kill('SIGTERM');
}
