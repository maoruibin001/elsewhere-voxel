import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createWorldContext, World } from '@forgeax/engine/ecs';
import { vec3 } from '@forgeax/engine/math';
import {
  CharacterController, Collider, ColliderShapeValue, PhysicsWorldResource, RigidBody, RigidBodyTypeValue,
} from '@forgeax/engine/physics';
import { createRapier3DPhysicsWorld, loadRapier3D, registerPhysicsSystems } from '@forgeax/engine/physics-rapier3d';
import { scenePlugin, Transform } from '@forgeax/engine/scene';
import { PlayerInputService } from '../contracts/services/player-input.ts';
import { bootstrap } from '../kernel/index.ts';
import { module as playerModule } from './index.ts';

async function collisionFixture() {
  const rapier = await loadRapier3D();
  if ('code' in rapier) throw rapier;
  const world = new World();
  await createWorldContext(world, [scenePlugin()]);
  const physics = createRapier3DPhysicsWorld(rapier);
  world.insertResource(PhysicsWorldResource, physics);
  const releasePhysics = registerPhysicsSystems(world);

  const fixedBody = { component: RigidBody, data: { type: RigidBodyTypeValue.static } };
  world.spawn(
    { component: Transform, data: { pos: [0, -0.125, 0] } },
    fixedBody,
    { component: Collider, data: { shape: ColliderShapeValue.cuboid, halfExtents: [12, 0.125, 12] } },
  ).unwrap();
  world.spawn(
    { component: Transform, data: { pos: [0, 1, -2.375] } },
    fixedBody,
    { component: Collider, data: { shape: ColliderShapeValue.cuboid, halfExtents: [2, 1, 0.125] } },
  ).unwrap();
  const player = world.spawn(
    { component: Transform, data: { pos: [0, 0.54, 0] } },
    { component: RigidBody, data: { type: RigidBodyTypeValue.kinematic } },
    { component: Collider, data: { shape: ColliderShapeValue.capsule, radius: 0.23, halfHeight: 0.26 } },
    { component: CharacterController, data: {} },
  ).unwrap();
  world.update(1 / 60).unwrap();

  const kernel = await bootstrap([playerModule], { clock: () => 0 });
  const input = kernel.read(PlayerInputService);
  const movement = vec3.create(0, -0.003, 0);
  const trail: number[][] = [];
  input.bindMotion({
    turn() {},
    move(keys) {
      const speed = keys.has('ShiftLeft') || keys.has('ShiftRight') ? 0.051 * 0.24 : 0.051;
      movement[2] = (Number(keys.has('KeyS')) - Number(keys.has('KeyW'))) * speed;
      physics.moveAndSlide(player, movement);
      world.update(1 / 60).unwrap();
      trail.push(Array.from(world.get(player, Transform).unwrap().pos));
    },
  });
  return {
    kernel, input, trail,
    close() {
      kernel.dispose();
      releasePhysics();
      physics.dispose();
    },
  };
}

test('fixed-step player input stops at a Rapier wall, retreats and replays an identical path', async () => {
  const live = await collisionFixture();
  const replay = await collisionFixture();
  try {
    live.input.setKey('KeyW', true);
    live.kernel.stepTo(120);
    const blockedZ = live.trail.at(-1)![2]!;
    assert.ok(blockedZ < -1.5 && blockedZ > -2.25, 'capsule approached the wall without penetrating it');

    live.input.setKey('ShiftLeft', true);
    live.input.setKey('ShiftRight', true);
    live.input.setKey('ShiftLeft', false);
    live.kernel.stepTo(150);
    assert.ok(Math.abs(live.trail.at(-1)![2]! - blockedZ) < 0.01, 'held advance could not push through the wall');

    live.input.setKey('KeyW', false);
    live.input.setKey('ShiftRight', false);
    live.input.setKey('KeyS', true);
    live.kernel.stepTo(174);
    assert.ok(live.trail.at(-1)![2]! - blockedZ > 0.9, 'reversed input moved the capsule away from contact');

    replay.input.startReplay(live.input.readInputLog());
    for (let frame = 0; frame < 87; frame++) replay.kernel.advanceFrame(1000 / 30);
    assert.equal(replay.kernel.simTick, 174);
    assert.deepEqual(replay.trail, live.trail);
  } finally {
    replay.close();
    live.close();
  }
});
