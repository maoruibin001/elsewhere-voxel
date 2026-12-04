import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createWorldContext, World } from '@forgeax/engine/ecs';
import { ChildOf, GlobalTransform, propagateTransforms, scenePlugin, Transform } from '@forgeax/engine/scene';
import { aircraftGeometry } from '../src/contracts/aircraft.ts';
import type { StoredStructure } from '../src/contracts/services/world.ts';
import type { Vec3 } from '../src/contracts/world.ts';
import { propellerQuaternion, splitAircraftPropeller } from './aircraft-propeller.ts';

const basis: readonly Vec3[] = [[0, 0, 1], [1, 0, 0], [0, 0, -1], [-1, 0, 0]];

function savedAircraft(yawQuarter: 0 | 1 | 2 | 3): StoredStructure {
  const pivotCells: Vec3 = [18, 20, -26];
  const [fx, , fz] = basis[yawQuarter]!;
  function toWorld([x, y, z]: Vec3): Vec3 {
    return [pivotCells[0] + x * fz + z * fx, pivotCells[1] + y + 1, pivotCells[2] - x * fx + z * fz];
  }
  const ops: StoredStructure['ops'][number][] = aircraftGeometry.map(part => {
    const a = toWorld(part.min);
    const b = toWorld(part.max);
    return { type: 'fillBox', materialId: part.materialId,
      aabb: { min: [Math.min(a[0], b[0]), a[1], Math.min(a[2], b[2])],
        max: [Math.max(a[0], b[0]), b[1], Math.max(a[2], b[2])] } };
  });
  return { id: 'structure-1', houseUndoDepth: 0, mobility: 'flying',
    pose: { pivotCells, yawQuarter }, ops: ops.reverse() };
}

test('only an exact saved aircraft-v1 layout splits into a rotating propeller, at all four headings', () => {
  for (const yawQuarter of [0, 1, 2, 3] as const) {
    const saved = savedAircraft(yawQuarter);
    const parts = splitAircraftPropeller(saved);
    assert.ok(parts);
    assert.equal(parts.airframe.length, 8);
    assert.equal(parts.propeller.length, 3);
    assert.deepEqual(parts.axis.map(value => value || 0), basis[yawQuarter]);
    assert.deepEqual(parts.airframe.length + parts.propeller.length, saved.ops.length);
    assert.equal(parts.hubMeters[1], 5.375);
    assert.ok(Math.min(...parts.scale) < 1);
    assert.equal(splitAircraftPropeller({ ...saved, mobility: 'static' }), undefined);
    assert.equal(splitAircraftPropeller({ ...saved, pose: undefined }), undefined);
    assert.equal(splitAircraftPropeller({ ...saved, ops: saved.ops.slice(1) }), undefined);
    const first = saved.ops[0]!;
    assert.equal(splitAircraftPropeller({ ...saved, ops: [{ ...first, materialId: 'stone' }, ...saved.ops.slice(1)] }), undefined);
  }
});

test('a ChildOf propeller changes its propagated render matrix with accepted ticks and keeps the same parent pose', async () => {
  const world = new World();
  await createWorldContext(world, [scenePlugin()]);
  const parts = splitAircraftPropeller(savedAircraft(1))!;
  const body = world.spawn({ component: Transform, data: { pos: [5, 5, 5] } }).unwrap();
  const rotor = world.spawn(
    { component: Transform, data: { pos: [0.5, 0.5, 0], scale: [...parts.scale] } },
    { component: ChildOf, data: { parent: body } },
  ).unwrap();
  function sample(tick: number) {
    world.set(rotor, Transform, { quat: propellerQuaternion(parts.axis, tick) }).unwrap();
    propagateTransforms(world).unwrap();
    return Array.from(world.get(rotor, GlobalTransform).unwrap().world);
  }
  const initial = sample(0);
  const quarter = sample(4);
  assert.notDeepEqual(initial.slice(0, 12), quarter.slice(0, 12));
  assert.deepEqual(initial.slice(12, 16), quarter.slice(12, 16));
  assert.deepEqual(initial, sample(18));
  assert.deepEqual(quarter, sample(22));
  assert.deepEqual(Array.from(world.get(body, Transform).unwrap().pos), [5, 5, 5]);
  world.despawn(rotor).unwrap();
  assert.equal(world.get(rotor, Transform).ok, false);
  assert.equal(world.get(body, Transform).ok, true);
  world.despawn(body).unwrap();
});
