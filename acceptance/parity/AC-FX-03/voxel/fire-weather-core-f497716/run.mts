import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import { bootstrap } from '../../../../../src/kernel/index.ts';
import { createFireWeatherField } from '../../../../../src/sim/internal/fire-weather.ts';

const fixture = 625;
const sources = Array.from({ length: 32 }, (_, index) => ({
  source: { id: 'source-' + index, originMeters: [(index % 8) * 45, 0, Math.floor(index / 8) * 45] as const,
    radiusMeters: 12, depthMeters: 1, speedMetersPerSecond: 3 },
  terrain: { groundMeters: new Float64Array(fixture), present: new Uint8Array(fixture).fill(1) },
}));
let wetQueries = 0;
const fire = createFireWeatherField({
  worldRevision: 0,
  weather: { rainRate: 0.25, windSpeedMetersPerSecond: 18, windYawDegrees: 35 },
  sources,
  readWaterSurface(x, z) {
    wetQueries++;
    return ((Math.floor(x) + Math.floor(z)) & 7) === 0 ? 0.2 : -Infinity;
  },
}, undefined, () => -1);

const runtime = await bootstrap([{
  id: 'f-benchmark-fixture',
  install(ctx) {
    ctx.schedule({ id: 'f-benchmark-fixture.fire', phase: 'sim', order: 1, run: fire.step });
    return fire.close;
  },
}], { seed: 1931 });
try {
  const warmups = 120;
  const count = 240;
  runtime.stepTo(warmups);
  wetQueries = 0;
  const samples = [];
  for (let index = 0; index < count; index++) {
    const started = performance.now();
    runtime.stepTo(runtime.simTick + 1);
    samples.push(performance.now() - started);
  }
  const state = fire.read()!;
  assert.equal(state.sources.length, sources.length);
  assert.equal(wetQueries, count * sources.length * fixture);
  assert.ok(state.sources.every(source => source.burningCells > 20 && source.waterCoveredCells > 20));
  const sorted = [...samples].sort((a, b) => a - b);
  const percentile = (fraction: number) => sorted[Math.ceil(sorted.length * fraction) - 1];
  const summary = { scope: 'Node exact fixed phases with deterministic terrain and synthetic scalar water reads',
    warmups, count, sources: sources.length, samplesPerSource: fixture, wetQueries,
    p50: percentile(0.5), p95: percentile(0.95), p99: percentile(0.99), observed: state, samples, realModelCalls: 0 };
  assert.ok(summary.p95! <= 5);
  await writeFile(new URL('readback.json', import.meta.url), JSON.stringify(summary, null, 2) + '\n');
  console.log(JSON.stringify({ count, wetQueries, p50: summary.p50, p95: summary.p95, p99: summary.p99 }));
} finally { runtime.dispose(); }
