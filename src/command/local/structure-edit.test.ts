import assert from 'node:assert/strict';
import test from 'node:test';
import type { BrowserWorldState, StoredStructure, StoredStructureFill } from '../../contracts/services/world.ts';
import type { Vec3 } from '../../contracts/world.ts';
import { prepareStructureEdit } from './internal/structure-edit.ts';

function fill(min: Vec3, max: Vec3, materialId = 'stone'): StoredStructureFill {
  return { type: 'fillBox', materialId, aabb: { min, max } };
}

function structure(creationRevision: number, ...ops: StoredStructureFill[]): StoredStructure {
  return { id: `structure-${creationRevision}`, houseUndoDepth: 0, ops };
}

function world(...structures: StoredStructure[]): BrowserWorldState {
  return { schemaVersion: 1, revision: 8, houses: [], lastHouseId: null, undo: [],
    structureState: { schemaVersion: 1, structures } };
}

const pose = {
  kind: 'pose', expectedRevision: 8, selection: { kind: 'exact', id: 'structure-2' },
  pivotCells: [-4, 0, 3], quarterTurns: 1,
  playerBoundsMeters: { min: [40, 0, 50], max: [41, 2, 51] },
} as const;

function occupied(ops: readonly StoredStructureFill[], map = (x: number, y: number, z: number) => [x, y, z]) {
  const cells = new Map<string, string>();
  for (const { aabb: { min, max }, materialId } of ops) {
    for (let x = min[0]; x < max[0]; x++) for (let y = min[1]; y < max[1]; y++) {
      for (let z = min[2]; z < max[2]; z++) cells.set(map(x, y, z).join(','), materialId);
    }
  }
  return cells;
}

test('moves an asymmetric doorway and turns its ordered material boxes exactly, keeping its ID and air cells', () => {
  const item = structure(2, fill([-4, 0, 3], [-3, 3, 4]), fill([-1, 0, 3], [0, 3, 4]),
    fill([-3, 2, 3], [-1, 3, 4], 'wood'), fill([-4, 2, 3], [-3, 3, 4], 'bronze'));
  const state = world(item, structure(3, fill([30, 0, 30], [31, 1, 31])));
  const snapshot = JSON.stringify(state);
  const result = prepareStructureEdit(state, { ...pose, destination: { kind: 'absolute', positionMeters: [-2.125, 1, -1.5] } });
  assert.ok(result.ok && result.kind === 'pose');
  assert.deepEqual(result.pivotAfterCells, [-8, 4, -6]);
  assert.equal(result.after.id, item.id);
  assert.equal(result.after.houseUndoDepth, 0);
  assert.deepEqual(result.after.ops.map(op => op.materialId), ['stone', 'stone', 'wood', 'bronze']);
  assert.deepEqual(occupied(result.after.ops), occupied(item.ops, (x, y, z) => [-8 + z - 3, 4 + y, -6 - (x + 4) - 1]));
  assert.equal(occupied(result.after.ops).has('-8,4,-8'), false);
  assert.equal(JSON.stringify(state), snapshot);
  assert.ok(Object.isFrozen(result) && Object.isFrozen(result.after.ops[0].aabb.min));
  assert.notEqual(result.before.ops[0], item.ops[0]);
});

test('applies the inverse turn and yields the original half-open boxes without drift', () => {
  const item = structure(2, fill([-6, -1, 1], [-3, 3, 8]), fill([-1, 0, 3], [0, 3, 4], 'wood'));
  const original = world(item);
  const forward = prepareStructureEdit(original, pose);
  assert.ok(forward.ok && forward.kind === 'pose');
  const reversed = prepareStructureEdit(world(forward.after), { ...pose, quarterTurns: -1 });
  assert.ok(reversed.ok && reversed.kind === 'pose');
  assert.deepEqual(reversed.after, item);
  assert.deepEqual(prepareStructureEdit(original, pose), forward);
});

test('resolves left and right against the captured screen direction and rejects unusable anchors', () => {
  const state = world(structure(2, fill([-4, 0, 3], [-3, 1, 4])));
  const anchor = { kind: 'view-side', anchorMeters: [0, 0, -1], side: 'right', distanceMeters: 2, viewRightXZ: [0, -4] } as const;
  const results = [[anchor, [0, 0, -12]], [{ ...anchor, side: 'left' }, [0, 0, 4]],
    [{ ...anchor, viewRightXZ: [0, 4] }, [0, 0, 4]]] as const;
  for (const [destination, expected] of results) {
    const result = prepareStructureEdit(state, { ...pose, quarterTurns: 0, destination });
    assert.ok(result.ok && result.kind === 'pose');
    assert.deepEqual(result.pivotAfterCells, expected);
  }
  const invalid = prepareStructureEdit(state, { ...pose, destination: { ...anchor, viewRightXZ: [0, 0] } });
  assert.ok(!invalid.ok && invalid.reason === 'INVALID_INPUT');
  const invalidPosition = prepareStructureEdit(state, { ...pose, destination: { kind: 'absolute', positionMeters: [NaN, 2, 3] } });
  assert.ok(!invalidPosition.ok && invalidPosition.reason === 'INVALID_INPUT');
});

test('returns stable clarification options, stale/deleted diagnostics and a detached deletion inverse', () => {
  const target = structure(2, fill([0, 0, 0], [1, 1, 1]));
  const state = world(target, structure(3, fill([2, 0, 0], [3, 1, 1])));
  const request = { kind: 'delete', expectedRevision: 8, selection: { kind: 'exact', id: target.id } } as const;
  const ambiguous = prepareStructureEdit(state, { ...request, selection: { kind: 'matches', ids: ['structure-3', target.id] } });
  assert.deepEqual(ambiguous, { ok: false, reason: 'AMBIGUOUS_TARGET', message: '你想编辑哪一个结构？',
    candidates: ['structure-2', 'structure-3'] });
  const stale = prepareStructureEdit(state, { ...request, expectedRevision: 7 });
  const gone = prepareStructureEdit(state, { ...request, selection: { kind: 'exact', id: 'structure-1' } });
  assert.ok(!stale.ok && stale.reason === 'CONFLICT');
  assert.ok(!gone.ok && gone.reason === 'TARGET_GONE');
  const deleted = prepareStructureEdit(state, request);
  assert.ok(deleted.ok && deleted.kind === 'delete' && deleted.after === null);
  assert.deepEqual(deleted.before, target);
  assert.notEqual(deleted.before, target);
  assert.deepEqual(state.structureState?.structures.map(item => item.id), ['structure-2', 'structure-3']);
});

test('guards player clearance, world range, overall chunk capacity and exhausted versions', () => {
  const state = world(structure(2, fill([0, 0, 0], [1, 1, 32])));
  const translated = { ...pose, quarterTurns: 0, pivotCells: [0, 0, 0],
    destination: { kind: 'absolute', positionMeters: [0, 0, 0.25] } } as const;
  const blocked = prepareStructureEdit(state, { ...translated, playerBoundsMeters: { min: [0, 0, 0.25], max: [0.25, 2, 1] } });
  assert.ok(!blocked.ok && blocked.reason === 'UNSAFE_PLAYER_POSITION');
  const grazing = prepareStructureEdit(state, { ...translated, playerBoundsMeters: { min: [0.25, 0, 0.25], max: [0.8, 2, 1] } });
  assert.ok(grazing.ok);
  const outOfRange = prepareStructureEdit(state, { ...translated, destination: { kind: 'absolute', positionMeters: [8192, 0, 0] } });
  assert.ok(!outOfRange.ok && outOfRange.reason === 'RESOURCE_LIMIT');
  const upperLimit = world(state.structureState!.structures[0], structure(3, fill([-64, 0, 0], [-63, 1, 8160])));
  const exceedsLayer = prepareStructureEdit(upperLimit, translated);
  assert.ok(!exceedsLayer.ok && exceedsLayer.reason === 'RESOURCE_LIMIT');
  const exhausted = prepareStructureEdit({ ...state, revision: Number.MAX_SAFE_INTEGER },
    { ...translated, expectedRevision: Number.MAX_SAFE_INTEGER });
  assert.ok(!exhausted.ok && exhausted.reason === 'REVISION_EXHAUSTED');
});
