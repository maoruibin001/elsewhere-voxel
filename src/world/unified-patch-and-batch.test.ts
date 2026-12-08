import assert from 'node:assert/strict';
import test from 'node:test';
import type { BrowserWorldState, StoredStructure } from '../contracts/services/world.ts';
import { isStoredStructureSnapshot } from '../kernel/index.ts';
import { storedStructures } from './internal/stored-structures.ts';

function baseWorld(structures: readonly StoredStructure[] = [], revision = structures.length): BrowserWorldState {
  return {
    schemaVersion: 1,
    revision,
    houses: [],
    lastHouseId: null,
    undo: [],
    ...(structures.length > 0 ? { structureState: { schemaVersion: 1, structures } } : {}),
  };
}

const flyingAircraft: StoredStructure = {
  id: 'structure-1',
  houseUndoDepth: 0,
  name: '飞机',
  mobility: 'flying',
  pose: { pivotCells: [0, 16, -24], yawQuarter: 0 },
  ops: [
    { type: 'fillBox', materialId: 'steel', aabb: { min: [-2, 16, -28], max: [2, 18, -20] } },
    { type: 'fillBox', materialId: 'blue-stone', aabb: { min: [-8, 17, -25], max: [8, 18, -23] } },
    { type: 'fillBox', materialId: 'brass', aabb: { min: [-1, 16, -20], max: [1, 18, -19] } },
    { type: 'fillBox', materialId: 'wood', aabb: { min: [-2, 17, -20], max: [2, 18, -19] } },
  ],
};

const staticPony: StoredStructure = {
  id: 'structure-2',
  houseUndoDepth: 0,
  name: '小马',
  pose: { pivotCells: [8, 0, -16], yawQuarter: 0 },
  ops: [
    { type: 'fillBox', materialId: 'wood', aabb: { min: [7, 0, -18], max: [10, 4, -14] } },
    { type: 'fillBox', materialId: 'clay', aabb: { min: [8, 4, -15], max: [9, 7, -13] } },
  ],
};

const playerBounds = { min: [-0.25, 0, -0.25], max: [0.25, 1.0, 0.25] } as const;
const allowedMaterials = new Set(['stone', 'wood', 'clay', 'steel', 'brass', 'blue-stone', 'blue-glass', 'water']);

test('planPatch lands a flying aircraft cleanly on open ground, takes off again above obstacles, and supports undo', () => {
  const world0 = baseWorld([flyingAircraft], 1);
  const landed = storedStructures.planPatch!(world0, {
    expectedRevision: 1,
    structureId: 'structure-1',
    mobility: 'static',
    motion: 'static',
    snapToGround: true,
    playerBoundsMeters: playerBounds,
    playerOriginMeters: [0, 0, 0],
    lookForwardXZ: [0, -1],
    sampleGroundHeight: () => 0,
    obstaclesMeters: [{ min: [-2, 0, -7], max: [2, 10, -5] }],
  });
  assert.equal(landed.ok, true);
  if (!landed.ok) return;
  assert.equal(landed.receipt.type, 'patch-structure');
  const parked = landed.nextState.structureState!.structures[0]!;
  assert.equal(parked.mobility, undefined);
  assert.equal(parked.motionIntent, undefined);
  const minY = Math.min(...parked.ops.map(op => op.aabb.min[1]));
  assert.equal(minY, 0, 'landed aircraft must rest flush on ground Y=0');

  const tookOff = storedStructures.planPatch!(landed.nextState, {
    expectedRevision: 2,
    structureId: 'structure-1',
    mobility: 'flying',
    motion: 'orbit',
    altitudeMeters: 3.8,
    playerBoundsMeters: playerBounds,
    sampleGroundHeight: () => 0,
    obstaclesMeters: [{ min: [-12, 0, -20], max: [12, 8.0, 4] }],
  });
  assert.equal(tookOff.ok, true);
  if (!tookOff.ok) return;
  const airborne = tookOff.nextState.structureState!.structures[0]!;
  assert.equal(airborne.mobility, 'flying');
  assert.equal(airborne.motionIntent, undefined, 'explicit mobility:flying must preserve aircraft orbit + propeller');
  const airborneMinYMeters = Math.min(...airborne.ops.map(op => op.aabb.min[1])) * 0.25;
  assert.ok(airborneMinYMeters > 8.0, `takeoff should climb clear above 8m obstacle, got ${airborneMinYMeters}m`);

  const undoneTakeoff = storedStructures.planUndo(tookOff.nextState);
  assert.ok(undoneTakeoff?.ok);
  if (!undoneTakeoff?.ok) return;
  assert.equal(undoneTakeoff.nextState.structureState!.structures[0]!.mobility, undefined);

  const undoneLand = storedStructures.planUndo(undoneTakeoff.nextState);
  assert.ok(undoneLand?.ok);
  if (!undoneLand?.ok) return;
  assert.equal(undoneLand.nextState.structureState!.structures[0]!.mobility, 'flying');
});

test('planPatch applies compound scale + recolor + motion + rename in one atomic edit', () => {
  const world0 = baseWorld([flyingAircraft, staticPony], 2);
  const patched = storedStructures.planPatch!(world0, {
    expectedRevision: 2,
    structureId: 'structure-2',
    scaleFactor: 1.5,
    recolor: { fromMaterialId: '*', toMaterialId: 'blue-stone' },
    motion: 'trot',
    rename: '蓝色大马',
    allowedMaterials,
    playerBoundsMeters: playerBounds,
  });
  assert.equal(patched.ok, true);
  if (!patched.ok) return;
  const pony = patched.nextState.structureState!.structures.find(s => s.id === 'structure-2')!;
  assert.equal(pony.name, '蓝色大马');
  assert.equal(pony.motionIntent?.kind, 'ground-gait');
  assert.equal(pony.motionIntent?.kind === 'ground-gait' && pony.motionIntent.gaitStyle, 'trot');
  assert.ok(pony.ops.every(op => op.materialId === 'blue-stone'));
  const heightAfter = Math.max(...pony.ops.map(op => op.aabb.max[1])) - Math.min(...pony.ops.map(op => op.aabb.min[1]));
  assert.ok(heightAfter > 7, `expected scaled height > 7 cells, got ${heightAfter}`);
});

test('planPatch strips accidental bottom grass/soil lawn slabs when lifting a grounded aircraft into flight', () => {
  const groundedWithGrassPad: StoredStructure = {
    id: 'structure-3',
    houseUndoDepth: 0,
    name: '草坪上的小飞机',
    pose: { pivotCells: [-16, 0, -20], yawQuarter: 0 },
    ops: [
      { type: 'fillBox', materialId: 'grass', aabb: { min: [-24, 0, -28], max: [-8, 1, -12] } },
      { type: 'fillBox', materialId: 'steel', aabb: { min: [-18, 1, -24], max: [-14, 3, -16] } },
      { type: 'fillBox', materialId: 'blue-stone', aabb: { min: [-22, 2, -21], max: [-10, 3, -19] } },
    ],
  };
  const world0 = baseWorld([groundedWithGrassPad], 3);
  const tookOff = storedStructures.planPatch!(world0, {
    expectedRevision: 3,
    structureId: 'structure-3',
    mobility: 'flying',
    altitudeMeters: 3.8,
    playerBoundsMeters: playerBounds,
    sampleGroundHeight: () => 0,
  });
  assert.equal(tookOff.ok, true);
  if (!tookOff.ok) return;
  const airborne = tookOff.nextState.structureState!.structures[0]!;
  assert.equal(airborne.mobility, 'flying');
  assert.equal(airborne.ops.some(op => op.materialId === 'grass'), false, 'flying aircraft must NOT carry a grass lawn slab into the sky');
  assert.equal(airborne.ops.length, 2);
});

test('multi-spawn world-batch same-revision IDs (structure-N + structure-N-2) validate and patch cleanly', () => {
  const pitch: StoredStructure = {
    id: 'structure-4',
    houseUndoDepth: 0,
    name: '足球场',
    pose: { pivotCells: [0, 0, -24], yawQuarter: 0 },
    ops: [
      { type: 'fillBox', materialId: 'grass', aabb: { min: [-24, 0, -40], max: [24, 1, -8] } },
      { type: 'fillBox', materialId: 'stone', aabb: { min: [-6, 1, -40], max: [6, 8, -39] } },
    ],
  };
  const ball: StoredStructure = {
    id: 'structure-4-2',
    houseUndoDepth: 0,
    name: '足球',
    mobility: 'pushable',
    massKg: 12,
    pose: { pivotCells: [0, 1, -24], yawQuarter: 0 },
    ops: [
      { type: 'fillBox', materialId: 'plaster', aabb: { min: [-1, 1, -25], max: [1, 3, -23] } },
    ],
  };
  const world = baseWorld([pitch, ball], 4);
  assert.equal(isStoredStructureSnapshot(world), true, 'same-revision multi-spawn snapshot must validate');

  const patched = storedStructures.planPatch!(world, {
    expectedRevision: 4,
    structureId: 'structure-4-2',
    recolor: { fromMaterialId: '*', toMaterialId: 'emissive' },
    playerBoundsMeters: playerBounds,
  });
  assert.equal(patched.ok, true);
  if (!patched.ok) return;
  const updatedBall = patched.nextState.structureState!.structures.find(s => s.id === 'structure-4-2');
  assert.equal(updatedBall?.ops[0]?.materialId, 'emissive');
  assert.equal(isStoredStructureSnapshot(patched.nextState), true);
});
