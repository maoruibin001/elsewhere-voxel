import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AssetRegistry } from '@forgeax/engine/assets-runtime';
import { World } from '@forgeax/engine/ecs';
import { Materials, MeshFilter, MeshRenderer } from '@forgeax/engine/render';
import { defaultAssetDecoderContributions } from '@forgeax/engine/runtime';
import type { ChunkDiff } from '../contracts/command.ts';
import type { ChunkPatchSnapshot } from '../contracts/services/chunk-patch.ts';
import type { ChunkKey, ChunkRecord } from '../contracts/world.ts';
import type { WorkerJob } from '../contracts/workers.ts';
import { dirtyChunkSurfaceKeys, prepareChunkSurface, prepareChunkSurfaceInWorker, readChunkSurfaceInput,
  type ChunkSurfaceCandidate, type ChunkSurfaceInput } from './chunk-surface.ts';
import { toForgeaxChunkMesh, toOwnedForgeaxChunkMesh } from './forgeax-chunk-mesh.ts';
import { twoOwnedPillars } from './internal/chunk-owned-surface-fixture.ts';
import { surfaceRender } from './internal/surface-render.ts';

const volume = 32 ** 3;
const emptyNeighbors = [undefined, undefined, undefined, undefined, undefined, undefined] as const;
const gridIndex = (x: number, y: number, z: number) => x + 32 * y + 1024 * z;

function opening(): ChunkRecord {
  const palette = ['z-stone', 'a-wood'];
  const cells = new Uint8Array(volume);
  for (let y = 0; y < 5; y++) {
    for (let x = 4; x < 10; x++) {
      if (x >= 6 && x < 8 && y < 3) continue;
      cells[gridIndex(x, y, 6)] = x < 7 ? 1 : 2;
    }
  }
  return { key: '-1,0,0', revision: 2, palette, cells };
}

function compact(cells: Uint8Array | Uint16Array): Uint32Array {
  const runs = [];
  for (let start = 0; start < cells.length;) {
    let stop = start + 1;
    while (stop < cells.length && cells[stop] === cells[start]) stop++;
    runs.push(stop - start, cells[start]);
    start = stop;
  }
  return Uint32Array.from(runs);
}

function literalFaces(record: ChunkRecord): Set<string> {
  const faces = new Set<string>();
  for (let z = 0; z < 32; z++) {
    for (let y = 0; y < 32; y++) {
      for (let x = 0; x < 32; x++) {
        const local = [x, y, z];
        const index = gridIndex(x, y, z);
        const value = record.cells[index];
        if (!value) continue;
        for (let axis = 0; axis < 3; axis++) {
          for (const sign of [-1, 1]) {
            const neighbor = local.slice();
            neighbor[axis] += sign;
            if (neighbor[axis] < 0 || neighbor[axis] > 31 ||
                !record.cells[gridIndex(neighbor[0], neighbor[1], neighbor[2])]) {
              faces.add([axis, sign, index, record.palette[value - 1]].join(':'));
            }
          }
        }
      }
    }
  }
  return faces;
}

function meshFaces(candidate: ChunkSurfaceCandidate): Set<string> {
  const faces = new Set<string>();
  assert.ok(candidate.geometry);
  const { vertices, indices, groups } = candidate.geometry;
  for (const group of groups) {
    for (let offset = group.indexOffset; offset < group.indexOffset + group.indexCount; offset += 6) {
      const first = indices[offset];
      const normal = Array.from(vertices.subarray(first * 8 + 3, first * 8 + 6));
      const axis = normal.findIndex(value => value !== 0);
      const sign = normal[axis];
      assert.equal(Math.hypot(...normal), 1);
      const axisU = (axis + 1) % 3;
      const axisV = (axis + 2) % 3;
      const point = (index: number) => Array.from(vertices.subarray(index * 8, index * 8 + 3), coord => coord / .25);
      const corners = new Set<number>();
      for (let tri = offset; tri < offset + 6; tri += 3) {
        const triangle = indices.subarray(tri, tri + 3);
        for (const index of triangle) {
          corners.add(index);
          assert.deepEqual(Array.from(vertices.subarray(index * 8 + 3, index * 8 + 6)), normal);
        }
        const [a, b, c] = Array.from(triangle, point);
        const cross = (b[axisU] - a[axisU]) * (c[axisV] - a[axisV]) -
          (b[axisV] - a[axisV]) * (c[axisU] - a[axisU]);
        assert.ok(cross * sign > 0, 'triangle must wind toward the outward normal');
      }
      const points = Array.from(corners, point);
      const coordinates = [0, 0, 0];
      coordinates[axis] = points[0][axis] - Number(sign > 0);
      for (let u = Math.min(...points.map(value => value[axisU])); u < Math.max(...points.map(value => value[axisU])); u++) {
        coordinates[axisU] = u;
        for (let v = Math.min(...points.map(value => value[axisV])); v < Math.max(...points.map(value => value[axisV])); v++) {
          coordinates[axisV] = v;
          const key = [axis, sign, gridIndex(coordinates[0], coordinates[1], coordinates[2]), group.materialId].join(':');
          assert.equal(faces.has(key), false, 'meshed face covered the same cell twice');
          faces.add(key);
        }
      }
    }
  }
  return faces;
}

test('named touching pillars keep exact exterior geometry and Rapier regions with one selected native slot', () => {
  const { input, left, right, interior } = twoOwnedPillars();
  const { ownership, ...unowned } = input;
  const baseline = prepareChunkSurface(unowned);
  const candidate = prepareChunkSurface(input);
  assert.ok(candidate.geometry && baseline.geometry);
  assert.deepEqual(meshFaces(candidate), meshFaces(baseline));
  assert.deepEqual(candidate.collisionRegions, baseline.collisionRegions);
  assert.equal(candidate.collisionRegions.length / 6, 1);
  assert.equal(candidate.geometry.groups.length, 2);
  assert.ok(baseline.geometry.indices.length < candidate.geometry.indices.length);

  const shared = toOwnedForgeaxChunkMesh(candidate, []);
  const selected = toOwnedForgeaxChunkMesh(candidate, [{ entityId: left.entityId }, interior]);
  assert.ok(shared.mesh && selected.mesh);
  assert.deepEqual(shared.materialIds, ['stone']);
  assert.deepEqual(selected.materialIds, ['stone', 'stone']);
  assert.deepEqual(shared.mesh.indices, selected.mesh.indices);
  assert.deepEqual(shared.mesh.vertices, selected.mesh.vertices);
  assert.deepEqual(shared.drawBindings.map(row => row.ref), selected.drawBindings.map(row => row.ref));
  assert.deepEqual(selected.drawBindings.map(row => [row.ref, row.drawItemIndex, row.slot, row.independent]),
    [[left, 0, 0, true], [right, 1, 1, false]]);
  assert.equal(new Set(selected.mesh.materialSlots.map(row => row.sourceKey)).size, 2);

  const assets = new AssetRegistry();
  for (const { kind, decoder } of defaultAssetDecoderContributions) {
    assets.installDecoder(kind as Parameters<typeof assets.installDecoder>[0], decoder);
  }
  const world = new World();
  world.bindAssets(assets).unwrap();
  const nativeGeometry = assets.create(selected.mesh).unwrap();
  const stone = assets.create(Materials.standard({ baseColor: [.35, .35, .35, 1] })).unwrap();
  const visual = world.spawn({ component: MeshFilter, data: { assetHandle: nativeGeometry } },
    { component: MeshRenderer, data: { materials: [stone, stone] } }).unwrap();
  const session = surfaceRender.bind({ world, assets });
  try {
    const stamp = { worldId: 'd3-owned-columns', worldRevision: candidate.worldRevision, sessionEpoch: 1 };
    const ref = { worldId: stamp.worldId, ...left };
    const appearance = { preset: { id: 'metal-brass', revision: 1 }, category: 'metal' as const,
      tint: [.8, .52, .12] as const, metallic: 1, roughness: .3, emissive: 0, normalStrength: .25, wetness: 0 };
    const bound = { ...stamp, bindings: [{ ref, entity: visual, slot: selected.drawBindings[0]!.slot, baseMaterial: stone }] };
    assert.deepEqual(session.present({ ...bound,
      preview: { scope: { ...stamp, selectionToken: 'left-pillar' }, changes: [{ ref, appearance }] } }), { ok: true, changedSlots: 1 });
    assert.notEqual(world.get(visual, MeshRenderer).unwrap().materials[0], stone);
    assert.equal(world.get(visual, MeshRenderer).unwrap().materials[1], stone);
    assert.deepEqual(session.present(bound), { ok: true, changedSlots: 1 });
    assert.deepEqual(Array.from(world.get(visual, MeshRenderer).unwrap().materials), [stone, stone]);
  } finally { session.dispose(); }
});

test('owner table ordering does not influence geometry; same-material owner replacement updates IDs', () => {
  const { input, left, right, interior, labels } = twoOwnedPillars();
  const first = prepareChunkSurface(input);
  const reordered = prepareChunkSurface({ ...input, ownership: { owners: [interior, right, left],
    labels: Uint16Array.from(labels, label => label === 1 ? 3 : label === 3 ? 1 : label) } });
  assert.deepEqual(first, reordered);

  const replacement = { ...right, entityId: 'structure-4' };
  const next = prepareChunkSurface({ ...input, ownership: { owners: [left, replacement, interior], labels } });
  assert.deepEqual(meshFaces(first), meshFaces(next));
  assert.deepEqual(first.collisionRegions, next.collisionRegions);
  assert.deepEqual(toOwnedForgeaxChunkMesh(next, [right]).drawBindings.map(row => [row.ref, row.independent]),
    [[left, false], [replacement, false]]);
  assert.deepEqual(toOwnedForgeaxChunkMesh(next, [replacement]).drawBindings.map(row => [row.ref, row.independent]),
    [[left, false], [replacement, true]]);

  const stale = labels.slice();
  stale[0] = 1;
  assert.throws(() => prepareChunkSurface({ ...input, ownership: { owners: [left, right, interior], labels: stale } }),
    /do not match authoritative occupancy/);
  assert.throws(() => prepareChunkSurface({ ...input, ownership: { owners: [left, left, interior], labels } }),
    /Duplicate chunk surface owner identity/);
});

function collisionOccupied(regions: Int32Array): Uint8Array {
  const occupied = new Uint8Array(volume);
  for (let i = 0; i < regions.length; i += 6) {
    const [minX, minY, minZ, maxX, maxY, maxZ] = regions.subarray(i, i + 6);
    assert.ok(minX < maxX && minY < maxY && minZ < maxZ);
    assert.ok(minX >= 0 && minY >= 0 && minZ >= 0 && maxX <= 32 && maxY <= 32 && maxZ <= 32);
    for (let z = minZ; z < maxZ; z++) {
      for (let y = minY; y < maxY; y++) {
        for (let x = minX; x < maxX; x++) {
          const index = gridIndex(x, y, z);
          assert.equal(occupied[index], 0, 'collision boxes overlap');
          occupied[index] = 1;
        }
      }
    }
  }
  return occupied;
}

test('an authored two-material wall has an open passage, exact outward surfaces and SDK mesh bounds', () => {
  const center = opening();
  const result = prepareChunkSurface({ key: center.key, worldRevision: 3, center, neighbors: emptyNeighbors });
  assert.deepEqual(result.originMeters, [-8, 0, 0]);
  assert.deepEqual(result.voxelSize, [.25, .25, .25]);
  assert.deepEqual(meshFaces(result), literalFaces(center));
  const occupancy = collisionOccupied(result.collisionRegions);
  assert.deepEqual(occupancy, center.cells.map(value => Number(value !== 0)));
  assert.equal(occupancy[gridIndex(6, 0, 6)], 0);
  assert.equal(occupancy[gridIndex(6, 3, 6)], 1);
  assert.ok(result.collisionRegions.length / 6 < 24);
  const mesh = toForgeaxChunkMesh(result);
  assert.ok(mesh);
  assert.deepEqual(Array.from(mesh.aabb!), [1, 0, 1.5, 2.5, 1.25, 1.75]);
  assert.deepEqual(mesh.materialSlots, [
    { slotName: 'a-wood', sourceKey: 'a-wood' }, { slotName: 'z-stone', sourceKey: 'z-stone' },
  ]);
  assert.deepEqual(mesh.submeshes.map(group => group.materialSlot), [0, 1]);
  assert.equal(mesh.submeshes[1].indexOffset, mesh.submeshes[0].indexCount);
  assert.ok(new AssetRegistry().create(mesh).ok);
});

test('all six chunk seams suppress the shared face even with different adjacent materials', () => {
  const keys = ['-1,0,0', '1,0,0', '0,-1,0', '0,1,0', '0,0,-1', '0,0,1'] as const;
  for (const [side, neighborKey] of keys.entries()) {
    const axis = Math.floor(side / 2);
    const local = [4, 7, 11] as [number, number, number];
    const neighbor = local.slice() as [number, number, number];
    local[axis] = side % 2 === 0 ? 0 : 31;
    neighbor[axis] = 31 - local[axis];
    const cells = new Uint8Array(volume);
    const nearCells = new Uint8Array(volume);
    const localIndex = gridIndex(...local);
    cells[localIndex] = 1;
    nearCells[gridIndex(...neighbor)] = 1;
    const key = '0,0,0';
    const center = { key, revision: 5, palette: ['wall'], cells } as const;
    const neighbors: ChunkSurfaceInput['neighbors'] = [undefined, undefined, undefined, undefined, undefined, undefined];
    const across = { key: neighborKey, revision: 4, palette: ['other'], runs: compact(nearCells) };
    Object.assign(neighbors, { [side]: across });
    const result = prepareChunkSurface({ key, center, neighbors, worldRevision: 5 });
    const expected = literalFaces(center);
    expected.delete([axis, side % 2 === 0 ? -1 : 1, localIndex, 'wall'].join(':'));
    assert.deepEqual(meshFaces(result), expected);
    assert.deepEqual(result.dependencies[side + 1], { key: neighborKey, revision: 4 });
    assert.equal(collisionOccupied(result.collisionRegions)[localIndex], 1);
  }
});

test('full-chunk RLE and differently ordered dense palettes produce identical geometry and collision bytes', () => {
  const center = opening();
  const encoded = {
    key: center.key, revision: center.revision, palette: [...center.palette].reverse(),
    runs: compact(new Uint16Array(center.cells).map(value => value === 0 ? 0 : 3 - value)),
  };
  const build = (record: ChunkSurfaceInput['center']) =>
    prepareChunkSurface({ key: center.key, worldRevision: 3, center: record, neighbors: emptyNeighbors });
  assert.deepEqual(build(center), build(encoded));

  const cells = new Uint16Array(volume);
  cells[0] = 256;
  const wide = { ...center, palette: Array.from({ length: 256 }, (_, index) => 'material-' + index), cells };
  assert.deepEqual(build(wide), build({ key: wide.key, revision: wide.revision, palette: wide.palette, runs: compact(cells) }));
  assert.equal(build(wide).geometry?.groups[0].materialId, 'material-255');
});

test('greedy faces and regions merge a solid chunk, while pathological occupancy safely widens its indices', () => {
  const key = '0,0,0';
  const cells = new Uint8Array(volume).fill(1);
  const center = { key, revision: 1, cells, palette: ['solid'] } as const;
  const build = () => prepareChunkSurface({ key, center, worldRevision: 1, neighbors: emptyNeighbors });
  const full = build();
  assert.equal(full.geometry?.indices.length, 36);
  assert.deepEqual([...full.collisionRegions], [0, 0, 0, 32, 32, 32]);
  for (let z = 0; z < 32; z++) {
    for (let y = 0; y < 32; y++) {
      for (let x = 0; x < 32; x++) cells[gridIndex(x, y, z)] = (x + y + z) % 2;
    }
  }
  const checkerboard = build();
  assert.ok(checkerboard.geometry);
  const { vertices, indices } = checkerboard.geometry;
  assert.ok(indices instanceof Uint32Array);
  assert.equal(indices.length, volume / 2 * 6 * 6);
  assert.equal(indices.reduce((max, index) => Math.max(max, index), 0), vertices.length / 8 - 1);
  assert.deepEqual(collisionOccupied(checkerboard.collisionRegions), cells);
});

test('explicit air removes geometry and wrong neighbor identity, palette or incomplete run fails closed', () => {
  const key = '0,0,0';
  const input: ChunkSurfaceInput = { key, worldRevision: 1, center: undefined, neighbors: emptyNeighbors };
  assert.equal(toForgeaxChunkMesh(prepareChunkSurface(input)), null);
  assert.equal(prepareChunkSurface(input).collisionRegions.length, 0);
  const record = { key, revision: 1, palette: ['stone'] } as const;
  const build = (center: ChunkSurfaceInput['center']) => prepareChunkSurface({ ...input, center });
  const air = build({ ...record, runs: Uint32Array.of(volume, 0) });
  assert.equal(air.geometry, null);
  assert.equal(air.dependencies[0].revision, 1);
  assert.throws(() => build({ ...record, runs: Uint32Array.of(volume - 1, 1) }), /must describe all cells/);
  assert.throws(() => build({ ...record, runs: Uint32Array.of(volume, 2) }), /exceeds chunk or palette/);
  assert.throws(() => build({ ...record, palette: ['stone', 'stone'], cells: new Uint8Array(volume) }), /Invalid voxel chunk snapshot/);
  assert.throws(() => prepareChunkSurface({ ...input, neighbors: [
    { ...record, cells: new Uint8Array(volume) }, undefined, undefined, undefined, undefined, undefined,
  ] }), /Invalid voxel chunk snapshot -1,0,0/);
});

test('snapshot input only reads center and face neighbours and transfers copies without detaching authority', async () => {
  const center = opening();
  const visited: ChunkKey[] = [];
  const snapshot: ChunkPatchSnapshot = {
    worldRevision: 3,
    chunkKeys() { throw new Error('Meshing must not enumerate the world'); },
    readChunk(key) {
      visited.push(key);
      return key === center.key ? { ...center, cells: center.cells.slice() } : undefined;
    },
  };
  const input = readChunkSurfaceInput(snapshot, center.key);
  assert.deepEqual(visited, ['-1,0,0', '-2,0,0', '0,0,0', '-1,-1,0', '-1,1,0', '-1,0,-1', '-1,0,1']);
  assert.deepEqual(await prepareChunkSurfaceInWorker({
    queued: 0,
    async submit<Input, Output>(job: WorkerJob<Input>) {
      assert.ok(job.script.pathname.endsWith('/src/render/internal/chunk-surface-worker.js'));
      assert.equal(job.transfer?.length, 1);
      const cloned = structuredClone(job.payload, { transfer: [...job.transfer!] });
      return prepareChunkSurface(cloned as ChunkSurfaceInput) as Output;
    },
  }, snapshot, center.key), prepareChunkSurface(input));
  assert.equal(center.cells.byteLength, volume);
});

test('dirty bounds rebuild only the center and touching valid face neighbours with stable order', () => {
  const corner: ChunkDiff = {
    key: '0,0,0', previousRevision: 1, revision: null, encoding: 'removed', bounds: { min: [0, 0, 31], max: [1, 1, 32] },
  };
  const interior: ChunkDiff = { ...corner, key: '0,0,1', bounds: { min: [10, 10, 10], max: [11, 11, 11] } };
  const border: ChunkDiff = { ...corner, key: '-1024,0,0', bounds: { min: [0, 1, 1], max: [1, 2, 2] } };
  assert.deepEqual(dirtyChunkSurfaceKeys([corner, interior, border]),
    ['-1,0,0', '-1024,0,0', '0,-1,0', '0,0,0', '0,0,1']);
  assert.deepEqual(dirtyChunkSurfaceKeys(['-1024,0,0']),
    ['-1023,0,0', '-1024,-1,0', '-1024,0,-1', '-1024,0,0', '-1024,0,1', '-1024,1,0']);
});
