import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createWorldContext, FixedTime, World } from '@forgeax/engine/ecs';
import { vec3 } from '@forgeax/engine/math';
import {
  CharacterController, Collider, ColliderShapeValue, PhysicsWorldResource, RigidBody, RigidBodyTypeValue,
} from '@forgeax/engine/physics';
import { createRapier3DPhysicsWorld, loadRapier3D, registerPhysicsSystems } from '@forgeax/engine/physics-rapier3d';
import { scenePlugin, Transform } from '@forgeax/engine/scene';
import { PlayerSpawnService, type PlayerSpawnProbe } from '../contracts/services/player-spawn.ts';
import type { Vec3 } from '../contracts/world.ts';
import { bootstrap } from '../kernel/index.ts';
import { module as playerModule } from './index.ts';
import { choosePlayerSpawn } from './internal/spawn.ts';

const originMeters: Vec3 = [0.125, 0.54, 6.5];
const capsule = { radiusMeters: 0.23, halfSegmentMeters: 0.26 };
const groundedFloor = { center: [0, -0.125, 0], halfExtents: [64, 0.125, 64] } as const;

interface FixtureBox {
  readonly center: Vec3;
  readonly halfExtents: Vec3;
  readonly sensor?: boolean;
}

interface FixtureVoxels {
  readonly origin: Vec3;
  readonly region: readonly [number, number, number, number, number, number];
}

async function createFixture(boxes: readonly FixtureBox[], voxels: readonly FixtureVoxels[] = [], spawnOrigin = originMeters) {
  const rapier = await loadRapier3D();
  if ('code' in rapier) throw rapier;
  const world = new World();
  await createWorldContext(world, [scenePlugin()]);
  const physics = createRapier3DPhysicsWorld(rapier);
  world.insertResource(PhysicsWorldResource, physics);
  const release = registerPhysicsSystems(world);

  const player = world.spawn(
    { component: Transform, data: { pos: [...spawnOrigin] } },
    { component: RigidBody, data: { type: RigidBodyTypeValue.kinematic } },
    { component: Collider, data: { shape: ColliderShapeValue.capsule, radius: capsule.radiusMeters, halfHeight: capsule.halfSegmentMeters } },
    { component: CharacterController, data: {} },
  ).unwrap();
  for (const { center, halfExtents, sensor } of boxes) {
    world.spawn(
      { component: Transform, data: { pos: [...center] } },
      { component: RigidBody, data: { type: RigidBodyTypeValue.static } },
      { component: Collider, data: { shape: ColliderShapeValue.cuboid, halfExtents: [...halfExtents], isSensor: sensor ?? false } },
    ).unwrap();
  }
  const derivedBodies = voxels.map(({ origin }) => world.spawn(
    { component: Transform, data: { pos: [...origin] } },
    { component: RigidBody, data: { type: RigidBodyTypeValue.static } },
  ).unwrap());
  world.update(1 / 60).unwrap();
  if (derivedBodies.length) {
    const candidates = physics.prepareDerivedShapeCandidates(derivedBodies.map((entity, index) => ({
      entity, revision: 1, sourceKey: 'spawn-test:' + index, worldIdentity: world, bodyType: 'static',
      shapes: [{ id: 'solid', revision: 1, kind: 'voxels', voxelSize: [0.25, 0.25, 0.25],
        regions: Int32Array.from(voxels[index].region) }],
    }))).unwrap();
    physics.admitDerivedShapeCandidates(candidates).unwrap();
    world.update(1 / 60).unwrap();
  }
  const excludeEntities = [player];
  let queries = 0;
  let allowIncompleteWitness = false;
  const nativeFailures: { centerMeters: Vec3; motionMeters: Vec3; code: string; reason: string }[] = [];
  const probe: PlayerSpawnProbe = {
    sweepCapsule({ centerMeters, motionMeters, capsule: shape }) {
      queries++;
      const result = physics.sweepShape({ origin: centerMeters, motion: motionMeters, maxHits: 16,
        shape: { kind: 'capsule', radius: shape.radiusMeters, halfHeight: shape.halfSegmentMeters },
        excludeEntities, includeSensors: false });
      if (!result.ok) {
        const { code, detail: { reason } } = result.error;
        nativeFailures.push({ centerMeters, motionMeters, code, reason });
        if (allowIncompleteWitness && code === 'physics-query-failed' &&
            reason === 'native overlap lacks target contact evidence') {
          // The incomplete support or clearance cannot qualify this candidate.
          return { ok: true, truncated: true, hits: [] };
        }
        return result;
      }
      return { ok: true, truncated: result.value.truncated,
        hits: result.value.hits.map(hit => ({ fraction: hit.fraction, upNormal: hit.normal[1] })) };
    },
  };

  const kernel = await bootstrap([playerModule]);
  const spawns = kernel.read(PlayerSpawnService);

  return {
    choose(incompleteWitness = false) {
      allowIncompleteWitness = incompleteWitness;
      nativeFailures.length = 0;
      return spawns.choose({ originMeters: spawnOrigin, capsule }, probe);
    },
    nativeFailures,
    inspect: () => ({ tick: world.getResource(FixedTime).tick, position: [...world.get(player, Transform).unwrap().pos],
      grounded: world.get(player, CharacterController).unwrap().grounded }),
    enter(centerMeters: Vec3) { physics.synchronizeCharacter(player, { position: vec3.create(...centerMeters), grounded: true }); },
    stepDown() {
      physics.moveAndSlide(player, vec3.create(0, -0.125, 0));
      world.update(1 / 60).unwrap();
    },
    get queries() { return queries; },
    close() {
      kernel.dispose();
      release();
      physics.dispose();
    },
  };
}

test('empty ground, a split solid opening and a sensor preserve the fixed prairie center', async () => {
  const fixture = await createFixture([groundedFloor,
    { center: [-0.625, 1, 6.5], halfExtents: [0.375, 1, 0.25] },
    { center: [0.875, 1, 6.5], halfExtents: [0.375, 1, 0.25] },
    { center: [0.125, 1, 6.5], halfExtents: [0.25, 1, 0.25], sensor: true },
  ]);
  try {
    const before = fixture.inspect();
    assert.deepEqual(fixture.choose(), { ok: true, centerMeters: originMeters, relocated: false });
    assert.deepEqual(fixture.inspect(), before, 'spawn query never advances the solver or changes the player');
    assert.equal(fixture.queries, 2);
  } finally {
    fixture.close();
  }
});

test('a solid over the fixed point selects its top and synchronizes one native character pose', async () => {
  const fixture = await createFixture([groundedFloor, { center: [0.125, 1, 6.5], halfExtents: [1, 1, 1] }]);
  try {
    const before = fixture.inspect();
    const result = fixture.choose();
    assert.ok(result.ok && result.relocated);
    assert.equal(result.centerMeters[0], originMeters[0]);
    assert.equal(result.centerMeters[2], originMeters[2]);
    assert.ok(result.centerMeters[1] > 2.53 && result.centerMeters[1] < 2.56);
    assert.deepEqual(fixture.inspect(), before);
    fixture.enter(result.centerMeters);
    assert.deepEqual(fixture.inspect(), { tick: before.tick, position: result.centerMeters, grounded: true });
    fixture.stepDown();
    const after = fixture.inspect();
    assert.ok(after.grounded && after.position[1]! > 2.489 && after.position[1]! < 2.51);
    assert.equal(after.tick, before.tick + 1);
  } finally {
    fixture.close();
  }
});

test('derived voxel overlap with missing contact evidence still blocks that spawn candidate', async () => {
  const fixture = await createFixture([groundedFloor], [
    { origin: [-8, 0, 0], region: [28, 0, 22, 32, 8, 30] },
    { origin: [0, 0, 0], region: [0, 0, 22, 4, 8, 30] },
  ]);
  try {
    const before = fixture.inspect();
    assert.deepEqual(fixture.choose(), { ok: false, code: 'SPAWN_QUERY_FAILED' });
    assert.deepEqual(fixture.nativeFailures, [{ centerMeters: originMeters, motionMeters: [0, 0, 0],
      code: 'physics-query-failed', reason: 'native overlap lacks target contact evidence' }]);

    const recovered = fixture.choose(true);
    assert.ok(recovered.ok && recovered.relocated);
    assert.deepEqual(recovered.centerMeters, [0.125, 2.5400390625, 6.5] as const);
    assert.equal(fixture.nativeFailures.length, 3);
    assert.ok(fixture.nativeFailures.every(({ motionMeters }) => motionMeters.every(value => value === 0)));
    assert.deepEqual(fixture.inspect(), before);
    fixture.enter(recovered.centerMeters);
    fixture.stepDown();
    const landed = fixture.inspect();
    assert.ok(landed.grounded && landed.position[1]! > 2.489 && landed.position[1]! < 2.51);
  } finally {
    fixture.close();
  }
});

test('incomplete down-sweep evidence at a derived floor seam requires a separately supported spawn', async () => {
  const spawnOrigin: Vec3 = [0, 0.54, 2];
  const fixture = await createFixture([{ ...groundedFloor, center: [0, -0.875, 0] }], [
    { origin: [-8, -8, 0], region: [8, 30, 0, 32, 32, 20] },
    { origin: [0, -8, 0], region: [0, 30, 0, 24, 32, 20] },
  ], spawnOrigin);
  try {
    const before = fixture.inspect();
    assert.deepEqual(fixture.choose(), { ok: false, code: 'SPAWN_QUERY_FAILED' });
    assert.deepEqual(fixture.nativeFailures, [{ centerMeters: spawnOrigin, motionMeters: [0, -0.625, 0],
      code: 'physics-query-failed', reason: 'native overlap lacks target contact evidence' }]);

    const recovered = fixture.choose(true);
    assert.ok(recovered.ok && recovered.relocated);
    assert.deepEqual(recovered.centerMeters, [-0.5, 0.5400390625, 2]);
    assert.ok(fixture.nativeFailures.every(({ centerMeters, motionMeters }) => centerMeters[0] === 0 && motionMeters[1] < 0));
    assert.deepEqual(fixture.inspect(), before);
    fixture.enter(recovered.centerMeters);
    fixture.stepDown();
    const landed = fixture.inspect();
    assert.ok(landed.grounded && landed.position[1]! > 0.489 && landed.position[1]! < 0.51);
  } finally {
    fixture.close();
  }
});

test('an unreachable column uses stable nearby support even when collider creation order changes', async () => {
  const tall = { center: [0.125, 10, 6.5], halfExtents: [0.125, 10, 0.125] } as const;
  const first = await createFixture([groundedFloor, tall]);
  const second = await createFixture([tall, groundedFloor]);
  try {
    const result = first.choose();
    assert.ok(result.ok && result.relocated);
    assert.equal(result.centerMeters[0], -0.375);
    assert.ok(result.centerMeters[1] > 0.53 && result.centerMeters[1] < 0.56);
    assert.equal(result.centerMeters[2], 6.5);
    assert.deepEqual(second.choose(), result);
    assert.deepEqual(first.choose(), result);
  } finally {
    second.close();
    first.close();
  }
});

test('a floating solid can support a relocated spawn when the lower part of that column is empty', async () => {
  const fixture = await createFixture([{ center: [0.125, 1.5, 6.5], halfExtents: [1, 0.25, 1] }]);
  try {
    const result = fixture.choose();
    assert.ok(result.ok && result.relocated);
    assert.equal(result.centerMeters[0], originMeters[0]);
    assert.equal(result.centerMeters[2], originMeters[2]);
    assert.ok(result.centerMeters[1] > 2.28 && result.centerMeters[1] < 2.31);
  } finally {
    fixture.close();
  }
});

test('unsupported space fails with a bounded search and backend failure stops after one query', async () => {
  const fixture = await createFixture([]);
  try {
    assert.deepEqual(fixture.choose(), { ok: false, code: 'SPAWN_NO_SAFE_POSITION' });
    assert.equal(fixture.queries, 197 * 3);
  } finally {
    fixture.close();
  }
  let calls = 0;
  const failed = { sweepCapsule() { calls++; return { ok: false } as const; } };
  assert.deepEqual(choosePlayerSpawn({ originMeters, capsule }, failed), { ok: false, code: 'SPAWN_QUERY_FAILED' });
  assert.equal(calls, 1);
  assert.deepEqual(choosePlayerSpawn({ originMeters: [0, Infinity, 0], capsule }, failed), { ok: false, code: 'SPAWN_INPUT_INVALID' });
  assert.equal(calls, 1);
});
