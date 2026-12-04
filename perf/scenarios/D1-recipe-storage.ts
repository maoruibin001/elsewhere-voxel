import assert from 'node:assert/strict';
import type { LggModule, LggPlan } from '../../src/contracts/command.ts';
import type { HouseAppearance } from '../../src/contracts/services/content.ts';
import type { Aabb } from '../../src/contracts/world.ts';
import type { PerfScenario } from '../runner/scenario.ts';

export function gridLggBenchmark() {
  const plan: LggPlan = {
    planId: 'stacked-frames', bounds: { min: [-48, 0, -24], max: [48, 236, 24] },
    modules: Array.from({ length: 30 }, (_, level) => ({
      moduleId: `layer-${String(level).padStart(2, '0')}`,
      bounds: { min: [-48, level * 8, -24], max: [48, level * 8 + 4, 24] } satisfies Aabb,
      dependsOn: level > 0 ? [`layer-${String(level - 1).padStart(2, '0')}`] : [],
    })),
  };
  const modules: LggModule[] = plan.modules.map(({ moduleId, bounds }, index) => ({
    moduleId, revision: 1,
    description: { kind: 'grid-box-v1', materialId: index % 2 ? 'copper' : 'sandstone',
      cutout: { min: [-32, bounds.min[1], -8], max: [32, bounds.max[1], 8] } },
  }));
  return { plan, modules, worldRevision: 27, materials: ['sandstone', 'copper'] };
}

export const scenario: PerfScenario = {
  id: 'D1-recipe-storage',
  async run({ page, origin }) {
    await page.goto(origin + '/perf/runner/browser.html');

    const measurement = await page.evaluate(async () => {
      const kernelPath = '/src/kernel/index.js';
      const modulePath = '/src/content/index.js';
      const contractPath = '/src/contracts/services/content.js';
      const { bootstrap } = await import(kernelPath) as typeof import('../../src/kernel/index.ts');
      const { module } = await import(modulePath) as typeof import('../../src/content/index.ts');
      const { RecipeRegistry } = await import(contractPath) as typeof import('../../src/contracts/services/content.ts');
      const host = await bootstrap([module]);
      const library = host.read(RecipeRegistry);
      const source = await library.save('坡上木屋', { floors: 2, doorColor: '#315EBF' }, 0);
      if (!source.ok || source.recipe.revision !== 1) throw new Error('Original recipe unavailable');
      const first = { name: source.recipe.name, revision: source.recipe.revision };

      for (let index = 0; index < 64; index += 1) {
        const created = await library.copy(first, '预存-' + String(index).padStart(2, '0'));
        if (!created.ok) throw new Error(created.message);
      }

      const copyMs: number[] = [];
      for (let index = 0; index < 30; index += 1) {
        const name = '预热库复制-' + String(index).padStart(2, '0');
        const start = performance.now();
        const copied = await library.copy(first, name);
        copyMs.push(performance.now() - start);
        if (!copied.ok || copied.recipe.revision !== 1 || copied.recipe.appearance.doorColor !== '#315ebf' ||
            copied.recipe.parent?.name !== first.name || copied.recipe.parent?.revision !== first.revision) {
          throw new Error('Recipe copy does not preserve the chosen version');
        }
      }

      const newer = await library.save(first.name, { floors: 1, doorColor: '#aa3a2b' }, 1);
      const stale = await library.save(first.name, { floors: 1, doorColor: '#111111' }, 1);
      const duplicate = await library.copy(first, ' 预存-00 ');
      const invalid = await library.save('非法配方', { floors: 3 as HouseAppearance['floors'], doorColor: '#315ebf' }, 0);
      const missing = await library.copy({ name: first.name, revision: 99 }, '未找到');
      const concurrentHost = await bootstrap([module]);
      const concurrentLibrary = concurrentHost.read(RecipeRegistry);
      const concurrentWrites = await Promise.all([
        library.copy(first, '并发副本'),
        concurrentLibrary.copy(first, '并发副本'),
      ]);
      const moduleIds = host.moduleIds;
      host.dispose();
      concurrentHost.dispose();
      return { first, copyMs, newer, stale, duplicate, invalid, missing, concurrentWrites, moduleIds };
    });

    assert.deepEqual(measurement.moduleIds, ['content']);
    assert.equal(measurement.newer.ok && measurement.newer.recipe.revision, 2);
    assert.equal(measurement.stale.ok ? '' : measurement.stale.reason, 'CONFLICT');
    assert.equal(measurement.duplicate.ok ? '' : measurement.duplicate.reason, 'CONFLICT');
    assert.equal(measurement.invalid.ok ? '' : measurement.invalid.reason, 'INVALID_APPEARANCE');
    assert.equal(measurement.missing.ok ? '' : measurement.missing.reason, 'NOT_FOUND');
    assert.deepEqual(measurement.concurrentWrites.map(write => write.ok ? 'CREATED' : write.reason).sort(), ['CONFLICT', 'CREATED']);

    await page.reload();
    const reopened = await page.evaluate(async (first) => {
      const kernelPath = '/src/kernel/index.js';
      const modulePath = '/src/content/index.js';
      const contractPath = '/src/contracts/services/content.js';
      const { bootstrap } = await import(kernelPath) as typeof import('../../src/kernel/index.ts');
      const { module } = await import(modulePath) as typeof import('../../src/content/index.ts');
      const { RecipeRegistry } = await import(contractPath) as typeof import('../../src/contracts/services/content.ts');
      const host = await bootstrap([module]);
      const library = host.read(RecipeRegistry);
      const recipes = await library.list();
      const reading = {
        names: recipes.map(({ name }) => name),
        old: await library.read(first),
        current: await library.read({ name: first.name, revision: 2 }),
        instanceRecipe: await library.read({ name: '预存-00', revision: 1 }),
        forbiddenRevision: await library.read({ name: first.name, revision: 3 }),
        invalid: await library.read({ name: '非法配方', revision: 1 }),
      };
      host.dispose();
      return reading;
    }, measurement.first);

    assert.equal(reopened.names.length, 96);
    assert.deepEqual(reopened.names, [...reopened.names].sort());
    assert.deepEqual(reopened.old?.appearance, { floors: 2, doorColor: '#315ebf' });
    assert.deepEqual(reopened.current?.appearance, { floors: 1, doorColor: '#aa3a2b' });
    assert.deepEqual(reopened.instanceRecipe?.appearance, reopened.old?.appearance);
    assert.deepEqual(reopened.instanceRecipe?.parent, measurement.first);
    assert.equal(reopened.forbiddenRevision, null);
    assert.equal(reopened.invalid, null);

    const geometryCompile = await page.evaluate(async (fixtureJson) => {
      const { plan, modules, worldRevision, materials } = JSON.parse(fixtureJson) as ReturnType<typeof gridLggBenchmark>;
      const path = '/src/content/internal/grid-lgg.js';
      const { compileGridLgg } = await import(path) as typeof import('../../src/content/internal/grid-lgg.ts');
      const context = { worldRevision, allowedMaterials: new Set(materials) };
      for (let index = 0; index < 10; index += 1) compileGridLgg(plan, modules, context);
      const compileMs: number[] = [];
      for (let index = 0; index < 40; index += 1) {
        const start = performance.now();
        const result = compileGridLgg(plan, modules, context);
        compileMs.push(performance.now() - start);
        if (!result.ok || result.patch.ops.length !== 120 || result.patch.touchedChunks.length !== 64 ||
            result.patch.dependencies.worldRevision !== worldRevision) {
          throw new Error('Grid structure must produce 120 compressed fills across 64 chunks');
        }
      }
      return { compileMs, modules: modules.length, operations: 120, touchedChunks: 64, occupiedCells: 430_080 };
    }, JSON.stringify(gridLggBenchmark()));

    return {
      samples: { copyMs: measurement.copyMs },
      details: {
        scope: 'Chrome IndexedDB diagnostic through the content ModuleDef service on an isolated page',
        moduleIds: measurement.moduleIds, preexistingCopies: 64, reopened, stale: measurement.stale, duplicate: measurement.duplicate,
        invalid: measurement.invalid, missing: measurement.missing, concurrentWrites: measurement.concurrentWrites, geometryCompile,
      },
    };
  },
};
