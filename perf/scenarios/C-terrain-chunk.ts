import type { PerfScenario } from '../runner/scenario.ts';

export async function measureTerrainChunk(paths: { kernel: string; terrain: string; contract: string }) {
  const { bootstrap } = await import(paths.kernel) as typeof import('../../src/kernel/index.ts');
  const { module } = await import(paths.terrain) as typeof import('../../src/terrain/index.ts');
  const { TerrainGeneratorService } = await import(paths.contract) as typeof import('../../src/contracts/services/terrain-context.ts');
  const host = await bootstrap([module], { seed: 2026 });
  try {
    const svc = host.read(TerrainGeneratorService);
    const chunkMs = new Array<number>(64);
    let idx = 0;
    for (let cz = -3; cz <= 4; cz++) {
      for (let cx = -4; cx <= 3; cx++) {
        const t0 = performance.now();
        svc.generateChunk(`${cx},-1,${cz}`, { seed: 2026 });
        chunkMs[idx++] = performance.now() - t0;
      }
    }
    return { samples: { chunkMs }, details: { count: 64 } };
  } finally {
    host.dispose();
  }
}

export const scenario: PerfScenario = {
  id: 'C-terrain-chunk',
  async run({ page, origin }) {
    await page.goto(origin + '/perf/runner/browser.html');
    return page.evaluate(measureTerrainChunk, {
      kernel: '/src/kernel/index.js',
      terrain: '/src/terrain/index.js',
      contract: '/src/contracts/services/terrain-context.js',
    });
  },
};
