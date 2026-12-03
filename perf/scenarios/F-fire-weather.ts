import type { WaterColumnSample } from '../../src/contracts/services/water-world.ts';
import type { PerfScenario } from '../runner/scenario.ts';

export async function measureFireWeather(paths: { kernel: string; sim: string; fireContract: string; waterContract: string }) {
  const { bootstrap } = await import(paths.kernel) as typeof import('../../src/kernel/index.ts');
  const { module } = await import(paths.sim) as typeof import('../../src/sim/index.ts');
  const { FireWeatherService } = await import(paths.fireContract) as typeof import('../../src/contracts/services/fire-weather.ts');
  const { WaterWorldService } = await import(paths.waterContract) as typeof import('../../src/contracts/services/water-world.ts');

  const width = 384;
  const height = 176;
  const regionCells = width * height;
  const sourceCount = 32;
  const side = 25;
  const sourceCells = side * side;
  const floor = new Int32Array(regionCells);
  const depth = new Uint16Array(regionCells);
  let wetColumns = 0;
  for (let z = 0; z < height; z++) {
    for (let x = 0; x < width; x++) {
      const index = z * width + x;
      // Equal heads form stable wet wells. F-water-field separately saturates the water transport edge budget.
      if (((x + z) & 7) === 0) {
        depth[index] = 20;
        wetColumns++;
      } else floor[index] = 20;
    }
  }
  const sources = Array.from({ length: sourceCount }, (_, index) => {
    const originX = 15 + (index % 8) * 44;
    const originZ = 15 + Math.floor(index / 8) * 44;
    const groundMeters = new Float64Array(sourceCells);
    for (let cell = 0; cell < sourceCells; cell++) {
      const x = originX + cell % side - 12;
      const z = originZ + Math.floor(cell / side) - 12;
      groundMeters[cell] = floor[z * width + x]! * 0.01;
    }
    return {
      source: { id: 'fire-' + index, originMeters: [originX, 0, originZ] as const, radiusMeters: 12,
        depthMeters: 1, speedMetersPerSecond: 3 },
      terrain: { groundMeters, present: new Uint8Array(sourceCells).fill(1) },
    };
  });

  const host = await bootstrap([module], { seed: 1931 });
  try {
    const water = host.read(WaterWorldService).open({ regionId: 'weather-wells', worldRevision: 0, seed: 1931,
      width, height, floor, depth, originCellX: 0, originCellZ: 0, metersPerCell: 1, metersPerHeightUnit: 0.01 });
    const sample = {} as WaterColumnSample;
    let waterQueries = 0;
    const field = host.read(FireWeatherService).open({ worldRevision: 0, sources,
      weather: { rainRate: 0.25, windSpeedMetersPerSecond: 18, windYawDegrees: 35 },
      readWaterSurface(x, z) {
        waterQueries++;
        return water.sampleColumn(Math.floor(x), Math.floor(z), sample) && sample.wet ? sample.surfaceMeters : -Infinity;
      },
    });
    const warmupTicks = 120;
    const sampleCount = 240;
    host.stepTo(warmupTicks);
    waterQueries = 0;
    const tickMs = new Array<number>(sampleCount);
    for (let index = 0; index < sampleCount; index++) {
      const started = performance.now();
      host.stepTo(host.simTick + 1);
      tickMs[index] = performance.now() - started;
    }
    const state = field.read();
    const waterAccount = water.account();
    if (!state || !waterAccount || state.sources.length !== sourceCount || state.simTick !== waterAccount.simTick ||
        waterQueries !== sampleCount * sourceCount * sourceCells || waterAccount.totalUnits !== wetColumns * 20 ||
        state.sources.some(source => source.burningCells <= 20 || source.waterCoveredCells <= 20)) {
      throw new Error('The fire benchmark requires real water reads, mixed wet and burning cells, and conserved water');
    }
    return { samples: { tickMs },
      details: { sourceCount, sourceCells, wetColumns, regionCells, warmupTicks, sampleCount, waterQueries, state, waterAccount } };
  } finally { host.dispose(); }
}

export const scenario: PerfScenario = {
  id: 'F-fire-weather',
  async run({ page, origin }) {
    await page.goto(origin + '/perf/runner/browser.html');
    return page.evaluate(measureFireWeather, {
      kernel: '/src/kernel/index.js', sim: '/src/sim/index.js',
      fireContract: '/src/contracts/services/fire-weather.js', waterContract: '/src/contracts/services/water-world.js',
    });
  },
};
