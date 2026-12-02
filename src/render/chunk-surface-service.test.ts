import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ChunkPatchSnapshot } from '../contracts/services/chunk-patch.ts';
import { ChunkSurfaceService, maxChunkSurfaceKeys } from '../contracts/services/render.ts';
import type { ChunkKey, ChunkRecord } from '../contracts/world.ts';
import type { WorkerJob, WorkerPool } from '../contracts/workers.ts';
import { bootstrap } from '../kernel/index.ts';
import { prepareChunkSurface, type ChunkSurfaceInput } from './chunk-surface.ts';
import { module } from './index.ts';
import { createChunkSurfaceService } from './internal/chunk-surface-service.ts';

const volume = 32 ** 3;
const center: ChunkKey = '1,0,0';
const worldRevision = 2;

function snapshotOf(chunks: readonly ChunkRecord[] = []): ChunkPatchSnapshot {
  const records = new Map(chunks.map(record => [record.key, record]));
  return {
    worldRevision,
    chunkKeys() { throw new Error('The service must read only requested chunks and their neighbours'); },
    readChunk(key) {
      const record = records.get(key);
      return record && { ...record, cells: record.cells.slice() };
    },
  };
}

function testWorkers(run: (input: ChunkSurfaceInput) => Promise<unknown>): WorkerPool {
  return {
    queued: 0,
    async submit<Input, Output>(job: WorkerJob<Input>) {
      const payload = structuredClone(job.payload, { transfer: [...job.transfer ?? []] });
      return await run(payload as ChunkSurfaceInput) as Output;
    },
  };
}

test('the render module installs the shared chunk surface token through bootstrap', async () => {
  const app = await bootstrap([module]);
  try {
    assert.equal(ChunkSurfaceService.id, 'chunk-surface@1');
    assert.deepEqual(await app.read(ChunkSurfaceService).prepare(snapshotOf(), []), []);
  } finally {
    app.dispose();
  }
});

test('prepares a bounded parallel group and retains copied key order and deletion artifacts', async () => {
  const cells = new Uint8Array(volume);
  cells[0] = 1;
  cells[1] = 2;
  const snapshot = snapshotOf([{ key: center, revision: 1, palette: ['wall', 'glass'], cells }]);
  const keys: ChunkKey[] = ['4,0,0', center, '3,0,0', '-2,0,0', '8,0,0'];
  const requested = keys.slice();
  const started: ChunkKey[] = [];
  const release: (() => void)[] = [];
  const service = createChunkSurfaceService(testWorkers(async payload => {
    started.push(payload.key);
    if (started.length <= 4) await new Promise<void>(resolve => { release.push(resolve); });
    return prepareChunkSurface(payload);
  }));
  const pending = service.prepare(snapshot, keys);
  assert.deepEqual(started, requested.slice(0, 4));
  keys.reverse();
  keys[0] = '9,9,9';
  for (const resolve of release.reverse()) resolve();
  const artifacts = await pending;
  assert.deepEqual(started, requested);
  assert.deepEqual(artifacts.map(artifact => artifact.key), requested);
  assert.ok(artifacts.every(artifact => artifact.worldRevision === worldRevision));
  const [removed, visible] = artifacts;
  assert.equal(removed.mesh, null);
  assert.deepEqual(removed.originMeters, [32, 0, 0]);
  assert.deepEqual(removed.voxelSize, [.25, .25, .25]);
  assert.deepEqual(removed.materialIds, []);
  assert.deepEqual(removed.collisionRegions, new Int32Array(0));
  assert.deepEqual(visible.materialIds, ['glass', 'wall']);
  assert.deepEqual(visible.mesh?.materialSlots.map(slot => slot.sourceKey), visible.materialIds);
  assert.deepEqual(Array.from(visible.collisionRegions), [0, 0, 0, 2, 1, 1]);
  assert.equal(cells.byteLength, volume);
});

test('a completely enclosed chunk still retains collision despite its empty render surface', async () => {
  const keys: ChunkKey[] = [center, '0,0,0', '2,0,0', '1,-1,0', '1,1,0', '1,0,-1', '1,0,1'];
  const records = keys.map(key => ({ key, revision: 1, palette: ['soil'], cells: new Uint8Array(volume).fill(1) }));
  const service = createChunkSurfaceService(testWorkers(async payload => prepareChunkSurface(payload)));
  const [artifact] = await service.prepare(snapshotOf(records), [center]);
  assert.equal(artifact.mesh, null);
  assert.deepEqual(artifact.materialIds, []);
  assert.deepEqual([...artifact.collisionRegions], [0, 0, 0, 32, 32, 32]);
});

test('fails before starting work for oversized, duplicate or noncanonical keys', async () => {
  const workers = testWorkers(async () => { assert.fail('Invalid batch reached the worker'); });
  const service = createChunkSurfaceService(workers);
  const snapshot = snapshotOf();
  await assert.rejects(service.prepare(snapshot, Array<ChunkKey>(maxChunkSurfaceKeys + 1).fill(center)), /exceeds 1792 keys/);
  await assert.rejects(service.prepare(snapshot, [center, center]), /duplicate keys/);
  await assert.rejects(service.prepare(snapshot, [center, '01,0,0']), /Invalid voxel chunk key/);
});

test('worker failure rejects the entire batch, preserves the error, and prevents additional groups', async () => {
  const failed: ChunkKey = '0,0,0';
  const error = new Error('worker fixture failure');
  const starts: ChunkKey[] = [];
  const service = createChunkSurfaceService(testWorkers(async payload => {
    starts.push(payload.key);
    if (payload.key === failed) throw error;
    return prepareChunkSurface(payload);
  }));
  const snapshot = snapshotOf();
  const requested: ChunkKey[] = [center, failed, '2,0,0', '3,0,0', '4,0,0'];
  await assert.rejects(service.prepare(snapshot, requested), failure => failure === error);
  assert.deepEqual(starts, requested.slice(0, 4));
  assert.equal((await service.prepare(snapshot, [center]))[0].key, center);
});

test('rejects a worker artifact from the wrong key or snapshot revision', async () => {
  const snapshot = snapshotOf();
  for (const wrong of [{ key: '2,0,0' }, { worldRevision: worldRevision - 1 }]) {
    const service = createChunkSurfaceService(testWorkers(async payload => ({
      ...prepareChunkSurface(payload), ...wrong,
    })));
    await assert.rejects(service.prepare(snapshot, [center]), /does not match its requested snapshot/);
  }
});
