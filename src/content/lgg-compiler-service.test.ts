import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Worker as NodeWorker } from 'node:worker_threads';
import type { LggModule, LggPlan } from '../contracts/command.ts';
import type { ModuleDef } from '../contracts/kernel.ts';
import { LggCompiler, RecipeRegistry } from '../contracts/services/content.ts';
import { CommandBus } from '../contracts/services/world.ts';
import { bootstrap } from '../kernel/index.ts';
import { module } from './index.ts';

/** Browser Worker API shim for running the real worker entry in a Node CPU thread. */
class ThreadWorker {
  readonly thread: NodeWorker;

  constructor(script: string, options: WorkerOptions) {
    assert.equal(new URL(script).pathname, '/src/content/internal/grid-lgg-worker.js');
    assert.equal(options.type, 'module');
    this.thread = new NodeWorker(`
      const { parentPort, workerData } = require('node:worker_threads');
      globalThis.addEventListener = (type, receive) => parentPort.on(type, data => receive({ data }));
      globalThis.postMessage = reply => parentPort.postMessage(reply);
      void import(workerData);
    `, { eval: true, workerData: new URL('./internal/grid-lgg-worker.ts', import.meta.url).href });
  }

  addEventListener(type: string, receive: (event: unknown) => void) {
    this.thread.on(type, value => receive(type === 'message' ? { data: value } : value));
  }

  postMessage(message: unknown) { this.thread.postMessage(message); }
  terminate() { void this.thread.terminate(); }
}

test('content exposes both services, snapshots queued plans and publishes no world edits', async (t) => {
  Object.defineProperty(globalThis, 'Worker', { configurable: true, writable: true, value: ThreadWorker });
  t.after(() => Reflect.deleteProperty(globalThis, 'Worker'));

  const bounds = { min: [0, 0, 0], max: [4, 3, 2] } as const;
  const insertBounds = { min: [1, 0, 0], max: [2, 1, 2] } as const;
  const plan = { planId: 'frame', bounds, modules: [
    { moduleId: 'a-insert', bounds: insertBounds, dependsOn: ['z-frame'] },
    { moduleId: 'z-frame', bounds, dependsOn: [] },
  ] } satisfies LggPlan;
  const description = { kind: 'grid-box-v1', materialId: 'copper',
    cutout: { min: [1, 0, 0], max: [3, 2, 2] } };
  const modules = [
    { moduleId: 'z-frame', revision: 1, description },
    { moduleId: 'a-insert', revision: 1, description: { kind: 'grid-box-v1', materialId: 'copper' } },
  ] satisfies LggModule[];
  const materials = new Set(['copper']);
  let publishCount = 0;
  const world: ModuleDef = { id: 'fixture-world', provides: [CommandBus], install(ctx) {
    ctx.provide(CommandBus, { async submit() { publishCount += 1; throw new Error('Unexpected publication'); } });
  } };
  const consumer: ModuleDef = { id: 'fixture-consumer', requires: [LggCompiler, RecipeRegistry, CommandBus], async install(ctx) {
    const compiler = ctx.use(LggCompiler);
    const recipes = ctx.use(RecipeRegistry);
    const first = compiler.compile(plan, modules, { worldRevision: 21, allowedMaterials: materials });
    const queued = compiler.compile(plan, modules, { worldRevision: 21, allowedMaterials: materials });
    description.materialId = 'mutated-after-submit';
    materials.clear();
    const result = await first;
    assert.ok(result.ok);
    assert.deepEqual(await queued, result);
    assert.equal(result.patch.ops.length, 4);
    assert.deepEqual(result.moduleRanges, [
      { moduleId: 'z-frame', firstOp: 0, opCount: 3 },
      { moduleId: 'a-insert', firstOp: 3, opCount: 1 },
    ]);
    assert.deepEqual(result.patch.ops[3], { type: 'fillBox', materialId: 'copper', aabb: insertBounds });
    assert.deepEqual(result.patch.touchedChunks, ['0,0,0']);
    assert.deepEqual(result.patch.dependencies, { worldRevision: 21 });
    const rejected = await compiler.compile(plan, modules, { worldRevision: 21, allowedMaterials: materials });
    assert.ok(!rejected.ok);
    assert.equal(rejected.code, 'INVALID_INPUT');
    assert.equal(rejected.path, 'modules[0].description.materialId');
    assert.equal(await recipes.read({ name: '', revision: 1 }), null);
    const invalidRecipe = await recipes.save(' ', { floors: 1, doorColor: '#aa3a2b' }, 0);
    assert.ok(!invalidRecipe.ok);
    assert.equal(invalidRecipe.reason, 'INVALID_NAME');
  } };

  const host = await bootstrap([consumer, world, module], { workerConcurrency: 1 });
  t.after(() => host.dispose());
  assert.equal(publishCount, 0);
  assert.equal(host.simTick, 0);
});
