import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { prepareChunkSurface } from '../../../../../src/render/chunk-surface.ts';
import { toOwnedForgeaxChunkMesh } from '../../../../../src/render/forgeax-chunk-mesh.ts';
import { twoOwnedPillars } from '../../../../../src/render/internal/chunk-owned-surface-fixture.ts';

const { input, left } = twoOwnedPillars();
const unowned = { ...input, ownership: undefined };
const samples = { baseline: [] as number[], selected: [] as number[] };
for (let i = -20; i < 100; i++) {
  let start = performance.now();
  const baseline = prepareChunkSurface(unowned);
  if (i >= 0) samples.baseline.push(performance.now() - start);
  start = performance.now();
  const selected = prepareChunkSurface(input);
  const packed = toOwnedForgeaxChunkMesh(selected, [left]);
  if (i >= 0) samples.selected.push(performance.now() - start);
  assert.equal(packed.drawBindings.length, 2);
  assert.deepEqual(selected.collisionRegions, baseline.collisionRegions);
}
const hash = (array: ArrayBufferView) => createHash('sha256').update(new Uint8Array(array.buffer, array.byteOffset, array.byteLength)).digest('hex');
const baseline = prepareChunkSurface(unowned);
const selected = prepareChunkSurface(input);
const packed = toOwnedForgeaxChunkMesh(selected, [left]);
function summarize(values: number[]) {
  const sorted = [...values].sort((a,b) => a-b);
  return { n: sorted.length, p50: sorted[Math.ceil(sorted.length*.5)-1], p95: sorted[Math.ceil(sorted.length*.95)-1] };
}
console.log(JSON.stringify({ scope: 'CPU-only owned chunk fixture; not whole-scene timing', cpu: {
  baseline: { operation: 'mesh and collision', ...summarize(samples.baseline) },
  selected: { operation: 'named mesh, same collision, and SDK asset packing', ...summarize(samples.selected) },
}, samples, baseline: { quads: baseline.geometry!.indices.length / 6, collision: hash(baseline.collisionRegions) },
selected: { quads: selected.geometry!.indices.length / 6, collision: hash(selected.collisionRegions), slots: packed.materialIds,
  draws: packed.drawBindings, vertices: hash(selected.geometry!.vertices), indices: hash(selected.geometry!.indices) } }, null, 2));
