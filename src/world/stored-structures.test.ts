import assert from 'node:assert/strict';
import test from 'node:test';
import type { WorldPatch } from '../contracts/command.ts';
import { ChunkPatchService } from '../contracts/services/chunk-patch.ts';
import { StoredStructureService } from '../contracts/services/stored-structures.ts';
import type { BrowserWorldState, CheckpointPlan, StoredStructureFill } from '../contracts/services/world.ts';
import { bootstrap, isStoredStructureSnapshot, measureStructureBoxes, validStoredStructureTransition } from '../kernel/index.ts';
import { module } from './index.ts';
import { storedStructures } from './internal/stored-structures.ts';

const initial: BrowserWorldState = { schemaVersion: 1, revision: 0, houses: [], lastHouseId: null, undo: [] };
const stone: StoredStructureFill = { type: 'fillBox', materialId: 'stone', aabb: { min: [-1, 0, 0], max: [1, 1, 1] } };
const overlapping: StoredStructureFill = { ...stone, materialId: 'clay' };

function patch(revision: number, ops: readonly StoredStructureFill[] = [stone]): WorldPatch {
  return { ops, touchedChunks: measureStructureBoxes(ops).touchedChunks, touchedEntities: [], dependencies: { worldRevision: revision } };
}

function accepted(before: BrowserWorldState, plan: CheckpointPlan | null) {
  assert.ok(plan?.ok);
  assert.ok(validStoredStructureTransition(before, plan.nextState, plan.receipt));
  return plan.nextState;
}

test('same durable order combines structure placement with legacy house append and undo', () => {
  const first = accepted(initial, storedStructures.planAdd(initial, patch(0)));
  assert.equal(first.structureState?.structures[0]?.id, 'structure-1');
  const afterBuild: BrowserWorldState = { ...first, revision: 2, undo: ['build fixture'] };
  const afterFloor: BrowserWorldState = { ...afterBuild, revision: 3, undo: [...afterBuild.undo, 'floor fixture'] };
  const afterDoor: BrowserWorldState = { ...afterFloor, revision: 4, undo: [...afterFloor.undo, 'door fixture'] };
  for (const [before, after] of [[first, afterBuild], [afterBuild, afterFloor], [afterFloor, afterDoor]] as const) {
    assert.ok(validStoredStructureTransition(before, after, { revision: after.revision }));
  }
  const second = accepted(afterDoor, storedStructures.planAdd(afterDoor, patch(4, [overlapping])));
  assert.deepEqual(second.structureState?.structures.map(row => row.houseUndoDepth), [0, 3]);
  assert.equal(validStoredStructureTransition(second, { ...second, revision: 6, undo: [] }, {
    type: 'undo', revision: 6,
  }), false);
  assert.equal(validStoredStructureTransition(second, { ...second, revision: 6, undo: ['replace', 'floor fixture', 'door fixture'] }, {
    revision: 6,
  }), false);

  const afterUndoB = accepted(second, storedStructures.planUndo(second));
  assert.deepEqual(afterUndoB.structureState, first.structureState);
  assert.equal(storedStructures.planUndo(afterUndoB), null);
  let state = afterUndoB;
  for (let count = 0; count < 3; count++) {
    const next: BrowserWorldState = { ...state, revision: state.revision + 1, undo: state.undo.slice(0, -1) };
    assert.ok(validStoredStructureTransition(state, next, { type: 'undo', revision: next.revision }));
    state = next;
  }
  const final = accepted(state, storedStructures.planUndo(state));
  assert.deepEqual(final, { ...initial, revision: 10 });
  assert.equal(Object.hasOwn(final, 'structureState'), false);
});

test('projects ordered, detached full-layer boxes into the existing publisher', async () => {
  const runtime = await bootstrap([module]);
  try {
    const durable = runtime.read(StoredStructureService);
    const first = accepted(initial, durable.planAdd(initial, patch(0)));
    const second = accepted(first, durable.planAdd(first, patch(1, [overlapping])));
    const projection = durable.projectPatch(second, 1);
    assert.ok(projection.ok && projection.patch);
    assert.equal(projection.patch.ops.length, 2);
    assert.deepEqual(projection.patch.touchedChunks, ['-1,0,0', '0,0,0']);
    assert.notEqual(projection.patch.ops[0], first.structureState?.structures[0]?.ops[0]);

    const emitter = runtime.read(ChunkPatchService).create({ worldRevision: 1, allowedMaterials: new Set(['stone', 'clay']) });
    const prepared = emitter.prepare(projection.patch);
    assert.ok(prepared.ok);
    const emitted = emitter.publish(prepared.prepared);
    assert.ok(emitted.ok);
    assert.equal(emitted.snapshot.worldRevision, second.revision);
    const left = emitted.snapshot.readChunk('-1,0,0')!;
    assert.equal(left.palette[left.cells[31]! - 1], 'clay');
    assert.equal(durable.projectPatch(initial, 0).ok, true);
  } finally {
    runtime.dispose();
  }
});

test('rejects stray fields, non-solid or stale patches, and unprojectable aggregate snapshots', () => {
  const normal = patch(0);
  const variants: WorldPatch[] = [
    { ...normal, touchedChunks: ['0,0,0'] },
    { ...normal, touchedChunks: ['0,0,0', '0,0,0'] },
    { ...normal, touchedEntities: ['entity'] },
    { ...normal, dependencies: { worldRevision: 0, selectionToken: 'unexpected' } },
    { ...normal, ops: [{ ...stone, materialId: null }] },
    { ...normal, ops: [{ ...stone, note: 'unexpected' } as StoredStructureFill] },
  ];
  for (const variant of variants) {
    const result = storedStructures.planAdd(initial, variant);
    assert.ok(!result.ok && result.reason === 'INVALID_INPUT');
  }
  const stale = storedStructures.planAdd(initial, patch(1));
  assert.ok(!stale.ok && stale.reason === 'CONFLICT');

  const cap: StoredStructureFill = { ...stone, aabb: { min: [0, 0, 0], max: [128, 64, 128] } };
  const boundary = accepted(initial, storedStructures.planAdd(initial, patch(0, [cap])));
  const overflowing = storedStructures.planAdd(boundary, patch(1));
  assert.ok(!overflowing.ok && overflowing.reason === 'RESOURCE_LIMIT');
  const structure = boundary.structureState!.structures[0]!;
  for (const change of [
    { ...boundary, structureState: { schemaVersion: 2, structures: [structure] } },
    { ...boundary, structureState: { schemaVersion: 1, structures: [] } },
    { ...boundary, structureState: { schemaVersion: 1, structures: [structure, structure] } },
    { ...boundary, structureState: { schemaVersion: 1, structures: [{ ...structure, houseUndoDepth: 1 }] } },
    { ...boundary, structureState: { schemaVersion: 1, structures: [{ ...structure, detail: 'unexpected' }] } },
  ]) assert.equal(isStoredStructureSnapshot(change), false);
});
