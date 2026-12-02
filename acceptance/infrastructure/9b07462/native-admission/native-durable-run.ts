import assert from 'node:assert/strict';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';

const stage = resolve(process.argv[2]);
const destination = resolve(process.argv[3]);
const expected = process.argv[4];
const manifest = JSON.parse(await readFile(join(stage, 'candidate-manifest.json'), 'utf8'));
assert.equal(manifest.gameSha, expected);
assert.equal(manifest.trackedClean, true);
const server = spawn(process.execPath, ['serve.mjs'], {
  cwd: stage, env: { ...process.env, EW_PROBE_PORT: '0' }, stdio: ['ignore', 'pipe', 'inherit'],
});
const lines = createInterface({ input: server.stdout });
const errors: string[] = [];
const phases: string[] = [];
const report: { candidate: string; sdkSha256: string; errors: string[]; phases: string[]; chrome?: string; native?: unknown; failure?: string } =
  { candidate: manifest.gameSha, sdkSha256: manifest.sdkDigest, errors, phases };
let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
const stop = setTimeout(() => { void browser?.close(); server.kill('SIGTERM'); }, 32_000);
try {
  const [port] = await once(lines, 'line', { signal: AbortSignal.timeout(8000) });
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  report.chrome = browser.version();
  const page = await browser.newPage({ viewport: { width: 1024, height: 720 } });
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => {
    if (message.text().startsWith('D3-native ')) phases.push(message.text());
  });
  await page.goto('http://127.0.0.1:' + Number(port) + '/perf/runner/browser.html', { waitUntil: 'domcontentloaded', timeout: 8000 });
  report.native = await page.evaluate(async () => {
    const phase = (name, value = '') => console.log('D3-native ' + name + ' ' + value);
    phase('imports');
    const [{ createPrairieScene }, { bootstrap }, { module }, { ChunkSurfaceService, ChunkSurfaceAdmissionService },
      { PhysicsWorldResource, RigidBody }, { Materials, Visibility, VisibilityStateValue }] = await Promise.all([
      import('/scene.mjs'), import('/src/kernel/index.js'), import('/src/render/index.js'),
      import('/src/contracts/services/render.js'), import('@forgeax/engine/physics'), import('@forgeax/engine/render'),
    ]);
    const [{ module: worldModule }, { module: storeModule }, { module: contentModule }, { StoreService },
      { StoredStructureService }, { ChunkPatchService }, { LggCompiler }, { initialWorldState, validateWorldState }] = await Promise.all([
        import('/src/world/index.js'), import('/src/store/index.js'), import('/src/content/index.js'),
        import('/src/contracts/services/world.js'), import('/src/contracts/services/stored-structures.js'),
        import('/src/contracts/services/chunk-patch.js'), import('/src/contracts/services/content.js'), import('/world-state.mjs'),
      ]);
    const check = (condition, description) => { if (!condition) throw new Error(description); };
    const canvas = document.createElement('canvas');
    canvas.width = 640;
    canvas.height = 360;
    document.body.append(canvas);
    let sceneHost;
    phase('create-scene');
    const scene = await createPrairieScene(canvas, value => { sceneHost = value; });
    check(sceneHost, 'No Prairie SDK scene host');
    const { world, renderer } = sceneHost;
    const physics = world.getResource(PhysicsWorldResource);
    const assets = world.assets;
    const dt = 1 / 60;
    let staged;
    const app = await bootstrap([module, worldModule, storeModule, contentModule, {
      id: 'd3-native-admission-probe', requires: [ChunkSurfaceAdmissionService, ChunkSurfaceService],
      install(ctx) {
        ctx.schedule({ id: 'd3-native-admission-probe.admit', phase: 'admit', run() { staged?.enqueue(); } });
      },
    }]);
    const accepted = [];
    let layer;
    const options = { slot: 'native-structure-transaction', initialState: initialWorldState(), validateState: validateWorldState };
    const stores = app.read(StoreService);
    const plans = app.read(StoredStructureService);
    const patches = app.read(ChunkPatchService);
    const compiler = app.read(LggCompiler);
    const allowedMaterials = new Set(['clay', 'stone']);
    let storage = await stores.openWorld(options);
    try {
      check((await storage.saveCheckpoint('empty')).ok, 'Could not save empty durable structure checkpoint');
      phase('initial-render');
      const firstDraw = await scene.renderCommitted();
      phase('initial-ready', firstDraw.frameId);
      const rendererHost = Object.fromEntries([
        'prepareDynamicGeometryCandidates', 'prepareDynamicGeometryPipelines', 'cancelDynamicGeometry',
        'retireDynamicGeometry', 'retireSupersededDynamicGeometry', 'dynamicGeometryReceipt',
      ].map(name => [name, renderer[name].bind(renderer)]));
      rendererHost.prepareDynamicGeometryPipelines = async (candidates, options) => {
        const revision = candidates[0]?.revision;
        phase('pipelines-start', revision);
        let settled = false;
        const prepared = renderer.prepareDynamicGeometryPipelines(candidates, options)
          .finally(() => { settled = true; });
        for (let frame = 0; !settled && frame < 8; frame++) {
          const drawn = await scene.renderCommitted();
          phase('old-scene-preparation-frame', drawn.frameId);
        }
        check(settled, 'Native pipelines did not settle after 8 real old-scene draws');
        const result = await prepared;
        phase('pipelines-complete', result.ok ? revision : result.error.message);
        return result;
      };
      rendererHost.acceptDynamicGeometryCandidates = (candidates, ordering) => {
        const value = renderer.acceptDynamicGeometryCandidates(candidates, ordering);
        if (value.ok) accepted.push(...value.value);
        return value;
      };
      const materials = new Map([
        ['clay', assets.create(Materials.standard({ baseColor: [.64, .22, .15, 1] })).unwrap()],
        ['stone', assets.create(Materials.standard({ baseColor: [.38, .46, .55, 1] })).unwrap()],
      ]);
      layer = app.read(ChunkSurfaceAdmissionService).create({ world, renderer: rendererHost, assets,
        resolveMaterial: id => materials.get(id),
        async waitForPhysicsBodies(entities) {
          phase('bodies-start', entities.length);
          world.update(dt).unwrap();
          check(entities.every(entity => physics.hasBody(entity)), 'GPU fixture native bodies did not sync');
          phase('bodies-ready', entities.length);
        },
      });
      const surfaces = app.read(ChunkSurfaceService);
      const keys = ['-1,0,0', '0,0,0'];
      async function draft(colors) {
        const base = storage.state.revision;
        if (!colors.length) return storage.planCheckpointRestore('empty');
        const volumes = [
          { min: [-12, 0, 12], max: [-3, 10, 13] }, { min: [-3, 8, 12], max: [0, 10, 13] },
          { min: [3, 0, 12], max: [12, 10, 13] }, { min: [0, 8, 12], max: [3, 10, 13] },
        ];
        const entries = volumes.map((bounds, index) => ({ moduleId: 'wall-' + index, bounds, dependsOn: [] }));
        const result = await compiler.compile({ planId: 'native-wall', bounds: { min: [-12, 0, 12], max: [12, 10, 13] },
          modules: entries }, entries.map(({moduleId}, index) => ({moduleId, revision: 1,
            description: { kind: 'grid-box-v1', materialId: colors[Math.floor(index / 2)] }})), { worldRevision: base, allowedMaterials });
        check(result.ok, 'Could not compile the actual D1 fixture');
        return plans.planAdd(storage.state, result.patch);
      }
      function snapshot(state) {
        const base = state.revision - 1;
        const projection = plans.projectPatch(state, base);
        check(projection.ok, 'Could not project a durable structure');
        if (!projection.patch) return patches.create({ worldRevision: state.revision, allowedMaterials });
        const publisher = patches.create({ worldRevision: base, allowedMaterials });
        const prepared = publisher.prepare(projection.patch);
        check(prepared.ok, 'Could not prepare an authoritative C chunk snapshot');
        const inspected = publisher.inspectPrepared(prepared.prepared);
        check(inspected.ok, 'Could not inspect prepared authoritative C chunk snapshot');
        return { snapshot: () => inspected.snapshot };
      }
      const observations = [];
      async function admit(revision, colors) {
        phase('chunk-surface-service', revision);
        const planned = await draft(colors);
        check(planned?.ok && planned.nextState.revision === revision, 'Could not plan durable structure version ' + revision);
        const artifacts = await surfaces.prepare(snapshot(planned.nextState).snapshot(), keys);
        phase('stage-start', revision);
        const start = performance.now();
        const handle = await layer.stage(artifacts);
        const stageMs = performance.now() - start;
        phase('prepared', revision);
        staged = handle;
        app.stepTo(app.simTick + 1);
        staged = undefined;
        check(handle.inspect().status === 'queued', 'Queue falsely reported a native commit');
        phase('queued', revision);
        check(storage.state.revision === revision - 1, 'World published before the SDK confirmed native readiness');
        world.update(dt).unwrap();
        phase('after-native-step', revision);
        const status = handle.inspect();
        check(status.status === 'native-ready', 'Native commit failed: ' + status.error?.message);
        check(status.chunks.length === keys.length, 'Native batch lost a chunk');
        const beforeFinalization = status.chunks.map(row => ({ ...row, count: physics.getDerivedShapes(row.entity).length }));
        const committed = await storage.commit({ requestId: 'native-pair-' + revision, fingerprint: 'native-pair-' + revision,
          expectedRevision: revision - 1, nextState: planned.nextState, receipt: planned.receipt, admittedTick: app.simTick });
        check(committed.ok && committed.state.revision === revision, 'Durable structure commit failed');
        await storage.close();
        storage = await stores.openWorld(options);
        const persisted = storage.state;
        check(persisted.revision === revision && JSON.stringify(persisted.structureState) === JSON.stringify(planned.nextState.structureState),
          'Reopened durable state disagreed with the admitted revision');
        handle.finalize();
        phase('finalized', revision);
        const draw = await scene.renderCommitted();
        phase('accepted-frame', draw.frameId);
        const renderReceipts = accepted.filter(value => value.revision === revision).map(value => ({
          entity: value.entity, frame: renderer.dynamicGeometryReceipt(value)?.frameId,
        }));
        observations.push({ revision, stageMs, beforeFinalization, draw, renderReceipts, durableRevision: persisted.revision, structures: persisted.structureState?.structures.map(entry => entry.id) ?? [] });
        return status.chunks;
      }
      const installed = await admit(1, ['clay', 'clay']);
      const edited = await admit(2, ['clay', 'stone']);
      check(installed[0].entity === edited[0].entity && installed[1].entity === edited[1].entity,
        'Native body identity was not reused');
      check(installed[0].visualEntity === edited[0].visualEntity && installed[1].visualEntity !== edited[1].visualEntity,
        'Visual identity did not follow material change');
      check(!world.hasComponent(installed[1].visualEntity, Visibility), 'Superseded visual was still bound');
      check(world.get(edited[1].visualEntity, Visibility).unwrap().state === VisibilityStateValue.visible,
        'Replaced visual did not publish');
      const cleared = await admit(3, []);
      world.update(dt).unwrap();
      check(cleared.every(row => row.visualEntity === undefined && !world.hasComponent(row.entity, RigidBody) && !physics.hasBody(row.entity)),
        'Native clear left a visual or body');
      check(observations.slice(0, 2).every(test => test.renderReceipts.length === 2 &&
        test.renderReceipts.every(row => row.frame === test.draw.frameId)), 'Visible geometry receipts did not match the actual ready draw');
      check(observations[2].beforeFinalization.every(row => row.count === 0), 'Clearing recorded stale native shapes');
      return { firstDraw, observations, scene: scene.observe() };
    } finally {
      try { layer?.dispose(); }
      finally { await storage.close(); app.dispose(); scene.close(); }
    }
  });
  assert.deepEqual(errors, []);
} catch (error) {
  report.failure = error instanceof Error ? error.message : String(error);
  process.exitCode = 1;
} finally {
  clearTimeout(stop);
  await browser?.close();
  lines.close();
  server.kill('SIGTERM');
  await writeFile(destination, JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report));
}
