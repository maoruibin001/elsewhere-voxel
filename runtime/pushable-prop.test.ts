import assert from 'node:assert/strict';
import test from 'node:test';
import { createWorldContext, FixedTime, World } from '@forgeax/engine/ecs';
import { vec3 } from '@forgeax/engine/math';
import {
  CharacterController, Collider, ColliderShapeValue, PhysicsWorldResource, RigidBody, RigidBodyTypeValue,
} from '@forgeax/engine/physics';
import { createRapier3DPhysicsWorld, loadRapier3D, registerPhysicsSystems } from '@forgeax/engine/physics-rapier3d';
import { propagateTransforms, scenePlugin, Transform } from '@forgeax/engine/scene';
import { aircraftOrbitPeriodTicks, aircraftOrbitRadiusMeters } from '../src/contracts/services/stored-structures.ts';
import {
  computePushableImpulse, PUSHABLE_AWAKE_SPEED_EPSILON, pushableBodyTuning,
} from './pushable-prop.ts';

const PLAYER_RADIUS = 0.23;
const PLAYER_HALF_HEIGHT = 0.26;
const WALK_STEP = 0.051;

async function createPushRig(options: {
  cratePos?: [number, number, number];
  crateHalfExtents?: [number, number, number];
  massKg?: number;
  playerPos?: [number, number, number];
  wall?: { pos: [number, number, number]; halfExtents: [number, number, number] };
  withAircraft?: boolean;
} = {}) {
  const rapier = await loadRapier3D();
  if ('code' in rapier) throw rapier;
  const world = new World();
  const ctx = await createWorldContext(world, [scenePlugin()]);
  const physics = createRapier3DPhysicsWorld(rapier);
  world.insertResource(PhysicsWorldResource, physics);
  const release = registerPhysicsSystems(world);

  // Terrain floor at y = 0
  world.spawn(
    { component: Transform, data: { pos: [0, -0.125, 0] } },
    { component: RigidBody, data: { type: RigidBodyTypeValue.static } },
    { component: Collider, data: { shape: ColliderShapeValue.cuboid, halfExtents: [64, 0.125, 64] } },
  ).unwrap();

  if (options.wall) {
    world.spawn(
      { component: Transform, data: { pos: [...options.wall.pos] } },
      { component: RigidBody, data: { type: RigidBodyTypeValue.static } },
      { component: Collider, data: { shape: ColliderShapeValue.cuboid, halfExtents: [...options.wall.halfExtents] } },
    ).unwrap();
  }

  const playerPos = options.playerPos ?? [0.125, 0.54, 3.6];
  const player = world.spawn(
    { component: Transform, data: { pos: [...playerPos] } },
    { component: RigidBody, data: { type: RigidBodyTypeValue.kinematic } },
    { component: Collider, data: { shape: ColliderShapeValue.capsule, radius: PLAYER_RADIUS, halfHeight: PLAYER_HALF_HEIGHT } },
    { component: CharacterController, data: {} },
  ).unwrap();

  const hx = options.crateHalfExtents?.[0] ?? 0.375;
  const hy = options.crateHalfExtents?.[1] ?? 0.375;
  const hz = options.crateHalfExtents?.[2] ?? 0.375;
  const massKg = options.massKg ?? 18;
  const cratePos = options.cratePos ?? [0.125, hy, 2.5];
  const tuning = pushableBodyTuning();

  const crate = world.spawn(
    { component: Transform, data: { pos: [...cratePos] } },
    {
      component: RigidBody,
      data: {
        type: RigidBodyTypeValue.dynamic,
        mass: massKg,
        linearDamping: tuning.linearDamping,
        angularDamping: tuning.angularDamping,
        lockRotation: tuning.lockRotation,
        canSleep: tuning.canSleep,
        ccdEnabled: tuning.ccdEnabled,
      },
    },
    {
      component: Collider,
      data: {
        shape: ColliderShapeValue.cuboid,
        halfExtents: [hx, hy, hz],
        friction: tuning.friction,
        restitution: tuning.restitution,
      },
    },
  ).unwrap();

  const aircraftInit: [number, number, number] = [0, 8, -4];
  let aircraftTick = 0;
  const aircraft = options.withAircraft ? world.spawn(
    { component: Transform, data: { pos: [...aircraftInit] } },
    { component: RigidBody, data: { type: RigidBodyTypeValue.kinematic } },
    { component: Collider, data: { shape: ColliderShapeValue.cuboid, halfExtents: [1.0, 0.4, 1.0] } },
  ).unwrap() : undefined;

  world.update(1 / 60).unwrap();

  function stepTick(dx: number, dz: number) {
    const tickBefore = world.getResource(FixedTime).tick;
    if (aircraft !== undefined) {
      aircraftTick = (aircraftTick + 1) % aircraftOrbitPeriodTicks;
      const angle = aircraftTick * 2 * Math.PI / aircraftOrbitPeriodTicks;
      const pos: [number, number, number] = [
        aircraftInit[0] + aircraftOrbitRadiusMeters * (Math.cos(angle) - 1),
        aircraftInit[1],
        aircraftInit[2] + aircraftOrbitRadiusMeters * Math.sin(angle),
      ];
      world.set(aircraft, Transform, { pos }).unwrap();
    }

    const idle = Math.hypot(dx, dz) <= 1e-4;
    if (idle) {
      // V6 P0-TICK invariant: idle / F6 / aircraft-view still steps native world exactly once per tick
      world.update(1 / 60).unwrap();
      propagateTransforms(world).unwrap();
      assert.equal(world.getResource(FixedTime).tick, tickBefore + 1, 'idle tick must advance FixedTime by exactly 1');
      return false;
    }

    physics.moveAndSlide(player, vec3.create(dx, -0.4 / 60, dz), { applyImpulsesToDynamicBodies: true });
    let appliedOk = false;
    const pAfter = world.get(player, Transform).unwrap().pos;
    const motion = physics.getBodyMotion(crate);
    const propPos = motion.ok ? motion.value.position : world.get(crate, Transform).unwrap().pos;
    const propVel = motion.ok ? motion.value.linearVelocity : [0, 0, 0] as const;
    const push = computePushableImpulse({
      playerPos: [pAfter[0], pAfter[1], pAfter[2]],
      playerRadius: PLAYER_RADIUS,
      playerHalfHeight: PLAYER_HALF_HEIGHT,
      moveDx: dx,
      moveDz: dz,
      propPos: [propPos[0], propPos[1], propPos[2]],
      propHalfExtents: [hx, hy, hz],
      propMassKg: massKg,
      propLinearVelocity: [propVel[0], propVel[1], propVel[2]],
    });
    if (push.shouldPush) {
      physics.wakeBody(crate);
      const res = physics.applyBodyImpulse(crate, push.impulse);
      assert.equal(res.ok, true, 'applyBodyImpulse must succeed with plain 3-tuple');
      appliedOk = true;
    }
    // Strictly one world.update(1/60) per fixed tick (never a second world.step).
    world.update(1 / 60).unwrap();
    propagateTransforms(world).unwrap();
    assert.equal(world.getResource(FixedTime).tick, tickBefore + 1, 'active tick must advance FixedTime by exactly 1');
    return appliedOk;
  }

  function readState() {
    const renderPos = [...world.get(crate, Transform).unwrap().pos] as [number, number, number];
    const renderQuat = [...world.get(crate, Transform).unwrap().quat] as [number, number, number, number];
    const motion = physics.getBodyMotion(crate).unwrap();
    const nativePos = [...motion.position] as [number, number, number];
    const syncError = Math.hypot(
      renderPos[0] - nativePos[0],
      renderPos[1] - nativePos[1],
      renderPos[2] - nativePos[2],
    );
    const aircraftPos = aircraft !== undefined ? [...world.get(aircraft, Transform).unwrap().pos] as [number, number, number] : null;
    return {
      tick: world.getResource(FixedTime).tick,
      renderPos,
      renderQuat,
      nativePos,
      linearVelocity: [...motion.linearVelocity] as [number, number, number],
      sleeping: motion.sleeping,
      syncError,
      aircraftPos,
      aircraftTick,
    };
  }

  function dispose() {
    release();
    (ctx as { dispose?: () => void }).dispose?.();
  }

  return { world, physics, player, crate, halfExtents: [hx, hy, hz] as const, stepTick, readState, dispose };
}

test('computePushableImpulse enforces contact margin, alignment, and returns plain JS 3-tuple', () => {
  const airGap = computePushableImpulse({
    playerPos: [0, 0.54, 0.75],
    playerRadius: PLAYER_RADIUS,
    playerHalfHeight: PLAYER_HALF_HEIGHT,
    moveDx: 0,
    moveDz: -WALK_STEP,
    propPos: [0, 0.375, 0],
    propHalfExtents: [0.375, 0.375, 0.375],
    propMassKg: 18,
    propLinearVelocity: [0, 0, 0],
  });
  assert.equal(airGap.shouldPush, false, 'should not push across air gap');

  const glancing = computePushableImpulse({
    playerPos: [0, 0.54, 0.62],
    playerRadius: PLAYER_RADIUS,
    playerHalfHeight: PLAYER_HALF_HEIGHT,
    moveDx: WALK_STEP,
    moveDz: 0,
    propPos: [0, 0.375, 0],
    propHalfExtents: [0.375, 0.375, 0.375],
    propMassKg: 18,
    propLinearVelocity: [0, 0, 0],
  });
  assert.equal(glancing.shouldPush, false, 'parallel glancing walk must not launch crate');

  const direct = computePushableImpulse({
    playerPos: [0, 0.54, 0.62],
    playerRadius: PLAYER_RADIUS,
    playerHalfHeight: PLAYER_HALF_HEIGHT,
    moveDx: 0,
    moveDz: -WALK_STEP,
    propPos: [0, 0.375, 0],
    propHalfExtents: [0.375, 0.375, 0.375],
    propMassKg: 18,
    propLinearVelocity: [0, 0, 0],
  });
  assert.equal(direct.shouldPush, true);
  assert.equal(Array.isArray(direct.impulse), true, 'impulse must be a plain Array for finitePhysicsVector');
  assert.ok(direct.impulse[2] < -1);
});

test('P0-PUSH V6: sustained W pushes 18kg crate smoothly, settles stably during idle/F6 with 1 tick = 1 step, and keeps aircraft flying', async () => {
  const rig = await createPushRig({ withAircraft: true });
  try {
    const initial = rig.readState();
    let pushTicks = 0;
    for (let t = 0; t < 120; t++) {
      if (rig.stepTick(0, -WALK_STEP)) pushTicks++;
    }
    const afterPush = rig.readState();
    const movedZ = initial.nativePos[2] - afterPush.nativePos[2];
    assert.equal(afterPush.tick, initial.tick + 120, '120 active ticks must advance FixedTime by exactly 120');
    assert.ok(pushTicks >= 40, `expected sustained push impulses, got ${pushTicks}`);
    assert.ok(movedZ >= 1.5, `18kg crate should push >= 1.5m over 120 ticks, got ${movedZ.toFixed(3)}m`);
    assert.ok(Math.abs(afterPush.nativePos[0] - 0.125) < 0.03, 'straight push should stay directionally aligned');
    assert.ok(afterPush.syncError < 1e-3, `render/native sync error too large: ${afterPush.syncError}`);
    assert.ok(Math.abs((afterPush.nativePos[1] - rig.halfExtents[1]) - 0) <= 0.02, 'crate must stay grounded');

    // Release keys (idle / F6 / aircraft-view): native step continues 1 tick = 1 step, aircraft keeps flying, crate settles naturally
    const airPosBeforeIdle = afterPush.aircraftPos!;
    for (let t = 0; t < 120; t++) {
      rig.stepTick(0, 0);
    }
    const settled = rig.readState();
    assert.equal(settled.tick, afterPush.tick + 120, '120 idle ticks must advance FixedTime by exactly 120');
    assert.equal(settled.aircraftTick, (afterPush.aircraftTick + 120) % aircraftOrbitPeriodTicks);
    const airDelta = Math.hypot(
      settled.aircraftPos![0] - airPosBeforeIdle[0],
      settled.aircraftPos![2] - airPosBeforeIdle[2],
    );
    assert.ok(airDelta > 0.5, `aircraft must continue flying during idle/F6, delta=${airDelta}`);
    const speedAfterSettle = Math.hypot(settled.linearVelocity[0], settled.linearVelocity[2]);
    assert.ok(speedAfterSettle < PUSHABLE_AWAKE_SPEED_EPSILON, `crate did not settle: speed=${speedAfterSettle}`);
    assert.ok(settled.syncError < 1e-3, `settled sync error too large: ${settled.syncError}`);
    assert.ok(Math.abs((settled.nativePos[1] - rig.halfExtents[1]) - 0) <= 0.02, 'settled crate must rest on ground');
  } finally {
    rig.dispose();
  }
});

test('P0-PUSH V6: static wall blocks pushed 18kg crate without clipping', async () => {
  const wallFrontZ = 1.25;
  const rig = await createPushRig({
    cratePos: [0.125, 0.375, 2.5],
    playerPos: [0.125, 0.54, 3.2],
    wall: { pos: [0.125, 1.0, 1.0], halfExtents: [2.0, 1.0, 0.25] },
  });
  try {
    for (let t = 0; t < 150; t++) {
      rig.stepTick(0, -WALK_STEP);
    }
    const state = rig.readState();
    const crateFrontZ = state.nativePos[2] - rig.halfExtents[2];
    assert.ok(crateFrontZ >= wallFrontZ - 0.02, `crate clipped wall: crateFrontZ=${crateFrontZ} < wallFrontZ=${wallFrontZ}`);
    assert.ok(state.nativePos[2] < 2.2, `crate should have moved up to the wall, got z=${state.nativePos[2]}`);
    assert.ok(state.syncError < 1e-3, `wall-blocked sync error too large: ${state.syncError}`);
  } finally {
    rig.dispose();
  }
});

test('P0-PUSH V6: same-log fixed-step replay is deterministic and restored pose persists cleanly', async () => {
  async function runLog() {
    const rig = await createPushRig({ withAircraft: true });
    try {
      for (let t = 0; t < 80; t++) rig.stepTick(0, -WALK_STEP);
      for (let t = 0; t < 40; t++) rig.stepTick(0, 0);
      return rig.readState();
    } finally {
      rig.dispose();
    }
  }

  const runA = await runLog();
  const runB = await runLog();
  assert.deepEqual(runA.nativePos, runB.nativePos, 'same-log replay must reproduce exact native position');
  assert.deepEqual(runA.renderPos, runB.renderPos, 'same-log replay must reproduce exact render position');
  assert.deepEqual(runA.aircraftPos, runB.aircraftPos, 'same-log replay must reproduce exact aircraft position');

  // Simulate reload: spawn fresh world at origin, restore persisted pose, step, verify retained
  const reloaded = await createPushRig();
  try {
    const setRes = reloaded.physics.setBodyMotion(reloaded.crate, {
      position: [...runA.nativePos],
      rotation: [0, 0, 0, 1],
      linearVelocity: [0, 0, 0],
      angularVelocity: [0, 0, 0],
    });
    assert.equal(setRes.ok, true);
    reloaded.world.set(reloaded.crate, Transform, { pos: [...runA.nativePos], quat: [0, 0, 0, 1] }).unwrap();
    propagateTransforms(reloaded.world).unwrap();
    for (let t = 0; t < 15; t++) reloaded.stepTick(0, 0);

    const afterReload = reloaded.readState();
    assert.ok(Math.hypot(
      afterReload.nativePos[0] - runA.nativePos[0],
      afterReload.nativePos[2] - runA.nativePos[2],
    ) < 0.01, 'reloaded crate must remain at persisted pushed pose');
    assert.ok(afterReload.syncError < 1e-3);
  } finally {
    reloaded.dispose();
  }
});
