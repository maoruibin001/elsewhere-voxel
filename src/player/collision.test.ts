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
import { comparePlayerStateTraces, createPlayerStateTrace, type PlayerKinematicState } from './internal/state-trace.ts';

const finalTick = 214;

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

  const trace = createPlayerStateTrace(0, finalTick);
  const state: PlayerKinematicState = {
    x: 0, y: 0, z: 0, rotationX: 0, rotationY: 0, rotationZ: 0, rotationW: 1,
    grounded: false, verticalSpeed: 0, yaw: 0, pitch: 0,
  };
  const position = () => world.get(player, Transform).unwrap().pos;
  const grounded = () => world.get(player, CharacterController).unwrap().grounded;
  const appendState = (simTick: number) => {
    const { pos, quat } = world.get(player, Transform).unwrap();
    state.x = pos[0]!;
    state.y = pos[1]!;
    state.z = pos[2]!;
    state.rotationX = quat[0]!;
    state.rotationY = quat[1]!;
    state.rotationZ = quat[2]!;
    state.rotationW = quat[3]!;
    state.grounded = grounded();
    trace.append(simTick, state);
  };
  appendState(0);
  const kernel = await bootstrap([playerModule, {
    id: 'kcc-trace-fixture',
    install(ctx) {
      ctx.schedule({ id: 'player-state-fixture-record', phase: 'record', run(step) { appendState(step.simTick); } });
    },
  }], { clock: () => 0 });
  const input = kernel.read(PlayerInputService);
  const movement = vec3.create();
  input.bindMotion({
    turn(dx, dy) {
      state.yaw -= dx * 0.01;
      state.pitch -= dy * 0.01;
    },
    move(keys) {
      const speed = keys.has('ShiftLeft') || keys.has('ShiftRight') ? 0.051 * 0.24 : 0.051;
      if (keys.has('Space') && grounded()) state.verticalSpeed = 4;
      state.verticalSpeed = Math.max(-12, state.verticalSpeed - 0.18);
      movement[1] = state.verticalSpeed / 60;
      movement[2] = (Number(keys.has('KeyS')) - Number(keys.has('KeyW'))) * speed;
      physics.moveAndSlide(player, movement);
      world.update(1 / 60).unwrap();
      if (grounded()) state.verticalSpeed = 0;
    },
  });
  return {
    kernel, input, trace, position,
    close() {
      kernel.dispose();
      releasePhysics();
      physics.dispose();
    },
  };
}

test('isolated Rapier replay matches exact kinematic state and identifies a perturbed input tick', async () => {
  const live = await collisionFixture();
  const replay = await collisionFixture();
  const altered = await collisionFixture();
  try {
    live.input.setKey('KeyW', true);
    live.kernel.stepTo(120);
    const blockedZ = live.position()[2]!;
    assert.ok(blockedZ < -1.5 && blockedZ > -2.25, 'capsule approached the wall without penetrating it');

    live.input.setKey('ShiftLeft', true);
    live.input.setKey('ShiftRight', true);
    live.input.setKey('ShiftLeft', false);
    live.kernel.stepTo(150);
    assert.ok(Math.abs(live.position()[2]! - blockedZ) < 0.01, 'held advance could not push through the wall');

    live.input.setKey('KeyW', false);
    live.input.setKey('ShiftRight', false);
    live.input.setPaused(true);
    live.kernel.stepTo(151);
    live.input.setPaused(false);
    live.input.setKey('KeyS', true);
    live.input.addLookDelta(0, 1);
    live.kernel.stepTo(175);
    assert.ok(live.position()[2]! - blockedZ > 0.9, 'reversed input moved the capsule away from contact');

    const beforeJump = live.position()[1]!;
    live.input.setKey('KeyS', false);
    live.input.setKey('Space', true);
    live.kernel.stepTo(176);
    assert.ok(live.position()[1]! > beforeJump + 0.03);
    live.input.setKey('Space', false);
    live.kernel.stepTo(finalTick);

    const log = live.input.readInputLog();
    const expected = live.trace.finish();
    replay.input.startReplay(log);
    for (let frame = 0; frame < finalTick / 2; frame++) replay.kernel.advanceFrame(1000 / 30);
    assert.equal(replay.kernel.simTick, finalTick);
    assert.deepEqual(await comparePlayerStateTraces(expected, replay.trace.finish()), {
      equal: true, comparedTicks: finalTick + 1,
    });

    const alteredTick = 160;
    altered.input.startReplay({
      ...log, samples: log.samples.map((row) => row.simTick === alteredTick ? { ...row, look: [0, 4] } : row),
    });
    altered.kernel.stepTo(finalTick);
    assert.deepEqual(await comparePlayerStateTraces(expected, altered.trace.finish()), {
      equal: false, divergence: { simTick: alteredTick, field: 'pitch', expected: -0.01, actual: -0.05 },
    });
  } finally {
    altered.close();
    replay.close();
    live.close();
  }
});
