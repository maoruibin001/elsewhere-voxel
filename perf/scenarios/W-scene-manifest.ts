import type { PerfSamples, PerfScenario } from '../runner/scenario.ts';

export async function measureSceneManifest(modulePath = '../../src/levels/web/internal/scene-catalog.ts'): Promise<PerfSamples> {
  const { loadSceneCatalog, prepareScenePatch } = await import(modulePath) as typeof import('../../src/levels/web/internal/scene-catalog.ts');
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
  const loadMs: number[] = [];
  for (let sample = 0; sample < warmup + sampleCount; sample++) {
    const start = performance.now();
    const scene = loadSceneCatalog([source]).get('prepared-scene-fixture', 1);
    const patch = prepareScenePatch(scene, context);
    const elapsed = performance.now() - start;
    if (patch?.ops.length !== boxCount || patch.touchedChunks.length !== chunkCount || scene.cellWrites !== cellWrites) {
      throw new Error('The scene manifest benchmark requires a complete bounded terrain patch');
    }
    if (sample >= warmup) loadMs.push(elapsed);
  }
  return { samples: { loadMs }, details: { boxCount, chunkCount, cellWrites, jsonBytes: source.length, warmup, sampleCount } };
}

export const scenario: PerfScenario = {
  id: 'W-scene-manifest',
  async run({ page, origin }) {
    await page.goto(origin + '/perf/runner/browser.html');
    return page.evaluate(measureSceneManifest, '/src/levels/web/internal/scene-catalog.js');
  },
};
