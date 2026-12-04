import assert from 'node:assert/strict';
import test from 'node:test';
import type { WorldPatch } from '../contracts/command.ts';
import type { StoredWorldEpisodePayload, StoredWorldEpisodeSnapshot } from '../contracts/index.ts';
import type { LevelCatalogEntry } from '../contracts/services/levels.ts';
import type { PlayerInputLog } from '../contracts/services/player-input.ts';
import { StoredStructureService } from '../contracts/services/stored-structures.ts';
import type { AuthoritativeReplayBase, BrowserWorldState, StoredLevelBase } from '../contracts/services/world.ts';
import {
  bootstrap, createStoredWorldEpisodeRecorder, decodeWorldEditEpisode, encodeWorldEditEpisode, isStoredStructureSnapshot,
  replayStoredWorldEpisode, validStoredStructureTransition,
} from '../kernel/index.ts';
import { module } from './index.ts';
import { storedStructures } from './internal/stored-structures.ts';

const initial: BrowserWorldState = { schemaVersion: 1, revision: 0, houses: [], lastHouseId: null, undo: [] };
const level: LevelCatalogEntry = {
  id: 'ridge-lab', revision: 3, schemaVersion: 1, title: 'Ridge Lab', requires: [], rules: [], panels: [],
  spawn: { origin: [2.5, 1.5, -3], yawQuarter: 3 },
};
const terrain: WorldPatch = {
  ops: [
    { type: 'fillBox', materialId: 'stone', aabb: { min: [-1, 0, 0], max: [2, 1, 1] } },
    { type: 'fillBox', materialId: null, aabb: { min: [1, 0, 0], max: [2, 1, 1] } },
  ],
  touchedChunks: ['-1,0,0', '0,0,0'], touchedEntities: [], dependencies: { worldRevision: 0 },
};
const edit: WorldPatch = {
  ops: [{ type: 'fillBox', materialId: 'clay', aabb: { min: [-1, 0, 0], max: [0, 1, 1] } }],
  touchedChunks: ['-1,0,0'], touchedEntities: [], dependencies: { worldRevision: 0 },
};

function newLevel(patch: WorldPatch | null = terrain) {
  const result = storedStructures.prepareLevelInitialState(initial, level, patch);
  assert.ok(result.ok);
  assert.ok(result.state.levelBase);
  return { ...result.state, levelBase: result.state.levelBase };
}

test('the public service creates detached revision-zero terrain and rasterizes ordered fills and air', async () => {
  const runtime = await bootstrap([module]);
  try {
    const structures = runtime.read(StoredStructureService);
    const source = structuredClone(terrain);
    const result = structures.prepareLevelInitialState(initial, level, source);
    assert.ok(result.ok && result.state.levelBase);
    assert.notEqual(result.state.levelBase.ops[0], source.ops[0]);
    assert.notEqual(result.state.levelBase.spawn.origin, level.spawn.origin);
    assert.deepEqual(result.state, { ...initial, levelBase: {
      schemaVersion: 1, id: level.id, revision: 3, spawn: level.spawn, ops: terrain.ops,
    } });
    assert.equal(structures.planUndo(result.state), null);
    const projected = structures.prepareLayer(result.state);
    assert.ok(projected.ok && projected.snapshot);
    assert.equal(projected.snapshot.worldRevision, 0);
    assert.deepEqual(projected.changedChunkKeys, ['-1,0,0', '0,0,0']);
    const left = projected.snapshot.readChunk('-1,0,0')!;
    const right = projected.snapshot.readChunk('0,0,0')!;
    assert.equal(left.revision, 0);
    assert.equal(right.revision, 0);
    assert.equal(left.palette[left.cells[31]! - 1], 'stone');
    assert.equal(right.cells[1], 0);
    left.cells[31] = 0;
    assert.equal(projected.snapshot.readChunk('-1,0,0')!.cells[31], 1);
    assert.deepEqual(structures.prepareLayer(newLevel(null)), {
      ok: true, snapshot: null, changedChunkKeys: [], surfaceKeys: [],
    });
  } finally {
    runtime.dispose();
  }
});

test('a player overlay followed by undo preserves the base and neighboring surfaces', () => {
  const base = newLevel();
  const build = storedStructures.planAdd(base, edit);
  assert.ok(build.ok);
  assert.equal(build.nextState.revision, 1);
  assert.equal(build.receipt.structureId, 'structure-1');
  assert.ok(validStoredStructureTransition(base, build.nextState, build.receipt));
  const built = storedStructures.prepareLayer(build.nextState, base);
  assert.ok(built.ok && built.snapshot);
  assert.deepEqual(built.changedChunkKeys, ['-1,0,0']);
  assert.deepEqual(built.surfaceKeys, ['-1,0,0', '0,0,0']);
  const covered = built.snapshot.readChunk('-1,0,0')!;
  assert.equal(covered.palette[covered.cells[31]! - 1], 'clay');

  const undo = storedStructures.planUndo(build.nextState);
  assert.ok(undo?.ok);
  assert.ok(validStoredStructureTransition(build.nextState, undo.nextState, undo.receipt));
  assert.deepEqual(undo.nextState, { ...base, revision: 2 });
  const restored = storedStructures.prepareLayer(undo.nextState, build.nextState);
  assert.ok(restored.ok && restored.snapshot);
  assert.equal(restored.snapshot.worldRevision, 2);
  const after = restored.snapshot.readChunk('-1,0,0')!;
  assert.equal(after.palette[after.cells[31]! - 1], 'stone');
  assert.equal(storedStructures.planUndo(undo.nextState), null);
  assert.equal(validStoredStructureTransition(base, { ...initial, revision: 1 }, { revision: 1 }), false);
});

test('rejects wrong revision, touched roster, spawn, unstable metadata and combined over-budget terrain', () => {
  const invalid = [
    storedStructures.prepareLevelInitialState({ ...initial, revision: 1 }, level, terrain),
    storedStructures.prepareLevelInitialState(initial, level, { ...terrain, dependencies: { worldRevision: 1 } }),
    storedStructures.prepareLevelInitialState(initial, level, { ...terrain, touchedChunks: ['0,0,0'] }),
    storedStructures.prepareLevelInitialState(initial, { ...level, spawn: { ...level.spawn, origin: [0, Infinity, 0] } }, terrain),
    storedStructures.prepareLevelInitialState(initial, level, { ...terrain, ops: [{ type: 'setCells', cells: [] }] }),
  ];
  for (const result of invalid) assert.ok(!result.ok && result.reason === 'INVALID_INPUT');
  const base = newLevel();
  const badBase = { ...base.levelBase, extraKey: null };
  assert.equal(isStoredStructureSnapshot({ ...base, levelBase: badBase }), false);
  const prototype = Object.create(base.levelBase) as StoredLevelBase;
  assert.equal(isStoredStructureSnapshot({ ...base, levelBase: prototype }), false);

  const cover = terrain.ops[0]!;
  const cap = { ...terrain, ops: Array.from({ length: 256 }, () => cover) };
  const bounded = newLevel(cap);
  const excess = storedStructures.planAdd(bounded, edit);
  assert.ok(!excess.ok && excess.reason === 'RESOURCE_LIMIT');
  assert.equal(storedStructures.planUndo(bounded), null);
});

test('stored episodes preserve checkpoints and verify that level identity, spawn and terrain affect tick hashes', async () => {
  const state = newLevel();
  const metadata = { candidateId: 'C-level-base', seed: 81, tickRateHz: 60, firstTick: 1, endTick: 2 };
  const input: PlayerInputLog = {
    schemaVersion: 1, discardedTicks: 0, discardedLookEvents: 0,
    samples: [1, 2].map(simTick => ({ simTick, buttons: 0, paused: false, look: [] })),
  };
  const base: AuthoritativeReplayBase = {
    state,
    head: { slot: 'level:ridge-lab@3:a', schemaVersion: 2, writerEpoch: 1, worldRevision: 0,
      checkpointId: null, logTail: 0, seed: metadata.seed },
    checkpoints: [{ name: 'original', state }],
  };
  const build = storedStructures.planAdd(state, edit);
  assert.ok(build.ok);
  const recorder = createStoredWorldEpisodeRecorder(metadata, base);
  assert.throws(() => recorder.recordCommit({ admittedTick: 1, requestId: 'wrong-level', origin: 'test', result: {
    duplicate: false, state: { ...initial, revision: 1 }, receipt: { revision: 1 },
  } }), /immutable level base/);
  recorder.recordCommit({ admittedTick: 2, requestId: 'build', origin: 'test', result: {
    duplicate: false, state: build.nextState, receipt: build.receipt,
  } });
  const blob = await recorder.finish(input);
  const archive = await decodeWorldEditEpisode<StoredWorldEpisodeSnapshot, StoredWorldEpisodePayload>(blob);
  assert.deepEqual(archive.initialState.checkpoints[0]?.state.levelBase, state.levelBase);
  assert.deepEqual(await replayStoredWorldEpisode(blob), archive.hashes);
  assert.deepEqual(await replayStoredWorldEpisode(blob), archive.hashes);
  assert.throws(() => createStoredWorldEpisodeRecorder(metadata, { ...base, checkpoints: [{ name: 'foreign', state: initial }] }),
    /Invalid or duplicate checkpoint/);

  for (const levelBase of [
    { ...state.levelBase, id: 'other-ridge' }, { ...state.levelBase, revision: 4 },
    { ...state.levelBase, spawn: { ...level.spawn, yawQuarter: 1 as const } },
    { ...state.levelBase, ops: state.levelBase.ops.slice(0, 1) },
  ]) {
    const changed = { ...initial, levelBase };
    const tampered = encodeWorldEditEpisode({ ...archive, initialState: {
      world: changed, checkpoints: [{ name: 'original', state: changed }],
    } });
    await assert.rejects(replayStoredWorldEpisode(tampered), /World projection hash mismatch at tick 0/);
  }
});
