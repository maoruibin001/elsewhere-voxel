import assert from 'node:assert/strict';
import type { PerfScenario } from '../runner/scenario.ts';

export const scenario: PerfScenario = {
  id: 'D1-recipe-storage',
  async run({ page, origin }) {
    await page.goto(origin + '/perf/runner/browser.html');

    const measurement = await page.evaluate(async () => {
      const path = '/src/content/internal/recipe-library.js';
      const { createRecipeLibrary } = await import(path) as typeof import('../../src/content/internal/recipe-library.ts');
      const library = createRecipeLibrary();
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
      const invalid = await library.save('非法配方', { floors: 3, doorColor: '#315ebf' }, 0);
      const missing = await library.copy({ name: first.name, revision: 99 }, '未找到');
      const concurrentWrites = await Promise.all([
        library.copy(first, '并发副本'),
        createRecipeLibrary().copy(first, '并发副本'),
      ]);
      return { first, copyMs, newer, stale, duplicate, invalid, missing, concurrentWrites };
    });

    assert.equal(measurement.newer.ok && measurement.newer.recipe.revision, 2);
    assert.equal(measurement.stale.ok ? '' : measurement.stale.reason, 'CONFLICT');
    assert.equal(measurement.duplicate.ok ? '' : measurement.duplicate.reason, 'CONFLICT');
    assert.equal(measurement.invalid.ok ? '' : measurement.invalid.reason, 'INVALID_APPEARANCE');
    assert.equal(measurement.missing.ok ? '' : measurement.missing.reason, 'NOT_FOUND');
    assert.deepEqual(measurement.concurrentWrites.map(write => write.ok ? 'CREATED' : write.reason).sort(), ['CONFLICT', 'CREATED']);

    await page.reload();
    const reopened = await page.evaluate(async (first) => {
      const path = '/src/content/internal/recipe-library.js';
      const { createRecipeLibrary } = await import(path) as typeof import('../../src/content/internal/recipe-library.ts');
      const library = createRecipeLibrary();
      return {
        count: (await library.list()).length,
        old: await library.read(first),
        current: await library.read({ name: first.name, revision: 2 }),
        instanceRecipe: await library.read({ name: '预存-00', revision: 1 }),
        forbiddenRevision: await library.read({ name: first.name, revision: 3 }),
        invalid: await library.read({ name: '非法配方', revision: 1 }),
      };
    }, measurement.first);

    assert.equal(reopened.count, 96);
    assert.deepEqual(reopened.old?.appearance, { floors: 2, doorColor: '#315ebf' });
    assert.deepEqual(reopened.current?.appearance, { floors: 1, doorColor: '#aa3a2b' });
    assert.deepEqual(reopened.instanceRecipe?.appearance, reopened.old?.appearance);
    assert.deepEqual(reopened.instanceRecipe?.parent, measurement.first);
    assert.equal(reopened.forbiddenRevision, null);
    assert.equal(reopened.invalid, null);

    return {
      samples: { copyMs: measurement.copyMs },
      details: {
        scope: 'Chrome IndexedDB service diagnostic, no rendered building or ordinary-player UI',
        preexistingCopies: 64, reopened, stale: measurement.stale, duplicate: measurement.duplicate,
        invalid: measurement.invalid, missing: measurement.missing, concurrentWrites: measurement.concurrentWrites,
      },
    };
  },
};
