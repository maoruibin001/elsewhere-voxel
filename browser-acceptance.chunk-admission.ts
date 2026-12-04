import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import type { AssetRegistry } from '@forgeax/engine/assets-runtime';
import type { World } from '@forgeax/engine/ecs';
import type { createRenderer } from '@forgeax/engine/runtime';
import { chromium, type Browser } from 'playwright';
import type { ModuleDef } from './src/contracts/kernel.ts';
import type { LggPlan, LggModule } from './src/contracts/command.ts';
import type { Vec3 } from './src/contracts/world.ts';

type Renderer = ReturnType<Awaited<ReturnType<typeof createRenderer>>['unwrap']>;

const [stageArg, outputArg] = process.argv.slice(2);
assert.ok(stageArg && outputArg, 'Use: node browser-acceptance.chunk-admission.ts STAGE OUTPUT');
const stage = resolve(stageArg);
const output = resolve(outputArg);
const candidate = JSON.parse(await readFile(join(stage, 'candidate-manifest.json'), 'utf8'));
assert.equal(candidate.trackedClean, true);
await mkdir(output, { recursive: true });

const server = spawn(process.execPath, ['serve.mjs'], {
  cwd: stage, env: { ...process.env, EW_PROBE_PORT: '0' }, stdio: ['ignore', 'pipe', 'inherit'],
});
const lines = createInterface({ input: server.stdout! });
let browser: Browser | undefined;
try {
  const [port] = await once(lines, 'line', { signal: AbortSignal.timeout(10_000) });
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const pageErrors: string[] = [];
  page.on('pageerror', error => pageErrors.push(error.message));
  await page.goto('http://127.0.0.1:' + Number(port) + '/perf/runner/browser.html', { waitUntil: 'domcontentloaded' });
  const result = await page.evaluate(async () => {
    const prairie = '/scene.mjs';
    const kernel = '/src/kernel/index.js';
    const content = '/src/content/index.js';
    const voxel = '/src/world/index.js';
    const worldTokens = '/src/contracts/services/chunk-patch.js';
    const contentTokens = '/src/contracts/services/content.js';
    const d3 = '/src/render/chunk-surface.js';
    const assetBridge = '/src/render/forgeax-chunk-mesh.js';
    const [{ createPrairieScene }, { bootstrap }, { module: contentModule }, { module: worldModule },
      { ChunkPatchService }, { LggCompiler }, surfaces, { toForgeaxChunkMesh }] = await Promise.all([
      import(prairie), import(kernel) as Promise<typeof import('./src/kernel/index.ts')>,
      import(content), import(voxel), import(worldTokens) as Promise<typeof import('./src/contracts/services/chunk-patch.ts')>,
      import(contentTokens) as Promise<typeof import('./src/contracts/services/content.ts')>,
      import(d3) as Promise<typeof import('./src/render/chunk-surface.ts')>,
      import(assetBridge) as Promise<typeof import('./src/render/forgeax-chunk-mesh.ts')>,
    ]);
    const ecsId = '@forgeax/engine/ecs';
    const physicsId = '@forgeax/engine/physics';
    const renderId = '@forgeax/engine/render';
    const geometryId = '@forgeax/engine/geometry';
    const sceneId = '@forgeax/engine/scene';
    const typesId = '@forgeax/engine/types';
    const [{ FixedTime }, { PhysicsWorldResource, RigidBody, RigidBodyTypeValue }, { Materials, MeshFilter, MeshRenderer },
      { createBoxGeometry }, { Transform }, { ok, err }] = await Promise.all([
      import(ecsId) as Promise<typeof import('@forgeax/engine/ecs')>,
      import(physicsId) as Promise<typeof import('@forgeax/engine/physics')>,
      import(renderId) as Promise<typeof import('@forgeax/engine/render')>,
      import(geometryId) as Promise<typeof import('@forgeax/engine/geometry')>,
      import(sceneId) as Promise<typeof import('@forgeax/engine/scene')>,
      import(typesId) as Promise<typeof import('@forgeax/engine/types')>,
    ]);
    const canvas = document.createElement('canvas');
    canvas.width = 1280;
    canvas.height = 720;
    document.body.style.margin = '0';
    document.body.append(canvas);
    let host: { readonly world: World; readonly renderer: Renderer } | undefined;
    const scene = await createPrairieScene(canvas, (input: NonNullable<typeof host>) => { host = input; });
    if (!host) throw new Error('No fixed SDK scene host');
    const { world, renderer } = host;
    const assets = world.assets as AssetRegistry;
    const physics = world.getResource(PhysicsWorldResource);
    if (!physics?.prepareDerivedShapeCandidates || !physics.admitDerivedShapeCandidates) throw new Error('No fixed SDK physics admission');
    const preparePhysics = physics.prepareDerivedShapeCandidates.bind(physics);
    const admitPhysics = physics.admitDerivedShapeCandidates.bind(physics);
    const stageAdmit: { run?: (tick: number) => void } = {};
    let pool: Parameters<typeof surfaces.prepareChunkSurfaceInWorker>[0] | undefined;
    const diagnostic: ModuleDef = {
      id: 'native-chunk-admission-probe',
      requires: [ChunkPatchService, LggCompiler],
      install(ctx) {
        pool = ctx.workers;
        ctx.schedule({ id: 'native-chunk-admission-probe.admit', phase: 'admit', run(step) { stageAdmit.run?.(step.simTick); } });
      },
    };
    const runtime = await bootstrap([worldModule, contentModule, diagnostic], { seed: 0 });
    try {
      if (!pool) throw new Error('No real Worker pool');
      const workerPool = pool;
      const allowedMaterials = new Set(['stone']);
      const publisher = runtime.read(ChunkPatchService).create({ worldRevision: 0, allowedMaterials });
      const bounds = { min: [-12, 0, 12] as Vec3, max: [12, 10, 13] as Vec3 };
      const plan: LggPlan = { planId: 'admission-fixture', bounds, modules: [{ moduleId: 'wall', bounds, dependsOn: [] }] };
      const modules: LggModule[] = [{ moduleId: 'wall', revision: 1, description: {
        kind: 'grid-box-v1', materialId: 'stone', cutout: { min: [-3, 0, 12], max: [3, 8, 13] },
      } }];
      const compiled = await runtime.read(LggCompiler).compile(plan, modules, { worldRevision: 0, allowedMaterials });
      if (!compiled.ok) throw new Error(compiled.message);
      const initial = publisher.snapshot();
      const cancelled = publisher.prepare(compiled.patch);
      if (!cancelled.ok || !publisher.cancel(cancelled.prepared).ok) throw new Error('Cancellation failed');
      const cancelledReceipt = publisher.inspectPrepared(cancelled.prepared);
      const rejected = publisher.publish(cancelled.prepared);
      if (rejected.ok || cancelledReceipt.ok) throw new Error('A cancelled handle was still usable');
      const prepared = publisher.prepare(compiled.patch);
      if (!prepared.ok) throw new Error(prepared.message);
      const next = publisher.inspectPrepared(prepared.prepared);
      if (!next.ok) throw new Error(next.message);
      if (publisher.snapshot().worldRevision !== 0) throw new Error('Inspect changed the live world');
      const dirty = surfaces.dirtyChunkSurfaceKeys(next.changedChunkKeys);
      const occupied = new Set([...initial.chunkKeys(), ...next.snapshot.chunkKeys()]);
      const rebuild = dirty.filter(key => occupied.has(key));
      const surfacesStarted = performance.now();
      const chunks = await Promise.all(rebuild.map(key => surfaces.prepareChunkSurfaceInWorker(workerPool, next.snapshot, key)));
      const surfaceMs = performance.now() - surfacesStarted;
      const placeholder = assets.create(createBoxGeometry(0.002, 0.002, 0.002).unwrap()).unwrap();
      const stone = assets.create(Materials.standard({ baseColor: [0.64, 0.55, 0.45, 1], roughness: 0.85 })).unwrap();
      const geometry = chunks.flatMap(chunk => {
        const mesh = toForgeaxChunkMesh(chunk);
        if (!mesh) return [];
        const body = world.spawn({ component: Transform, data: { pos: chunk.originMeters } },
          { component: RigidBody, data: { type: RigidBodyTypeValue.static } }).unwrap();
        const visual = world.spawn({ component: Transform, data: { pos: chunk.originMeters } },
          { component: MeshFilter, data: { assetHandle: placeholder } },
          { component: MeshRenderer, data: { materials: [stone] } }).unwrap();
        const meshHandle = assets.create(mesh).unwrap();
        return [{ chunk, body, visual, meshHandle }];
      });
      world.update(1 / 60).unwrap();
      const physicsCandidates = preparePhysics(geometry.map(({ chunk, body }) => ({
        entity: body, revision: chunk.worldRevision, sourceKey: 'chunk:' + chunk.key, worldIdentity: world, bodyType: 'static',
        shapes: [{ id: 'solid', revision: chunk.worldRevision, kind: 'voxels', voxelSize: chunk.voxelSize, regions: chunk.collisionRegions }],
      }))).unwrap();
      const visualCandidates = renderer.prepareDynamicGeometryCandidates(geometry.map(({ chunk, body, visual, meshHandle }) => ({
        world, entity: visual, physicsEntity: body, meshHandle, revision: chunk.worldRevision,
      }))).unwrap();
      let acceptedAt: number | undefined;
      let applied: ReturnType<typeof publisher.publish> | undefined;
      type RenderReceipts = ReturnType<ReturnType<typeof renderer.acceptDynamicGeometryCandidates>['unwrap']>;
      let rendered: RenderReceipts = [];
      let admitMs = 0;
      stageAdmit.run = tick => {
        const started = performance.now();
        admitPhysics(physicsCandidates, () => {
          const result = renderer.acceptDynamicGeometryCandidates(visualCandidates, { world, fixedStep: world.getResource(FixedTime).tick });
          if (!result.ok) return err(result.error);
          rendered = result.value;
          return ok(undefined);
        }).unwrap();
        applied = publisher.publish(prepared.prepared);
        acceptedAt = tick;
        admitMs = performance.now() - started;
      };
      runtime.stepTo(1);
      stageAdmit.run = undefined;
      const publication = applied as ReturnType<typeof publisher.publish> | undefined;
      if (!publication?.ok || acceptedAt !== 1) throw new Error('No chunk publication during fixed admission');
      world.update(1 / 60).unwrap();
      const firstFrame = await scene.renderCommitted();
      const renderReceipts = rendered.map(receipt => renderer.dynamicGeometryReceipt(receipt)?.frameId ?? null);
      const run = (button: string, frames: number) => {
        const held = new Set([button]);
        for (let step = 0; step < frames; step++) scene.move(held);
        return scene.position() as { x: number; y: number; z: number };
      };
      const from = scene.position();
      const throughOpening = run('KeyW', 96);
      const parallelToWall = run('KeyD', 36);
      const blockedBySolid = run('KeyS', 78);
      await scene.renderCommitted();
      return {
        cancelled: rejected.code, initialRevision: initial.worldRevision, initialChunks: initial.chunkKeys().length,
        nextRevision: publication.snapshot.worldRevision, tick: acceptedAt, changedKeys: next.changedChunkKeys,
        dirtyCount: dirty.length, rebuiltCount: rebuild.length,
        sectionSummary: geometry.map(({ chunk }) => ({ key: chunk.key, originMeters: chunk.originMeters, revision: chunk.worldRevision,
          indexCount: chunk.geometry?.indices.length, boxes: chunk.collisionRegions.length / 6 })),
        firstFrame, renderReceipts, from, throughOpening, parallelToWall, blockedBySolid, surfaceMs, admitMs,
      };
    } finally {
      runtime.dispose();
      scene.close();
    }
  });
  const evidence = { scope: 'isolated original two-chunk fixture, real Chrome WebGPU, Worker, and native Rapier KCC',
    candidate: candidate.gameSha, sdkSha256: candidate.sdkDigest, chrome: browser.version(), pageErrors, result };
  await writeFile(join(output, 'readback.json'), JSON.stringify(evidence, null, 2) + '\n');
  assert.deepEqual(pageErrors, []);
  assert.equal(result.initialChunks, 0);
  assert.deepEqual([...result.changedKeys].sort(), ['-1,0,0', '0,0,0']);
  assert.equal(result.sectionSummary.length, 2);
  assert.equal(result.renderReceipts.length, 2);
  assert.ok(result.renderReceipts.every(value => value === result.firstFrame.frameId));
  assert.ok(result.throughOpening.z < 2);
  assert.ok(result.parallelToWall.x > 1.7);
  assert.ok(result.blockedBySolid.z > 2.5 && result.blockedBySolid.z < 2.85);
  console.log(JSON.stringify(evidence));
} finally {
  await browser?.close();
  lines.close();
  server.kill('SIGTERM');
}
