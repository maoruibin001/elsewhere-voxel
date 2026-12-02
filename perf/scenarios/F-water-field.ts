import type { PerfScenario } from '../runner/scenario.ts';

export async function measureWaterField(paths: { kernel: string; sim: string; fieldContract: string }) {
  const { bootstrap } = await import(paths.kernel) as typeof import('../../src/kernel/index.ts');
  const { module } = await import(paths.sim) as typeof import('../../src/sim/index.ts');
  const { FieldService } = await import(paths.fieldContract) as typeof import('../../src/contracts/services/field.ts');
  const width = 400;
  const height = 250;
  const cells = width * height;
  const edgeBudget = 8_192;
  const depth = new Uint16Array(cells);
  for (let cell = 0; cell < cells; cell++) {
    if (((cell % width + Math.floor(cell / width)) & 1) === 0) depth[cell] = 1_024;
  }

  const warmupTicks = 120;
  const sampleCount = 240;
  const regionId = 'water-perf-fixture';
  const host = await bootstrap([module], { seed: 1931 });
  try {
    const field = host.read(FieldService);
    field.configureWater({ regionId, worldRevision: 0, originCellX: 0, originCellZ: 0, metersPerHeightUnit: 0.01,
      width, height, floor: new Int32Array(cells), depth, edgesPerTick: edgeBudget, unitsPerEdge: 1 });
    host.stepTo(warmupTicks);
    const tickMs = new Array<number>(sampleCount);
    let measuredEdges = 0;
    for (let index = 0; index < sampleCount; index++) {
      const started = performance.now();
      host.stepTo(host.simTick + 1);
      tickMs[index] = performance.now() - started;
      measuredEdges += field.waterAccount(regionId)!.edgesProcessed;
    }
    const account = field.waterAccount(regionId)!;
    if (measuredEdges !== sampleCount * edgeBudget || account.totalUnits !== cells / 2 * 1_024 || account.transferredUnits === 0) {
      throw new Error('The water benchmark requires live work at the edge budget and exact conserved mass');
    }
    return { samples: { tickMs }, details: { width, height, cells, edgeBudget, warmupTicks, sampleCount, measuredEdges, account } };
  } finally {
    host.dispose();
  }
}

export const scenario: PerfScenario = {
  id: 'F-water-field',
  async run({ page, origin }) {
    await page.goto(origin + '/perf/runner/browser.html');
    return page.evaluate(measureWaterField, {
      kernel: '/src/kernel/index.js', sim: '/src/sim/index.js', fieldContract: '/src/contracts/services/field.js',
    });
  },
};
