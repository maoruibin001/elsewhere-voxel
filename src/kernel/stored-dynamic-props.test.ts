import assert from 'node:assert/strict';
import test from 'node:test';
import type { BrowserWorldState, DynamicPropsArchive, StoredStructure } from '../contracts/services/world.ts';
import { carryForwardDynamicPropsArchive, normalizeStoredDynamicPropsArchive } from './stored-dynamic-props.ts';

function makeCrate(id: `structure-${number}`, minZ = 8): StoredStructure {
  return {
    id,
    houseUndoDepth: 0,
    name: '小木箱',
    mobility: 'pushable',
    massKg: 18,
    ops: [{ type: 'fillBox', aabb: { min: [0, 0, minZ], max: [3, 3, minZ + 3] }, materialId: 'wood' }],
  };
}

function makeWorld(revision: number, structures: readonly StoredStructure[]): BrowserWorldState {
  return {
    schemaVersion: 1,
    revision,
    houses: [],
    lastHouseId: null,
    undo: [],
    ...(structures.length ? { structureState: { schemaVersion: 1, structures } } : {}),
  };
}

test('normalizeStoredDynamicPropsArchive validates schema, revision, opsKey, and quaternion', () => {
  const crate = makeCrate('structure-1');
  const world = makeWorld(1, [crate]);
  const valid: DynamicPropsArchive = {
    schemaVersion: 1,
    worldRevision: 1,
    props: [{
      id: 'structure-1',
      opsKey: JSON.stringify(crate.ops),
      position: [0.375, 0.375, 0.95],
      rotation: [0, 0, 0, 1],
    }],
  };
  const normalized = normalizeStoredDynamicPropsArchive(valid, world);
  assert.deepEqual(normalized, valid);

  // Reject revision mismatch
  assert.equal(normalizeStoredDynamicPropsArchive({ ...valid, worldRevision: 2 }, world), null);

  // Reject stale opsKey (e.g. structure was edited)
  assert.equal(normalizeStoredDynamicPropsArchive({
    ...valid,
    props: [{ ...valid.props[0]!, opsKey: '[]' }],
  }, world), null);

  // Reject non-unit quaternion
  assert.equal(normalizeStoredDynamicPropsArchive({
    ...valid,
    props: [{ ...valid.props[0]!, rotation: [0, 0, 0, 0] }],
  }, world), null);
});

test('carryForwardDynamicPropsArchive preserves unchanged props and prunes undone or edited props', () => {
  const crate1 = makeCrate('structure-1', 8);
  const crate2 = makeCrate('structure-2', 14);
  const archive: DynamicPropsArchive = {
    schemaVersion: 1,
    worldRevision: 2,
    props: [
      { id: 'structure-1', opsKey: JSON.stringify(crate1.ops), position: [0.375, 0.375, 0.25], rotation: [0, 0, 0, 1] },
      { id: 'structure-2', opsKey: JSON.stringify(crate2.ops), position: [0.375, 0.375, 2.85], rotation: [0, 0, 0, 1] },
    ],
  };

  // Unrelated world revision bump (e.g. house added): both crates keep settled poses at new revision
  const afterHouse = makeWorld(3, [crate1, crate2]);
  const carried = carryForwardDynamicPropsArchive(archive, afterHouse);
  assert.equal(carried?.worldRevision, 3);
  assert.equal(carried?.props.length, 2);
  assert.deepEqual(carried?.props[0]?.position, [0.375, 0.375, 0.25]);

  // Undo structure-2: only structure-1 remains
  const afterUndo = makeWorld(4, [crate1]);
  const pruned = carryForwardDynamicPropsArchive(carried, afterUndo);
  assert.equal(pruned?.worldRevision, 4);
  assert.equal(pruned?.props.length, 1);
  assert.equal(pruned?.props[0]?.id, 'structure-1');

  // Edit structure-1 ops: old dynamic pose is invalidated and pruned
  const editedCrate1 = makeCrate('structure-1', 20);
  const afterEdit = makeWorld(5, [editedCrate1]);
  assert.equal(carryForwardDynamicPropsArchive(pruned, afterEdit), undefined);
});
