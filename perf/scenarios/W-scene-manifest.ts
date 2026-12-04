import type { ModuleDef } from '../../src/contracts/kernel.ts';
import type { LevelDef } from '../../src/contracts/services/levels.ts';
import type { PerfSamples, PerfScenario } from '../runner/scenario.ts';

export async function measureSceneManifest(paths = {
  catalog: '../../src/levels/web/internal/scene-catalog.ts',
  web: '../../src/levels/web/index.ts',
  kernel: '../../src/kernel/index.ts',
  contracts: '../../src/contracts/services/levels.ts',
}): Promise<PerfSamples> {
  const { loadSceneCatalog, prepareScenePatch } = await import(paths.catalog) as typeof import('../../src/levels/web/internal/scene-catalog.ts');
  const { module } = await import(paths.web) as typeof import('../../src/levels/web/index.ts');
  const { bootstrap } = await import(paths.kernel) as typeof import('../../src/kernel/index.ts');
  const { Levels, LevelService } = await import(paths.contracts) as typeof import('../../src/contracts/services/levels.ts');
  const boxCount = 256;
  const chunkCount = 256;
  const cellWrites = 1_048_576;
  const warmup = 40;
  const sampleCount = 160;
  const source = JSON.stringify({
    schemaVersion: 1, id: 'prepared-scene-fixture', revision: 1, title: 'Performance fixture',
    requires: ['chunk-patch@1'], rules: [], panels: [], spawn: { origin: [0, 0, 0], yawQuarter: 0 },
    setup: Array.from({ length: boxCount }, (_, index) => {
      const x = index < boxCount / 2 ? -4_096 : 0;
      const y = (index >>> 5) & 3;
      const z = index & 31;
      return { type: 'fillBox', materialId: 'stone', aabb: { min: [x, y, z], max: [x + 4_096, y + 1, z + 1] } };
    }),
  });
  const context = {
    worldRevision: 0, services: new Set(['chunk-patch@1']), materials: new Set(['stone']),
    rules: new Set<string>(), panels: new Set<string>(),
  };
  const registered = JSON.parse(source) as LevelDef;
  const registrar: ModuleDef = {
    id: 'w-perf-fixture',
    install(ctx) { ctx.extend(Levels, 'prepared-scene-fixture@1', registered); },
  };
  const loadMs: number[] = [];
  const registryLoadMs: number[] = [];
  for (let sample = 0; sample < warmup + sampleCount; sample++) {
    const start = performance.now();
    const scene = loadSceneCatalog([source]).get('prepared-scene-fixture', 1);
    const patch = prepareScenePatch(scene, context);
    const elapsed = performance.now() - start;
    if (patch?.ops.length !== boxCount || patch.touchedChunks.length !== chunkCount || scene.cellWrites !== cellWrites) {
      throw new Error('The scene manifest benchmark requires a complete bounded terrain patch');
    }
    if (sample >= warmup) loadMs.push(elapsed);

    const registryStart = performance.now();
    const kernel = await bootstrap([module, registrar]);
    try {
      const service = kernel.read(LevelService);
      const levels = service.list();
      const prepared = service.prepare(registered.id, registered.revision, context);
      const registryElapsed = performance.now() - registryStart;
      const catalogIds = levels.map((level) => level.id).join(',');
      if (catalogIds !== 'flood-lab,flood-town,gravel-court,prepared-scene-fixture,red-cliff' || !prepared.ok ||
          prepared.level !== levels.find((level) => level.id === registered.id && level.revision === registered.revision) ||
          prepared.worldRevision !== context.worldRevision ||
          prepared.patch?.ops.length !== boxCount || prepared.patch.touchedChunks.length !== chunkCount || kernel.simTick !== 0) {
        throw new Error('The registry benchmark requires the maximal terrain patch and built-in scene from the public service');
      }
      if (sample >= warmup) registryLoadMs.push(registryElapsed);
    } finally {
      kernel.dispose();
    }
  }
  return { samples: { loadMs, registryLoadMs }, details: { boxCount, chunkCount, cellWrites, jsonBytes: source.length, warmup, sampleCount } };
}

export const scenario: PerfScenario = {
  id: 'W-scene-manifest',
  async run({ page, origin }) {
    await page.goto(origin + '/perf/runner/browser.html');
    return page.evaluate(measureSceneManifest, {
      catalog: '/src/levels/web/internal/scene-catalog.js',
      web: '/src/levels/web/index.js',
      kernel: '/src/kernel/index.js',
      contracts: '/src/contracts/services/levels.js',
    });
  },
};
