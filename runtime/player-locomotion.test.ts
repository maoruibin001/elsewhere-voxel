import assert from 'node:assert/strict';
import test from 'node:test';
import { createWorldContext, FixedTime, World } from '@forgeax/engine/ecs';
import { vec3 } from '@forgeax/engine/math';
import {
  CharacterController, Collider, ColliderShapeValue, PhysicsWorldResource, RigidBody, RigidBodyTypeValue,
} from '@forgeax/engine/physics';
import { createRapier3DPhysicsWorld, loadRapier3D, registerPhysicsSystems } from '@forgeax/engine/physics-rapier3d';
import { propagateTransforms, scenePlugin, Transform } from '@forgeax/engine/scene';
import {
  computePlayerLocomotionStep,
  PLAYER_FIXED_DT_SECONDS,
  PLAYER_GRAVITY_MPS2,
  PLAYER_JUMP_VELOCITY_MPS,
  PLAYER_SLOW_MULTIPLIER,
  PLAYER_WALK_SPEED_MPS,
} from './player-locomotion.ts';
import { computePushableImpulse, pushableBodyTuning } from './pushable-prop.ts';

const PLAYER_RADIUS = 0.23;
const PLAYER_HALF_HEIGHT = 0.26;
const PLAYER_START: [number, number, number] = [0.125, 0.54, 6.5];

async function createLocomotionRig(options: {
  playerPos?: [number, number, number];
  pillar?: { pos: [number, number, number]; halfExtents: [number, number, number] };
  doorwayWalls?: readonly { pos: [number, number, number]; halfExtents: [number, number, number] }[];
  crate?: { pos: [number, number, number]; halfExtents: [number, number, number]; massKg: number };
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

  if (options.pillar) {
    world.spawn(
      { component: Transform, data: { pos: [...options.pillar.pos] } },
      { component: RigidBody, data: { type: RigidBodyTypeValue.static } },
      { component: Collider, data: { shape: ColliderShapeValue.cuboid, halfExtents: [...options.pillar.halfExtents] } },
    ).unwrap();
  }

  for (const wall of options.doorwayWalls ?? []) {
    world.spawn(
      { component: Transform, data: { pos: [...wall.pos] } },
      { component: RigidBody, data: { type: RigidBodyTypeValue.static } },
      { component: Collider, data: { shape: ColliderShapeValue.cuboid, halfExtents: [...wall.halfExtents] } },
    ).unwrap();
  }

  const player = world.spawn(
    { component: Transform, data: { pos: [...(options.playerPos ?? PLAYER_START)] } },
    { component: RigidBody, data: { type: RigidBodyTypeValue.kinematic } },
    { component: Collider, data: { shape: ColliderShapeValue.capsule, radius: PLAYER_RADIUS, halfHeight: PLAYER_HALF_HEIGHT } },
    { component: CharacterController, data: {} },
  ).unwrap();

  let crateEntity: typeof player | undefined;
  if (options.crate) {
    const tuning = pushableBodyTuning();
    crateEntity = world.spawn(
      { component: Transform, data: { pos: [...options.crate.pos] } },
      {
        component: RigidBody,
        data: {
          type: RigidBodyTypeValue.dynamic,
          mass: options.crate.massKg,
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
          halfExtents: [...options.crate.halfExtents],
          friction: tuning.friction,
          restitution: tuning.restitution,
        },
      },
    ).unwrap();
  }

  world.update(PLAYER_FIXED_DT_SECONDS).unwrap();
  let verticalSpeed = 0;

  function stepControl(input: {
    forward?: number;
    lateral?: number;
    slowing?: boolean;
    jump?: boolean;
    horizontalSpeedScale?: number;
    useLegacyV15?: boolean;
  } = {}) {
    const forward = input.forward ?? 0;
    const lateral = input.lateral ?? 0;
    const slowing = input.slowing ?? false;
    const jump = input.jump ?? false;
    const horizontalSpeedScale = input.horizontalSpeedScale ?? 1;
    const grounded = world.get(player, CharacterController).unwrap().grounded;
    let dx: number;
    let dz: number;
    if (input.useLegacyV15) {
      const mag = Math.max(1, Math.hypot(forward, lateral));
      if (jump && grounded) verticalSpeed = 4.3;
      verticalSpeed = Math.max(verticalSpeed - 0.18, -12);
      if (grounded) verticalSpeed = Math.max(verticalSpeed, -0.4);
      const spd = (slowing ? 0.051 * 0.24 : 0.051) * horizontalSpeedScale / mag;
      dx = lateral * spd;
      dz = -forward * spd;
    } else {
      const res = computePlayerLocomotionStep({
        forward,
        lateral,
        lookingYaw: 0,
        slowing,
        horizontalSpeedScale,
        grounded,
        jump,
        verticalSpeed,
      });
      verticalSpeed = res.nextVerticalSpeed;
      dx = res.dx;
      dz = res.dz;
    }

    physics.moveAndSlide(player, vec3.create(dx, verticalSpeed * PLAYER_FIXED_DT_SECONDS, dz), {
      applyImpulsesToDynamicBodies: true,
    });

    if (crateEntity !== undefined && options.crate && Math.hypot(dx, dz) > 1e-4) {
      const pAfter = world.get(player, Transform).unwrap().pos;
      const motion = physics.getBodyMotion(crateEntity);
      const propPos = motion.ok ? motion.value.position : world.get(crateEntity, Transform).unwrap().pos;
      const propVel = motion.ok ? motion.value.linearVelocity : ([0, 0, 0] as const);
      const push = computePushableImpulse({
        playerPos: [pAfter[0], pAfter[1], pAfter[2]],
        playerRadius: PLAYER_RADIUS,
        playerHalfHeight: PLAYER_HALF_HEIGHT,
        moveDx: dx,
        moveDz: dz,
        propPos: [propPos[0], propPos[1], propPos[2]],
        propHalfExtents: options.crate.halfExtents,
        propMassKg: options.crate.massKg,
        propLinearVelocity: [propVel[0], propVel[1], propVel[2]],
      });
      if (push.shouldPush) {
        physics.wakeBody(crateEntity);
        physics.applyBodyImpulse(crateEntity, push.impulse);
      }
    }

    world.update(PLAYER_FIXED_DT_SECONDS).unwrap();
    propagateTransforms(world).unwrap();
    const nowGrounded = world.get(player, CharacterController).unwrap().grounded;
    if (nowGrounded) verticalSpeed = 0;
    const pos = [...world.get(player, Transform).unwrap().pos] as [number, number, number];
    const cratePos = crateEntity !== undefined
      ? ([...world.get(crateEntity, Transform).unwrap().pos] as [number, number, number])
      : null;
    return {
      tick: world.getResource(FixedTime).tick,
      pos,
      grounded: nowGrounded,
      verticalSpeed,
      cratePos,
    };
  }

  function dispose() {
    release();
    (ctx as { dispose?: () => void }).dispose?.();
  }

  return { stepControl, dispose };
}

test('P0-LOCOMOTION: A/B flat walk (1s = 60 ticks), Shift 24%, and water/surface multiplier', async () => {
  const rigA = await createLocomotionRig();
  const rigB = await createLocomotionRig();
  const rigSlow = await createLocomotionRig();
  const rigWater = await createLocomotionRig();
  try {
    // Settle on ground 1 tick
    const startA = rigA.stepControl({ useLegacyV15: true }).pos[2];
    const startB = rigB.stepControl().pos[2];
    const startSlow = rigSlow.stepControl().pos[2];
    const startWater = rigWater.stepControl().pos[2];

    let endA = startA, endB = startB, endSlow = startSlow, endWater = startWater;
    for (let t = 0; t < 60; t++) {
      endA = rigA.stepControl({ forward: 1, useLegacyV15: true }).pos[2];
      endB = rigB.stepControl({ forward: 1 }).pos[2];
      endSlow = rigSlow.stepControl({ forward: 1, slowing: true }).pos[2];
      endWater = rigWater.stepControl({ forward: 1, horizontalSpeedScale: 0.65 }).pos[2];
    }

    const walkA = startA - endA;
    const walkB = startB - endB;
    const slowB = startSlow - endSlow;
    const waterB = startWater - endWater;

    assert.ok(Math.abs(walkA - 3.06) < 0.05, `V15 baseline 1s walk expected ~3.06m, got ${walkA}`);
    assert.ok(Math.abs(walkB - PLAYER_WALK_SPEED_MPS) < 0.05, `aligned 1s walk expected ~5.00m, got ${walkB}`);
    assert.ok(Math.abs(slowB - PLAYER_WALK_SPEED_MPS * PLAYER_SLOW_MULTIPLIER) < 0.03,
      `Shift 24% 1s walk expected ~1.20m, got ${slowB}`);
    assert.ok(Math.abs((slowB / walkB) - PLAYER_SLOW_MULTIPLIER) < 0.005, 'Shift ratio must stay 24%');
    assert.ok(Math.abs((waterB / walkB) - 0.65) < 0.005, 'water/surface horizontalSpeedScale must be preserved');
  } finally {
    rigA.dispose();
    rigB.dispose();
    rigSlow.dispose();
    rigWater.dispose();
  }
});

test('P0-LOCOMOTION: A/B single jump apex height and air duration match UE 5.0m/s + -9.8m/s² without ground clipping', async () => {
  async function measureJump(useLegacyV15: boolean) {
    const rig = await createLocomotionRig();
    try {
      const base = rig.stepControl({ useLegacyV15 });
      const baseY = base.pos[1];
      let maxY = baseY;
      let airTicks = 0;
      let landed = false;
      for (let t = 0; t < 120; t++) {
        const s = rig.stepControl({ jump: t === 0, useLegacyV15 });
        if (s.pos[1] > maxY) maxY = s.pos[1];
        if (!s.grounded) airTicks++;
        else if (airTicks > 0) {
          landed = true;
          // Ground foot clearance check: no clipping below y=0
          const footY = s.pos[1] - (PLAYER_RADIUS + PLAYER_HALF_HEIGHT);
          assert.ok(footY >= -0.02, `landed foot clipped ground: ${footY}`);
          break;
        }
      }
      assert.equal(landed, true, 'player must land cleanly');
      return { apexMeters: maxY - baseY, airTicks, airSeconds: airTicks * PLAYER_FIXED_DT_SECONDS };
    } finally {
      rig.dispose();
    }
  }

  const jumpA = await measureJump(true);
  const jumpB = await measureJump(false);
  const theoreticalUeApex = (PLAYER_JUMP_VELOCITY_MPS ** 2) / (2 * PLAYER_GRAVITY_MPS2);

  assert.ok(jumpA.apexMeters > 0.75 && jumpA.apexMeters < 0.90, `V15 baseline apex expected ~0.82m, got ${jumpA.apexMeters}`);
  assert.ok(Math.abs(jumpB.apexMeters - theoreticalUeApex) < 0.08,
    `aligned apex expected ~${theoreticalUeApex.toFixed(3)}m, got ${jumpB.apexMeters.toFixed(3)}m`);
  assert.ok(jumpB.airSeconds >= 0.95 && jumpB.airSeconds <= 1.08,
    `aligned jump air duration expected ~1.02s, got ${jumpB.airSeconds.toFixed(3)}s`);
});

test('P0-LOCOMOTION: pillar collision, house doorway pass-through, 18kg crate push, and deterministic same-candidate replay', async () => {
  // 1. Tree trunk / pillar collision at [0.125, 0.79, 4.0] with halfExtents [0.18, 0.8, 0.18]
  const pillarRig = await createLocomotionRig({
    playerPos: [0.125, 0.54, 5.2],
    pillar: { pos: [0.125, 0.79, 4.0], halfExtents: [0.18, 0.8, 0.18] },
  });
  try {
    let finalZ = 5.2;
    for (let t = 0; t < 60; t++) finalZ = pillarRig.stepControl({ forward: 1 }).pos[2];
    const minAllowedZ = 4.0 + 0.18 + PLAYER_RADIUS - 0.02;
    assert.ok(finalZ >= minAllowedZ, `player clipped into pillar: finalZ=${finalZ} < ${minAllowedZ}`);
  } finally {
    pillarRig.dispose();
  }

  // 2. House south wall doorway opening (exact regionsForHouse coordinates: x in [-0.5, 0.75], y in [0, 2.0], z in [2.5, 2.75])
  const doorwayRig = await createLocomotionRig({
    playerPos: [0.125, 0.54, 4.0],
    doorwayWalls: [
      { pos: [-1.5, 1.125, 2.625], halfExtents: [1.0, 1.125, 0.125] }, // [-2.5, -0.5]
      { pos: [1.625, 1.125, 2.625], halfExtents: [0.875, 1.125, 0.125] }, // [0.75, 2.5]
      { pos: [0.125, 2.125, 2.625], halfExtents: [0.625, 0.125, 0.125] }, // lintel [2.0, 2.25]
    ],
  });
  try {
    let finalZ = 4.0;
    for (let t = 0; t < 40; t++) finalZ = doorwayRig.stepControl({ forward: 1 }).pos[2];
    assert.ok(finalZ < 1.5, `player must pass cleanly through house doorway, got finalZ=${finalZ}`);
  } finally {
    doorwayRig.dispose();
  }

  // 3. Pushing 18kg crate at 5.0m/s walk speed: pushes smoothly, no clipping, settles on ground
  const crateRig = await createLocomotionRig({
    playerPos: [0.125, 0.54, 3.6],
    crate: { pos: [0.125, 0.375, 2.5], halfExtents: [0.375, 0.375, 0.375], massKg: 18 },
  });
  try {
    let last = crateRig.stepControl();
    for (let t = 0; t < 60; t++) last = crateRig.stepControl({ forward: 1 });
    assert.ok(last.cratePos![2] < 1.3, `crate should push cleanly at 5.0m/s walk, got z=${last.cratePos![2]}`);
    assert.ok(last.pos[2] >= last.cratePos![2] + 0.375 + PLAYER_RADIUS - 0.04, 'player must not clip through crate');
  } finally {
    crateRig.dispose();
  }

  // 4. Deterministic same-candidate replay
  async function runTrace() {
    const rig = await createLocomotionRig();
    try {
      let s = rig.stepControl();
      for (let t = 0; t < 30; t++) s = rig.stepControl({ forward: 1, jump: t === 5 });
      for (let t = 0; t < 30; t++) s = rig.stepControl({ forward: 1, slowing: true });
      for (let t = 0; t < 30; t++) s = rig.stepControl();
      return s.pos;
    } finally {
      rig.dispose();
    }
  }
  assert.deepEqual(await runTrace(), await runTrace(), 'same-candidate fixed-step replay must be bit-for-bit identical');
});
