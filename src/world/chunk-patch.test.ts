import assert from 'node:assert/strict';
import test from 'node:test';
import type { ChunkDiff, WorldOp, WorldPatch } from '../contracts/command.ts';
import type { ModuleDef } from '../contracts/kernel.ts';
import {
  ChunkPatchService, type ChunkPatchFailure, type ChunkPatchPublisher, type ChunkPatchSnapshot, type PreparedChunkPatch,
} from '../contracts/services/chunk-patch.ts';
import type { ChunkKey, ChunkRecord, MaterialId, Vec3 } from '../contracts/world.ts';
import { bootstrap, replayInputLog, type ReplayLog } from '../kernel/index.ts';
import { module as worldModule } from './index.ts';
import { chunkArea, chunkEdge, chunkVolume } from './internal/chunk-grid.ts';
import { createChunkPatchPublisher } from './internal/chunk-patch.ts';

const allowedMaterials = new Set(['clay', 'stone']);
type FillBox = Extract<WorldOp, { type: 'fillBox' }>;

function fill(min: Vec3, max: Vec3, materialId: MaterialId | null): FillBox {
  return { type: 'fillBox', aabb: { min, max }, materialId };
}

function patch(worldRevision: number, touchedChunks: readonly ChunkKey[], ...ops: readonly WorldOp[]): WorldPatch {
  return { ops, touchedChunks, touchedEntities: [], dependencies: { worldRevision } };
}

function prepared(publisher: ChunkPatchPublisher, input: WorldPatch): PreparedChunkPatch {
  const result = publisher.prepare(input);
  if (!result.ok) assert.fail(result.message);
  return result.prepared;
}

function publish(publisher: ChunkPatchPublisher, input: PreparedChunkPatch) {
  const result = publisher.publish(input);
  if (!result.ok) assert.fail(result.message);
  return result;
}

function rejects(result: { readonly ok: true } | ChunkPatchFailure, code: ChunkPatchFailure['code']) {
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.code, code);
}

function material(snapshot: ChunkPatchSnapshot, key: ChunkKey, x: number, y: number, z: number): MaterialId | null {
  const chunk = snapshot.readChunk(key);
  const cell = chunk?.cells[x + y * chunkEdge + z * chunkArea] ?? 0;
  return cell === 0 ? null : chunk!.palette[cell - 1]!;
}

function unpacked(diff: Exclude<ChunkDiff, { encoding: 'removed' }>) {
  if (diff.encoding === 'cells') return [...diff.cells];
  const cells: number[] = [];
  for (let pair = 0; pair < diff.runs.length; pair += 2) {
    for (let index = 0; index < diff.runs[pair]!; index++) cells.push(diff.runs[pair + 1]!);
  }
  return cells;
}

function checkDiff(diff: Exclude<ChunkDiff, { encoding: 'removed' }>, snapshot: ChunkPatchSnapshot) {
  const record = snapshot.readChunk(diff.key);
  assert.ok(record);
  const expected: number[] = [];
  for (let z = diff.bounds.min[2]; z < diff.bounds.max[2]; z++) {
    for (let y = diff.bounds.min[1]; y < diff.bounds.max[1]; y++) {
      for (let x = diff.bounds.min[0]; x < diff.bounds.max[0]; x++) {
        expected.push(record.cells[x + y * chunkEdge + z * chunkArea]!);
      }
    }
  }
  assert.deepEqual(unpacked(diff), expected);
}

test('registers the factory and publishes the prepared state only from the fixed admit phase', async () => {
  let publisher: ChunkPatchPublisher | undefined;
  let pending: PreparedChunkPatch | undefined;
  const host: ModuleDef = {
    id: 'test-host',
    requires: [ChunkPatchService],
    install(ctx) {
      const active = ctx.use(ChunkPatchService).create({ worldRevision: 8, allowedMaterials });
      publisher = active;
      ctx.schedule({
        id: 'test-publish', phase: 'admit',
        run() {
          if (pending) publish(active, pending);
        },
      });
    },
  };
  const runtime = await bootstrap([host, worldModule]);
  assert.ok(publisher);
  pending = prepared(publisher, patch(8, ['0,0,0'], fill([0, 0, 0], [2, 2, 2], 'stone')));
  assert.equal(publisher.snapshot().worldRevision, 8);
  runtime.stepTo(1);
  assert.equal(publisher.snapshot().worldRevision, 9);
  assert.equal(material(publisher.snapshot(), '0,0,0', 1, 1, 1), 'stone');
  runtime.dispose();
});

test('negative half-open bounds, overlapping fills, compressed diffs, and old buffers stay consistent', () => {
  const inputCells = Buffer.alloc(chunkVolume);
  inputCells[31] = 1;
  const inputPalette = ['clay'];
  const initial: ChunkRecord[] = [
    { key: '-1,0,0', revision: 2, palette: inputPalette, cells: inputCells },
    { key: '1,0,0', revision: 1, palette: ['stone'], cells: new Uint8Array(chunkVolume).fill(1) },
  ];
  const publisher = createChunkPatchPublisher({ worldRevision: 3, chunks: initial, allowedMaterials });
  const before = publisher.snapshot();
  inputCells[31] = 0;
  inputPalette[0] = 'stone';
  const oldRead = before.readChunk('-1,0,0')!;
  oldRead.cells[31] = 0;
  assert.equal(material(before, '-1,0,0', 31, 0, 0), 'clay');

  const ops = [
    fill([-33, 0, 0], [2, 2, 2], 'stone'),
    fill([-1, 1, 0], [1, 2, 2], 'clay'),
    fill([-33, 0, 0], [-32, 1, 1], null),
  ] as const;
  const queued = prepared(publisher, patch(3, ['0,0,0', '-2,0,0', '-1,0,0'], ...ops));
  assert.equal(publisher.snapshot(), before);
  const result = publish(publisher, queued);
  const after = publisher.snapshot();
  assert.equal(after, result.snapshot);
  assert.equal(after.worldRevision, 4);
  assert.deepEqual(after.chunkKeys(), ['-1,0,0', '-2,0,0', '0,0,0', '1,0,0']);
  assert.deepEqual(result.chunkDiffs.map(diff => [diff.key, diff.previousRevision, diff.revision]),
    [['-1,0,0', 2, 4], ['-2,0,0', null, 4], ['0,0,0', null, 4]]);
  assert.equal(material(after, '-2,0,0', 31, 0, 0), null);
  assert.equal(material(after, '-2,0,0', 31, 1, 0), 'stone');
  assert.equal(material(after, '-1,0,0', 31, 0, 0), 'stone');
  assert.equal(material(after, '-1,0,0', 31, 1, 0), 'clay');
  assert.equal(material(after, '0,0,0', 0, 1, 1), 'clay');
  assert.equal(material(after, '0,0,0', 1, 1, 1), 'stone');
  assert.equal(material(after, '0,0,0', 2, 1, 1), null);
  assert.equal(material(before, '-1,0,0', 31, 0, 0), 'clay');
  assert.equal(before.readChunk('0,0,0'), undefined);
  assert.deepEqual(after.readChunk('1,0,0'), before.readChunk('1,0,0'));

  for (const diff of result.chunkDiffs) {
    assert.notEqual(diff.encoding, 'removed');
    if (diff.encoding !== 'removed') checkDiff(diff, after);
  }
  const compact = result.chunkDiffs.find(diff => diff.encoding === 'runs');
  assert.ok(compact?.encoding === 'runs');
  compact.runs[1] = 0;
  assert.equal(material(after, '-1,0,0', 1, 1, 1), 'stone');

  const small = result.chunkDiffs.find(diff => diff.encoding === 'cells');
  assert.ok(small?.encoding === 'cells');
  small.cells.fill(0);
  assert.equal(material(after, '-2,0,0', 31, 1, 0), 'stone');
});

test('cold inspection reads the next snapshot and the changed keys without exposing authority', () => {
  const seed = new Uint8Array(chunkVolume);
  seed[0] = 1;
  const publisher = createChunkPatchPublisher({
    worldRevision: 7, allowedMaterials,
    chunks: [
      { key: '0,0,0', revision: 6, palette: ['stone'], cells: seed },
      { key: '1,0,0', revision: 6, palette: ['clay'], cells: seed },
    ],
  });
  const initial = publisher.snapshot();
  const handle = prepared(publisher, patch(7, ['1,0,0', '0,0,0', '-1,0,0'],
    fill([32, 0, 0], [33, 1, 1], 'clay'),
    fill([0, 0, 0], [1, 1, 1], null),
    fill([-1, 0, 0], [0, 1, 1], 'stone'),
  ));
  const inspected = publisher.inspectPrepared(handle);
  assert.ok(inspected.ok);
  assert.equal(inspected.snapshot.worldRevision, 8);
  assert.deepEqual(inspected.changedChunkKeys, ['-1,0,0', '0,0,0']);
  assert.ok(Object.isFrozen(inspected.changedChunkKeys));
  assert.deepEqual(inspected.snapshot.chunkKeys(), ['-1,0,0', '1,0,0']);
  assert.equal(inspected.snapshot.readChunk('0,0,0'), undefined);
  assert.equal(material(inspected.snapshot, '-1,0,0', 31, 0, 0), 'stone');
  assert.equal(publisher.snapshot(), initial);
  assert.equal(initial.readChunk('-1,0,0'), undefined);
  assert.equal(material(initial, '0,0,0', 0, 0, 0), 'stone');

  const visible = inspected.snapshot.readChunk('-1,0,0')!;
  const clone = structuredClone(visible);
  visible.cells[31] = 0;
  clone.cells[31] = 0;
  const transfer = inspected.snapshot.readChunk('1,0,0')!;
  structuredClone(transfer, { transfer: [transfer.cells.buffer as ArrayBuffer] });
  assert.equal(publisher.inspectPrepared(handle), inspected);
  const published = publish(publisher, handle);
  assert.equal(material(published.snapshot, '-1,0,0', 31, 0, 0), 'stone');
  assert.equal(material(published.snapshot, '1,0,0', 0, 0, 0), 'clay');
  assert.equal(material(initial, '1,0,0', 0, 0, 0), 'clay');
  assert.deepEqual(published.chunkDiffs.map(diff => diff.key), inspected.changedChunkKeys);
  rejects(publisher.inspectPrepared(handle), 'PUBLISH_REJECTED');
  rejects(publisher.cancel(handle), 'PUBLISH_REJECTED');
});

test('foreign, cloned, cancelled and stale prepared handles fail closed', () => {
  const initial = { worldRevision: 9, allowedMaterials };
  const publisher = createChunkPatchPublisher(initial);
  const other = createChunkPatchPublisher(initial);
  const input = patch(9, ['0,0,0'], fill([0, 0, 0], [1, 1, 1], 'stone'));
  const candidate = prepared(publisher, input);
  const stale = prepared(publisher, input);
  const active = prepared(publisher, input);
  const original = publisher.snapshot();
  const peek = publisher.inspectPrepared(candidate);
  assert.ok(peek.ok);
  rejects(other.inspectPrepared(candidate), 'PUBLISH_REJECTED');
  rejects(other.cancel(candidate), 'PUBLISH_REJECTED');
  rejects(publisher.inspectPrepared(structuredClone(candidate)), 'PUBLISH_REJECTED');
  assert.equal(publisher.inspectPrepared(candidate), peek);
  assert.deepEqual(publisher.cancel(candidate), { ok: true });
  rejects(publisher.inspectPrepared(candidate), 'PUBLISH_REJECTED');
  rejects(publisher.publish(candidate), 'PUBLISH_REJECTED');
  rejects(publisher.cancel(candidate), 'PUBLISH_REJECTED');
  assert.equal(publisher.snapshot(), original);
  assert.equal(publisher.snapshot().readChunk('0,0,0'), undefined);

  const committed = publish(publisher, active).snapshot;
  rejects(publisher.inspectPrepared(stale), 'CONFLICT');
  rejects(publisher.cancel(stale), 'CONFLICT');
  rejects(publisher.publish(stale), 'CONFLICT');
  assert.equal(publisher.snapshot(), committed);
});

test('rejects foreign, stale or spent handles and invalid or over-budget patches without partial writes', () => {
  const initial: ChunkRecord = { key: '0,0,0', revision: 2, palette: ['clay'], cells: new Uint8Array(chunkVolume).fill(1) };
  const publisher = createChunkPatchPublisher({ worldRevision: 5, allowedMaterials, chunks: [initial] });
  const unrelated = createChunkPatchPublisher({ worldRevision: 5, allowedMaterials, chunks: [initial] });
  const before = publisher.snapshot();
  const first = fill([0, 0, 0], [1, 1, 1], 'stone');
  const second = fill([32, 0, 0], [33, 1, 1], 'clay');
  const valid = patch(5, ['0,0,0', '1,0,0'], first, second);
  const malformed = [
    { ...valid, dependencies: {} },
    { ...valid, dependencies: { worldRevision: 5, chunkRevision: { '2,0,0': 2 } } },
    { ...valid, touchedChunks: ['0,0,0'] },
    { ...valid, touchedChunks: ['0,0,0', '1,0,0', '2,0,0'] },
    { ...valid, touchedChunks: ['0,0,0', '0,0,0'] },
    { ...valid, touchedChunks: ['0,-0,0', '1,0,0'] },
    patch(5, ['0,0,0', '1,0,0'], first, { ...second, materialId: 'unlisted' }),
    patch(5, ['0,0,0', '1,0,0'], first, fill([32.5, 0, 0], [33, 1, 1], 'clay')),
    patch(5, ['0,0,0', '1,0,0'], first, fill([32, 0, 0], [32, 1, 1], 'clay')),
    patch(5, ['0,0,0'], first, { type: 'setCells', cells: [] }),
  ] satisfies readonly WorldPatch[];
  for (const input of malformed) {
    rejects(publisher.prepare(input), 'INVALID_INPUT');
    assert.equal(publisher.snapshot(), before);
  }
  rejects(publisher.prepare({ ...valid, dependencies: { worldRevision: 5, chunkRevision: { '0,0,0': 2, '1,0,0': 0 } } }), 'CONFLICT');
  rejects(publisher.prepare({ ...valid, dependencies: { worldRevision: 5, chunkRevision: { '0,0,0': 1 } } }), 'CONFLICT');
  rejects(publisher.prepare({ ...valid, dependencies: { worldRevision: 4 } }), 'CONFLICT');
  rejects(publisher.prepare(patch(5, ['0,0,0'], first, fill([-2048, 0, 0], [2048, 32, 32], 'clay'))), 'RESOURCE_LIMIT');
  rejects(publisher.prepare(patch(5, ['0,0,0'], ...Array<WorldOp>(257).fill(first))), 'RESOURCE_LIMIT');
  rejects(publisher.prepare(patch(5, ['0,0,0'], fill([-8192, 0, 0], [32, 1, 1], 'clay'))), 'RESOURCE_LIMIT');
  assert.equal(publisher.snapshot(), before);
  assert.equal(material(before, '0,0,0', 0, 0, 0), 'clay');
  assert.equal(before.readChunk('1,0,0'), undefined);

  const firstHandle = prepared(publisher, valid);
  const secondHandle = prepared(publisher, valid);
  rejects(unrelated.publish(firstHandle), 'PUBLISH_REJECTED');
  rejects(publisher.publish({ ...firstHandle }), 'PUBLISH_REJECTED');
  assert.equal(publisher.snapshot(), before);
  const success = publish(publisher, firstHandle);
  assert.equal(success.snapshot.worldRevision, 6);
  assert.equal(material(success.snapshot, '0,0,0', 0, 0, 0), 'stone');
  assert.equal(material(success.snapshot, '1,0,0', 0, 0, 0), 'clay');
  rejects(publisher.publish(firstHandle), 'PUBLISH_REJECTED');
  rejects(publisher.publish(secondHandle), 'CONFLICT');
  assert.equal(publisher.snapshot(), success.snapshot);
});

test('keeps net no-op chunk versions and never reuses a deleted revision', () => {
  const publisher = createChunkPatchPublisher({ worldRevision: 0, allowedMaterials });
  const stone = fill([0, 0, 0], [1, 1, 1], 'stone');
  const erase = fill([0, 0, 0], [1, 1, 1], null);
  const first = publish(publisher, prepared(publisher, patch(0, ['0,0,0'], stone)));
  const noOp = publish(publisher, prepared(publisher, patch(1, ['0,0,0'], erase, stone)));
  assert.deepEqual(noOp.chunkDiffs, []);
  assert.equal(noOp.snapshot.worldRevision, 2);
  assert.equal(noOp.snapshot.readChunk('0,0,0')?.revision, 1);
  const removed = publish(publisher, prepared(publisher, patch(2, ['0,0,0'], erase)));
  assert.deepEqual(removed.chunkDiffs, [{
    key: '0,0,0', previousRevision: 1, revision: null, encoding: 'removed',
    bounds: { min: [0, 0, 0], max: [1, 1, 1] },
  }]);
  assert.deepEqual(removed.snapshot.chunkKeys(), []);
  const restored = publish(publisher, prepared(publisher, patch(3, ['0,0,0'], stone)));
  assert.equal(restored.snapshot.readChunk('0,0,0')?.revision, 4);
  assert.equal(first.snapshot.readChunk('0,0,0')?.revision, 1);
});

test('upgrades 8-bit palette indices without corrupting prior occupied cells', () => {
  const palette = Array.from({ length: 255 }, (_, i) => `material-${i + 1}`);
  const cells = new Uint8Array(chunkVolume);
  cells[0] = 255;
  const publisher = createChunkPatchPublisher({
    worldRevision: 6, allowedMaterials,
    chunks: [{ key: '0,0,0', revision: 6, cells, palette }],
  });
  const result = publish(publisher, prepared(publisher, patch(6, ['0,0,0'], fill([1, 0, 0], [2, 1, 1], 'stone'))));
  const record = result.snapshot.readChunk('0,0,0')!;
  assert.ok(record.cells instanceof Uint16Array);
  assert.equal(record.cells[1], 256);
  assert.equal(record.palette[254], 'material-255');
  assert.equal(record.palette[255], 'stone');
});

test('reclaims saturated palette space while preserving existing cell materials', () => {
  const palette = Array.from({ length: chunkVolume }, (_, i) => `material-${i + 1}`);
  const cells = new Uint16Array(chunkVolume);
  cells[0] = chunkVolume;
  cells[1] = chunkVolume - 1;
  const publisher = createChunkPatchPublisher({
    worldRevision: 6, allowedMaterials,
    chunks: [{ key: '0,0,0', revision: 6, cells, palette }],
  });
  const result = publish(publisher, prepared(publisher, patch(6, ['0,0,0'], fill([1, 0, 0], [2, 1, 1], 'stone'))));
  const record = result.snapshot.readChunk('0,0,0')!;
  assert.ok(record.cells instanceof Uint8Array);
  assert.deepEqual(record.palette, [`material-${chunkVolume}`, 'stone']);
  assert.equal(material(result.snapshot, '0,0,0', 0, 0, 0), `material-${chunkVolume}`);
  const diff = result.chunkDiffs[0];
  assert.ok(diff && diff.encoding !== 'removed');
  checkDiff(diff, result.snapshot);
  assert.deepEqual(diff.bounds, { min: [1, 0, 0], max: [2, 1, 1] });
});

test('independent fixed-step replays agree at every tick and detect the first changed patch', async () => {
  const changed = fill([-1, 0, 0], [1, 1, 1], 'clay');
  const keys = ['-1,0,0', '0,0,0'] as const;
  const log: ReplayLog<null, WorldPatch> = {
    schemaVersion: 1, seed: 76, tickRateHz: 60, initialState: null, endTick: 5,
    inputs: [
      { simTick: 1, input: patch(0, keys, fill([-2, 0, 0], [2, 1, 1], 'stone')) },
      { simTick: 3, input: patch(1, keys, changed) },
      { simTick: 3, input: patch(2, ['0,0,0'], fill([1, 0, 0], [2, 1, 1], null)) },
    ],
  };
  function hashes(source: ReplayLog<null, WorldPatch>) {
    return replayInputLog(source, () => {
      const publisher = createChunkPatchPublisher({ worldRevision: 0, allowedMaterials });
      return {
        advance(_step, inputs) {
          for (const input of inputs) publish(publisher, prepared(publisher, input));
        },
        projectState() {
          const state = publisher.snapshot();
          return {
            revision: state.worldRevision,
            chunks: state.chunkKeys().map(key => {
              const chunk = state.readChunk(key)!;
              return { key, revision: chunk.revision, palette: chunk.palette, cells: chunk.cells.join(',') };
            }),
          };
        },
      };
    });
  }

  const online = await hashes(log);
  const replay = await hashes(log);
  assert.equal(online.length, 6);
  assert.deepEqual(replay, online);
  const altered = await hashes({
    ...log,
    inputs: log.inputs.map((row, i) => i === 1
      ? { ...row, input: patch(1, keys, { ...changed, materialId: null }) }
      : row),
  });
  assert.equal(altered.find((row, index) => row.sha256 !== online[index]?.sha256)?.simTick, 3);
});
