import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { AssetRegistry } from '@forgeax/engine/assets-runtime';
import { World } from '@forgeax/engine/ecs';
import { defaultAssetDecoderContributions } from '@forgeax/engine/runtime';
import { FireWeatherRenderService } from '../../../../../src/contracts/services/fire-weather-render.ts';
import { FireWeatherService } from '../../../../../src/contracts/services/fire-weather.ts';
import { WaterWorldService, type WaterColumnSample } from '../../../../../src/contracts/services/water-world.ts';
import { bootstrap } from '../../../../../src/kernel/index.ts';
import { module as rendering } from '../../../../../src/render/index.ts';
import { module as simulation } from '../../../../../src/sim/index.ts';

const side = 25, count = 32, width = 384, height = 176, seed = 1931;
const ground = new Int32Array(width * height);
const depth = new Uint16Array(width * height);
for (let z = 0; z < height; z++) {
  for (let x = 0; x < width; x++) {
    const i = z * width + x;
    if (((x + z) & 7) === 0) depth[i] = 20;
    else ground[i] = 20;
  }
}
const sources = Array.from({ length: count }, (_, i) => {
  const x = 15 + (i % 8) * 44, z = 15 + Math.floor(i / 8) * 44;
  const groundMeters = Float64Array.from({ length: side * side }, (_, cell) =>
    ground[(z + Math.floor(cell / side) - 12) * width + x + cell % side - 12]! * .01);
  return { source: { id: 'fire-' + i, originMeters: [x, 0, z] as const, radiusMeters: 12, depthMeters: 1,
    speedMetersPerSecond: 3 }, terrain: { groundMeters, present: new Uint8Array(side * side).fill(1) } };
});
const assets = new AssetRegistry();
for (const { kind, decoder } of defaultAssetDecoderContributions) {
  assets.installDecoder(kind as Parameters<typeof assets.installDecoder>[0], decoder);
}
const world = new World();
world.bindAssets(assets).unwrap();
const host = await bootstrap([rendering, simulation], { seed });
const water = host.read(WaterWorldService).open({ seed, regionId: 'wet-wells', worldRevision: 0, width, height,
  originCellX: 0, originCellZ: 0, metersPerCell: 1, metersPerHeightUnit: .01, floor: ground, depth });
const sample = {} as WaterColumnSample;
const field = host.read(FireWeatherService).open({ worldRevision: 0, sources,
  weather: { rainRate: .25, windSpeedMetersPerSecond: 18, windYawDegrees: 35 },
  readWaterSurface(x, z) { return water.sampleColumn(Math.floor(x), Math.floor(z), sample) && sample.wet ? sample.surfaceMeters : -Infinity; } });
const visuals = host.read(FireWeatherRenderService).bind({ world, assets }, field, seed);
const focus = [0, .4, 2] as const;
const fixedMs = [], syncMs = [], combinedMs = [];
function summarize(values: readonly number[]) {
  const sorted = [...values].sort((a,b)=>a-b);
  return { n: sorted.length, p50: sorted[Math.ceil(sorted.length * .5) - 1], p95: sorted[Math.ceil(sorted.length * .95) - 1],
    p99: sorted[Math.ceil(sorted.length * .99) - 1] };
}
try {
  host.stepTo(120);
  const cold = performance.now();
  assert.ok(visuals.sync(focus).ok);
  const coldMs = performance.now() - cold;
  for (let index = -40; index < 240; index++) {
    const start = performance.now();
    host.stepTo(host.simTick + 1);
    const solved = performance.now();
    const present = visuals.sync(focus);
    const presented = performance.now();
    assert.ok(present.ok);
    if (index >= 0) {
      fixedMs.push(solved - start);
      syncMs.push(presented - solved);
      combinedMs.push(presented - start);
    }
  }
  const state = field.read();
  assert.ok(state && state.sources.length === count && state.sources.every(x => x.burningCells > 0 && x.waterCoveredCells > 0));
  console.log(JSON.stringify({ scope: 'fixed authoritative WaterWorld/F and CPU instance synchronization, no GPU work',
    coldMs, sources: count, cellsPerSource: side * side, waterColumns: width * height, data: state,
    metrics: { fixedMs: summarize(fixedMs), syncMs: summarize(syncMs), combinedMs: summarize(combinedMs) },
    samples: { fixedMs, syncMs, combinedMs } }, null, 2));
} finally { visuals.dispose(); host.dispose(); }
