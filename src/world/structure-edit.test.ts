import assert from 'node:assert/strict';
import test from 'node:test';
import type { WorldPatch } from '../contracts/command.ts';
import type { StoredWorldEpisodePayload, StoredWorldEpisodeSnapshot } from '../contracts/index.ts';
import { StoredStructureService, type StoredStructureEditCandidate } from '../contracts/services/stored-structures.ts';
import { WorldEntityViewPublisher, WorldEntityViewService } from '../contracts/services/world-entities.ts';
import type { BrowserWorldState, CheckpointPlan, StoredStructure, StoredStructureFill } from '../contracts/services/world.ts';
import {
  bootstrap, createStoredWorldEpisodeRecorder, decodeWorldEditEpisode, isStoredStructureSnapshot, measureStructureBoxes,
  replayStoredWorldEpisode, validStoredStructureTransition,
} from '../kernel/index.ts';
import { module } from './index.ts';
import { storedStructures } from './internal/stored-structures.ts';

const initial: BrowserWorldState = { schemaVersion: 1, revision: 0, houses: [], lastHouseId: null, undo: [] };
const edge: StoredStructureFill = { type: 'fillBox', materialId: 'stone', aabb: { min: [-1, 0, -1], max: [2, 1, 0] } };
const side: StoredStructureFill = { type: 'fillBox', materialId: 'stone', aabb: { min: [-1, 0, 0], max: [0, 1, 2] } };
const marker: StoredStructureFill = { type: 'fillBox', materialId: 'clay', aabb: { min: [1, 0, -1], max: [3, 1, 0] } };

function patch(state: BrowserWorldState, ops: readonly StoredStructureFill[]): WorldPatch {
  return { ops, touchedChunks: measureStructureBoxes(ops).touchedChunks, touchedEntities: [],
    dependencies: { worldRevision: state.revision } };
}

function accepted(before: BrowserWorldState, plan: CheckpointPlan | null) {
  assert.ok(plan?.ok);
  assert.ok(validStoredStructureTransition(before, plan.nextState, plan.receipt));
  assert.equal(plan.nextState.revision, before.revision + 1);
  return plan.nextState;
}

function pose(state: BrowserWorldState): Extract<StoredStructureEditCandidate, { kind: 'pose' }> {
  const before = state.structureState!.structures[0]!;
  return {
    ok: true, kind: 'pose', expectedRevision: state.revision, before,
    after: { ...before, ops: [
      { ...edge, aabb: { min: [0, 0, -3], max: [1, 1, 0] } },
      { ...side, aabb: { min: [1, 0, -1], max: [3, 1, 0] } },
    ] }, quarterTurns: 1, pivotBeforeCells: [-1, 0, -1], pivotAfterCells: [0, 0, 0],
  };
}

function deletion(state: BrowserWorldState, target: StoredStructure): StoredStructureEditCandidate {
  return { ok: true, kind: 'delete', expectedRevision: state.revision, before: target, after: null };
}

test('one atomic move and positive quarter turn preserve ID, paint precedence and empty cells', async () => {
  const runtime = await bootstrap([module]);
  try {
    const service = runtime.read(StoredStructureService);
    assert.ok(service.readPose && service.planEdit);
    const one = accepted(initial, service.planAdd(initial, patch(initial, [edge, side])));
    const world = accepted(one, service.planAdd(one, patch(one, [marker])));
    assert.deepEqual(service.readPose(world, 'structure-1'), { pivotCells: [-1, 0, -1], yawQuarter: 0 });
    const edit = pose(world);
    const moved = accepted(world, service.planEdit(world, edit));
    assert.deepEqual(moved.structureState?.structures.map(entry => entry.id), ['structure-1', 'structure-2']);
    assert.deepEqual(service.readPose(moved, 'structure-1'), { pivotCells: [0, 0, 0], yawQuarter: 1 });
    assert.equal(world.structureState?.structures[0]?.pose, undefined);
    const layer = service.prepareLayer(moved, world);
    assert.ok(layer.ok && layer.snapshot);
    const chunk = layer.snapshot.readChunk('0,0,-1')!;
    const index = (x: number, z: number) => x + (32 + z) * 1024;
    assert.equal(chunk.palette[chunk.cells[index(0, -3)]! - 1], 'stone');
    assert.equal(chunk.palette[chunk.cells[index(1, -1)]! - 1], 'clay');
    assert.equal(chunk.cells[index(1, -2)], 0, 'compressed hole was filled by the transform');
    assert.deepEqual(accepted(moved, service.planUndo(moved)), { ...world, revision: 4 });
  } finally {
    runtime.dispose();
  }
});

test('delete, house undo, pose undo and creation undo follow one history across the level terrain', () => {
  const { planAdd, planEdit, planUndo, prepareLayer } = storedStructures;
  assert.ok(planEdit);
  const level = storedStructures.prepareLevelInitialState(initial, {
    id: 'edit-lab', revision: 1, schemaVersion: 1, title: 'Edit Lab', requires: [], rules: [], panels: [],
    spawn: { origin: [0, 1, 0], yawQuarter: 0 },
  }, patch(initial, [{ ...edge, materialId: 'grass', aabb: { min: [-1, -1, -1], max: [2, 0, 2] } }]));
  assert.ok(level.ok);
  const a = accepted(level.state, planAdd(level.state, patch(level.state, [edge, side])));
  const two = accepted(a, planAdd(a, patch(a, [marker])));
  const moved = accepted(two, planEdit(two, pose(two)));
  const house: BrowserWorldState = { ...moved, revision: 4, undo: ['fixture-house-edit'] };
  assert.ok(validStoredStructureTransition(moved, house, { revision: 4 }));
  const removed = accepted(house, planEdit(house, deletion(house, house.structureState!.structures[0]!)));
  assert.deepEqual(removed.structureState?.structures.map(entry => entry.id), ['structure-2']);
  assert.equal(validStoredStructureTransition(removed, { ...removed, undo: [], revision: 6 }, { type: 'undo', revision: 6 }), false);
  const restoreDelete = accepted(removed, planUndo(removed));
  assert.deepEqual(restoreDelete, { ...house, revision: 6 });
  assert.equal(planUndo(restoreDelete), null);
  const withoutHouse = { ...restoreDelete, revision: 7, undo: [] };
  assert.ok(validStoredStructureTransition(restoreDelete, withoutHouse, { type: 'undo', revision: 7 }));
  const restorePose = accepted(withoutHouse, planUndo(withoutHouse));
  assert.deepEqual(restorePose, { ...two, revision: 8 });
  const undoB = accepted(restorePose, planUndo(restorePose));
  const deletedLast = accepted(undoB, planEdit(undoB, deletion(undoB, undoB.structureState!.structures[0]!)));
  assert.deepEqual(deletedLast.structureState?.structures, []);
  assert.deepEqual(deletedLast.levelBase, level.state.levelBase);
  const terrain = prepareLayer(deletedLast, undoB);
  assert.ok(terrain.ok && terrain.snapshot);
  const origin = terrain.snapshot.readChunk('0,-1,0')!;
  assert.equal(origin.palette[origin.cells[31 * 32]! - 1], 'grass');
  const restoredLast = accepted(deletedLast, planUndo(deletedLast));
  assert.deepEqual(restoredLast, { ...a, revision: 11 });
  assert.deepEqual(accepted(restoredLast, planUndo(restoredLast)), { ...level.state, revision: 12 });
});

test('a cold candidate or a forged commit cannot substitute different geometry, pose, history or targets', () => {
  const { planAdd, planEdit } = storedStructures;
  assert.ok(planEdit);
  const world = accepted(initial, planAdd(initial, patch(initial, [edge, side])));
  const proposal = pose(world);
  assert.deepEqual(planEdit({ ...world, revision: 2 }, proposal), {
    ok: false, reason: 'CONFLICT', message: '世界已有新修改，请重新选择。',
  });
  for (const invalid of [
    { ...proposal, pivotBeforeCells: [1, 0, 0] as const },
    { ...proposal, after: { ...proposal.after, ops: proposal.after.ops.toReversed() } },
    { ...proposal, after: { ...proposal.after, ops: proposal.after.ops.map(op => ({ ...op, materialId: 'gold' })) } },
  ]) assert.equal(planEdit(world, invalid).ok, false);
  const removed = accepted(world, planEdit(world, deletion(world, proposal.before)));
  const missing = planEdit(removed, deletion(removed, proposal.before));
  assert.ok(!missing.ok && missing.reason === 'TARGET_GONE');
  const prepared = planEdit(world, proposal);
  assert.ok(prepared.ok);
  const after = prepared.nextState.structureState!;
  const inverse = after.edits![0]!;
  const bogus = { ...prepared.nextState, structureState: { ...after, edits: [{ ...inverse, before: {
    ...inverse.before, ops: inverse.before.ops.map(op => ({ ...op, materialId: 'gold' })),
  } }] } };
  assert.equal(isStoredStructureSnapshot(bogus), false);
  assert.equal(validStoredStructureTransition(world, bogus, prepared.receipt), false);
  assert.equal(validStoredStructureTransition(world, prepared.nextState, { revision: 2 }), false);
});

test('a subsequent inverse rotation uses the saved pivot and the undo payload budget fails closed', () => {
  const { planAdd, planEdit, planUndo, readPose } = storedStructures;
  assert.ok(planEdit && readPose);
  const first = accepted(initial, planAdd(initial, patch(initial, [edge, side])));
  const moved = accepted(first, planEdit(first, pose(first)));
  const before = moved.structureState!.structures[0]!;
  const after = first.structureState!.structures[0]!;
  const returned = accepted(moved, planEdit(moved, {
    ok: true, kind: 'pose', expectedRevision: moved.revision, before, after,
    quarterTurns: -1, pivotBeforeCells: [0, 0, 0], pivotAfterCells: [-1, 0, -1],
  }));
  assert.deepEqual(readPose(returned, before.id), { pivotCells: [-1, 0, -1], yawQuarter: 0 });
  assert.deepEqual(accepted(returned, planUndo(returned)), { ...moved, revision: 4 });

  let current = returned;
  for (let step = 0; step < 62; step++) {
    const entry = current.structureState!.structures[0]!;
    const from = entry.pose!.pivotCells;
    const shift = step % 2 === 0 ? 1 : -1;
    const next = planEdit(current, {
      ok: true, kind: 'pose', expectedRevision: current.revision, before: entry,
      pivotBeforeCells: from, pivotAfterCells: [from[0] + shift, from[1], from[2]], quarterTurns: 0,
      after: { id: entry.id, houseUndoDepth: entry.houseUndoDepth, ops: entry.ops.map(op => ({
        ...op, aabb: {
          min: [op.aabb.min[0] + shift, op.aabb.min[1], op.aabb.min[2]],
          max: [op.aabb.max[0] + shift, op.aabb.max[1], op.aabb.max[2]],
        },
      })) },
    });
    current = accepted(current, next);
  }
  const snapshot = structuredClone(current.structureState!);
  assert.equal(snapshot.edits?.length, 64);
  const over = planEdit(current, deletion(current, snapshot.structures[0]!));
  assert.ok(!over.ok && over.reason === 'RESOURCE_LIMIT');
  assert.deepEqual(current.structureState, snapshot);
  assert.ok(planUndo(current)?.ok);
});

test('authority archives reload a level after delete and replay two runs including undo', async () => {
  const { planAdd, planEdit, planUndo } = storedStructures;
  assert.ok(planEdit);
  const world = accepted(initial, planAdd(initial, patch(initial, [edge, side])));
  const deletePlan = planEdit(world, deletion(world, world.structureState!.structures[0]!));
  assert.ok(deletePlan.ok);
  const deleted = JSON.parse(JSON.stringify(deletePlan.nextState)) as BrowserWorldState;
  assert.ok(isStoredStructureSnapshot(deleted));
  const undo = planUndo(deleted);
  assert.ok(undo?.ok);
  assert.deepEqual(undo.nextState, { ...world, revision: 3 });

  const metadata = { candidateId: 'structure-edit-authority', seed: 43, tickRateHz: 60, firstTick: 1, endTick: 2 };
  const recorder = createStoredWorldEpisodeRecorder(metadata, { state: world,
    head: { slot: 'edit-lab', schemaVersion: 2, writerEpoch: 1, worldRevision: 1, checkpointId: null, logTail: 1, seed: 43 },
    checkpoints: [{ name: 'before', state: world }],
  });
  for (const [admittedTick, plan] of [[1, deletePlan], [2, undo]] as const) {
    recorder.recordCommit({ admittedTick, requestId: `request-${admittedTick}`, origin: 'test', result: {
      duplicate: false, state: plan.nextState, receipt: plan.receipt,
    } });
  }
  const blob = await recorder.finish({ schemaVersion: 1, discardedTicks: 0, discardedLookEvents: 0,
    samples: [1, 2].map(simTick => ({ simTick, buttons: 0, paused: false, look: [] })),
  });
  const archive = await decodeWorldEditEpisode<StoredWorldEpisodeSnapshot, StoredWorldEpisodePayload>(blob);
  assert.deepEqual(await replayStoredWorldEpisode(blob), archive.hashes);
  assert.deepEqual(await replayStoredWorldEpisode(blob), archive.hashes);
  assert.equal(new Set(archive.hashes.map(row => row.sha256)).size, 3);
});

test('a durable display name survives serialization, keeps stable geometry and is reversible', async () => {
  const runtime = await bootstrap([module]);
  try {
    const service = runtime.read(StoredStructureService);
    const publisher = runtime.read(WorldEntityViewPublisher);
    const reader = runtime.read(WorldEntityViewService);
    assert.ok(service.planRename);
    const created = accepted(initial, service.planAdd(initial, patch(initial, [edge, side])));
    const original = JSON.stringify(created);
    assert.equal(Object.hasOwn(created.structureState!.structures[0]!, 'name'), false);
    const renamed = accepted(created, service.planRename(created, {
      expectedRevision: 1, structureId: 'structure-1', name: '院内灯架 🏮',
    }));
    assert.equal(JSON.stringify(created), original);
    assert.deepEqual(service.prepareLayer(renamed, created), {
      ok: true, snapshot: null, changedChunkKeys: [], surfaceKeys: [],
    });
    const world = JSON.parse(JSON.stringify(renamed)) as BrowserWorldState;
    assert.ok(isStoredStructureSnapshot(world));
    const draft = publisher.prepare({ state: world, worldId: 'fixture', sessionEpoch: 1, worldRevision: 2, simTick: 0,
      observations: [{ ref: { entityId: 'structure-1' }, name: '旧场景显示名' }] });
    assert.ok(draft.ok && publisher.publish(draft.prepared, 1));
    assert.equal(reader.read()?.entities[0]?.name, '院内灯架 🏮');
    assert.equal(reader.read()?.entities[0]?.ref.entityId, 'structure-1');

    const reversed = accepted(world, service.planUndo(world));
    assert.equal(JSON.stringify({ ...reversed, revision: 1 }), original);
    assert.equal(service.planUndo(reversed)?.ok, true);
    const fallback = accepted(world, service.planRename(world, { expectedRevision: 2, structureId: 'structure-1', name: '结构 1' }));
    assert.equal(Object.hasOwn(fallback.structureState!.structures[0]!, 'name'), false);
    assert.deepEqual(accepted(fallback, service.planUndo(fallback)), { ...world, revision: 4 });
  } finally {
    runtime.dispose();
  }
});

test('rename cannot forge geometry or allow older pose and delete candidates to overwrite the stored name', () => {
  const { planAdd, planEdit, planRename, planUndo } = storedStructures;
  assert.ok(planEdit && planRename);
  const created = accepted(initial, planAdd(initial, patch(initial, [edge, side])));
  const request = { expectedRevision: 1, structureId: 'structure-1', name: '前门' } as const;
  for (const [input, reason] of [
    [{ ...request, expectedRevision: 0 }, 'CONFLICT'],
    [{ ...request, structureId: 'structure-2' as const }, 'TARGET_GONE'],
    [{ ...request, name: '  ' }, 'INVALID_INPUT'],
    [{ ...request, name: '新\n名称' }, 'INVALID_INPUT'],
    [{ ...request, name: '界'.repeat(81) }, 'INVALID_INPUT'],
    [{ ...request, name: '结构 1' }, 'NO_CHANGE'],
  ] as const) {
    const rejected = planRename(created, input);
    assert.ok(!rejected.ok && rejected.reason === reason);
  }
  const plan = planRename(created, request);
  assert.ok(plan.ok);
  const renamed = plan.nextState;
  const layer = renamed.structureState!;
  const changed = { ...renamed, structureState: { ...layer, structures: [{ ...layer.structures[0]!, ops: [marker] }] } };
  assert.equal(isStoredStructureSnapshot(changed), false);
  assert.equal(validStoredStructureTransition(created, changed, plan.receipt), false);

  const oldCandidate = { ...pose(created), expectedRevision: 2 };
  const moved = accepted(renamed, planEdit(renamed, oldCandidate));
  assert.equal(moved.structureState?.structures[0]?.name, '前门');
  const { name: _absentInClient, ...legacyTarget } = moved.structureState!.structures[0]!;
  const removed = accepted(moved, planEdit(moved, deletion(moved, legacyTarget)));
  const returned = accepted(removed, planUndo(removed));
  assert.deepEqual(returned, { ...moved, revision: 5 });
  const unposed = accepted(returned, planUndo(returned));
  assert.deepEqual(unposed, { ...renamed, revision: 6 });
  assert.deepEqual(accepted(unposed, planUndo(unposed)), { ...created, revision: 7 });
});
