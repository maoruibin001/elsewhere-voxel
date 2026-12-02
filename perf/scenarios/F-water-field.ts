import type { PerfScenario } from '../runner/scenario.ts';

export async function measureWaterField(paths: { kernel: string; field: string }) {
  const { bootstrap } = await import(paths.kernel) as typeof import('../../src/kernel/index.ts');
  const { installWaterField } = await import(paths.field) as typeof import('../../src/sim/internal/water-field.ts');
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
  let field: ReturnType<typeof installWaterField> | undefined;
  const host = await bootstrap([{
    id: 'water-perf-fixture', deterministic: true, install(ctx) {
      field = installWaterField(ctx, { width, height, floor: new Int32Array(cells), depth,
        edgesPerTick: edgeBudget, unitsPerEdge: 1 });
    },
  }], { seed: 1931 });
  try {
    host.stepTo(warmupTicks);
    const tickMs = new Array<number>(sampleCount);
    let measuredEdges = 0;
    for (let index = 0; index < sampleCount; index++) {
      const started = performance.now();
      host.stepTo(host.simTick + 1);
      tickMs[index] = performance.now() - started;
      measuredEdges += field!.edgesProcessed;
    }
    const account = field!.account();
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
    return page.evaluate(measureWaterField, { kernel: '/src/kernel/index.js', field: '/src/sim/internal/water-field.js' });
  },
};
