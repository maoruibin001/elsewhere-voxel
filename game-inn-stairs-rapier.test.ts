import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createWorldContext, World } from '@forgeax/engine/ecs';
import { vec3 } from '@forgeax/engine/math';
import {
  CharacterController, Collider, ColliderShapeValue, PhysicsWorldResource, RigidBody, RigidBodyTypeValue,
} from '@forgeax/engine/physics';
import { createRapier3DPhysicsWorld, loadRapier3D, registerPhysicsSystems } from '@forgeax/engine/physics-rapier3d';
import { scenePlugin, Transform } from '@forgeax/engine/scene';
import { compileGridLgg } from './src/content/internal/grid-lgg.ts';
import type { LggModule, LggPlan } from './src/contracts/command.ts';
import type { StoredStructureFill } from './src/contracts/services/world.ts';
import { repairStairTraversalBounded } from './src/world/internal/stair-traversal.ts';
import {
  legacyBrokenTwoStoreyInnFixture,
  validStraightStairLoftFixture,
  validTwoStoreyInnFixture,
} from './src/world/internal/stair-traversal-fixtures.ts';

const CELL = 0.25;
const CAPSULE_RADIUS = 0.23;
const CAPSULE_HALF_HEIGHT = 0.26;
const CAPSULE_FOOT_OFFSET = CAPSULE_RADIUS + CAPSULE_HALF_HEIGHT; // 0.49m
const DEFAULT_BROWSER_STEP_METERS = 0.051; // ~3.06 m/s ordinary fixed-60hz browser speed
const WALK_STEP_METERS = 5.0 / 60; // 0.08333 m/tick reference speed, no jump, no crouch
const allowedMaterials = new Set([
  'stone', 'limestone', 'brick', 'wood', 'metal', 'steel', 'bronze', 'brass',
  'plaster', 'sandstone', 'terracotta', 'slate', 'clay', 'glass', 'grass',
  'water', 'soil', 'concrete', 'armor', 'emissive', 'fabric',
]);

async function createInnPhysicsWorld(plan: LggPlan, modules: readonly LggModule[], startPos: [number, number, number]) {
  const compiled = compileGridLgg(plan, modules, { worldRevision: 1, allowedMaterials });
  assert.equal(compiled.ok, true, compiled.ok ? '' : compiled.message);
  if (!compiled.ok) throw new Error(compiled.message);

  const world = new World();
  const worldContext = await createWorldContext(world, [scenePlugin()]);
  const rapier = await loadRapier3D();
  if ('code' in rapier) throw rapier;
  const physics = createRapier3DPhysicsWorld(rapier);
  world.insertResource(PhysicsWorldResource, physics);
  const releasePhysics = registerPhysicsSystems(world);

  // Ground plane
  world.spawn(
    { component: Transform, data: { pos: [0, -0.125, 0] } },
    { component: RigidBody, data: { type: RigidBodyTypeValue.static } },
    { component: Collider, data: { shape: ColliderShapeValue.cuboid, halfExtents: [64, 0.125, 64] } },
  ).unwrap();

  // Structure static boxes
  for (const op of compiled.patch.ops as readonly StoredStructureFill[]) {
    const cx = (op.aabb.min[0] + op.aabb.max[0]) * CELL / 2;
    const cy = (op.aabb.min[1] + op.aabb.max[1]) * CELL / 2;
    const cz = (op.aabb.min[2] + op.aabb.max[2]) * CELL / 2;
    const hx = (op.aabb.max[0] - op.aabb.min[0]) * CELL / 2;
    const hy = (op.aabb.max[1] - op.aabb.min[1]) * CELL / 2;
    const hz = (op.aabb.max[2] - op.aabb.min[2]) * CELL / 2;
    world.spawn(
      { component: Transform, data: { pos: [cx, cy, cz] } },
      { component: RigidBody, data: { type: RigidBodyTypeValue.static } },
      { component: Collider, data: { shape: ColliderShapeValue.cuboid, halfExtents: [hx, hy, hz] } },
    ).unwrap();
  }

  const player = world.spawn(
    { component: Transform, data: { pos: startPos } },
    { component: RigidBody, data: { type: RigidBodyTypeValue.kinematic } },
    { component: Collider, data: { shape: ColliderShapeValue.capsule, radius: CAPSULE_RADIUS, halfHeight: CAPSULE_HALF_HEIGHT } },
    { component: CharacterController, data: {} },
  ).unwrap();

  const step = () => world.update(1 / 60).unwrap();
  step();

  function walk(dirX: number, dirZ: number, ticks: number, stepMeters = WALK_STEP_METERS) {
    let vy = 0;
    for (let i = 0; i < ticks; i++) {
      const grounded = world.get(player, CharacterController).unwrap().grounded;
      vy = Math.max(vy - 0.18, -12);
      if (grounded) vy = Math.max(vy, -0.4);
      physics.moveAndSlide(player, vec3.create(dirX * stepMeters, vy / 60, dirZ * stepMeters));
      step();
      if (world.get(player, CharacterController).unwrap().grounded) vy = 0;
    }
    const [x, y, z] = world.get(player, Transform).unwrap().pos;
    const grounded = world.get(player, CharacterController).unwrap().grounded;
    return { x, y, z, feetY: y - CAPSULE_FOOT_OFFSET, grounded };
  }

  function close() {
    releasePhysics();
    worldContext.dispose?.();
  }

  return { walk, close };
}

test('negative Rapier physics proof: raw legacy broken inn 0.50m first tread blocks fixed 0.30m-step capsule', async () => {
  const { plan, modules } = legacyBrokenTwoStoreyInnFixture();
  const sim = await createInnPhysicsWorld(plan, modules, [0, 0.54, 2.10]);
  try {
    sim.walk(0, -1, 15);
    const stuck = sim.walk(1, 0, 30);
    assert.ok(stuck.feetY < 0.45, `raw broken inn should block climb at 1F, got feetY=${stuck.feetY}`);
  } finally {
    sim.close();
  }
});

test('positive Rapier physics proof: valid wood-stone inn and repaired legacy inn reach 2F (~2.75m) via normal WASD without jumping', async () => {
  const legacy = legacyBrokenTwoStoreyInnFixture();
  const repaired = repairStairTraversalBounded(legacy.plan, legacy.modules);
  assert.equal(repaired.ok, true);
  if (!repaired.ok) return;

  for (const [label, sample] of [
    ['valid-two-storey-inn', validTwoStoreyInnFixture()],
    ['repaired-legacy-inn', { plan: repaired.plan, modules: repaired.modules }],
  ] as const) {
    const sim = await createInnPhysicsWorld(sample.plan, sample.modules, [0, 0.54, 2.10]);
    try {
      const foyer = sim.walk(0, -1, 15);
      assert.ok(foyer.feetY >= 0.20 && foyer.feetY <= 0.30, `${label}: expected 1F foyer (~0.25m), got ${foyer.feetY}`);
      const tread1 = sim.walk(1, 0, 22);
      assert.ok(tread1.feetY >= 0.45 && tread1.feetY <= 0.56, `${label}: expected tread-1 (~0.50m), got ${tread1.feetY}`);
      const corner = sim.walk(0, -1, 26);
      assert.ok(corner.feetY >= 1.20 && corner.feetY <= 1.32, `${label}: expected corner landing (~1.25m), got ${corner.feetY}`);
      const top = sim.walk(-1, 0, 38);
      assert.ok(top.feetY >= 2.45 && top.feetY <= 2.58, `${label}: expected top landing (~2.50m), got ${top.feetY}`);
      const deck = sim.walk(0, 1, 20);
      assert.equal(deck.grounded, true, `${label}: expected grounded on 2F`);
      assert.ok(deck.feetY >= 2.70 && deck.feetY <= 2.82, `${label}: expected 2F deck (~2.75m), got ${deck.feetY}`);
    } finally {
      sim.close();
    }
  }
});

test('positive Rapier physics proof: non-isomorphic straight-stair loft reaches 2F (~2.25m) via normal WASD without jumping', async () => {
  const { plan, modules } = validStraightStairLoftFixture();
  const sim = await createInnPhysicsWorld(plan, modules, [-2.0, 0.54, 1.85]);
  try {
    const backLeft = sim.walk(0, -1, 32);
    assert.ok(backLeft.feetY >= 0.20 && backLeft.feetY <= 0.30, `loft foyer expected ~0.25m, got ${backLeft.feetY}`);
    const topLanding = sim.walk(1, 0, 56);
    assert.equal(topLanding.grounded, true);
    assert.ok(topLanding.feetY >= 2.20 && topLanding.feetY <= 2.32, `loft 2F expected ~2.25m, got ${topLanding.feetY}`);
  } finally {
    sim.close();
  }
});

test('negative Rapier physics proof: pre-fix flush inner corner stalls at z~-0.26m for x=1.10 at both 0.051m and 0.08333m/tick', async () => {
  const base = validTwoStoreyInnFixture();
  const flushCornerPlan: LggPlan = {
    ...base.plan,
    planId: 'pre-fix-flush-inner-corner-inn',
    modules: base.plan.modules.map(mod => {
      if (mod.moduleId === 'stair-landing-4') return { ...mod, bounds: { min: [4, 1, -5], max: [7, 5, -2] } };
      if (mod.moduleId === 'stair-tread-5') return { ...mod, bounds: { min: [2, 1, -5], max: [4, 6, -2] } };
      if (mod.moduleId === 'stair-tread-6') return { ...mod, bounds: { min: [0, 1, -5], max: [2, 7, -2] } };
      if (mod.moduleId === 'stair-tread-7') return { ...mod, bounds: { min: [-2, 1, -5], max: [0, 8, -2] } };
      if (mod.moduleId === 'stair-tread-8') return { ...mod, bounds: { min: [-4, 1, -5], max: [-2, 9, -2] } };
      if (mod.moduleId === 'stair-landing-9') return { ...mod, bounds: { min: [-7, 1, -5], max: [-4, 10, -2] } };
      return mod;
    }),
  };
  for (const stepMeters of [DEFAULT_BROWSER_STEP_METERS, WALK_STEP_METERS] as const) {
    const sim = await createInnPhysicsWorld(flushCornerPlan, base.modules, [1.10, 0.50 + CAPSULE_FOOT_OFFSET, 0.907]);
    try {
      const stalled = sim.walk(0, -1, 96, stepMeters);
      assert.ok(stalled.z > -0.35 && stalled.z < -0.20, `expected stall near z=-0.26m at speed=${stepMeters}, got z=${stalled.z}`);
      assert.ok(stalled.feetY < 1.08, `expected pre-fix inner lane to stall below corner landing, got feetY=${stalled.feetY}`);
    } finally {
      sim.close();
    }
  }
});

test('positive Rapier physics proof: valid and repaired inn clear corner and reach 2F across x=1.10/1.35/1.50 at default 0.051m and 0.08333m/tick', async () => {
  const legacy = legacyBrokenTwoStoreyInnFixture();
  const repaired = repairStairTraversalBounded(legacy.plan, legacy.modules);
  assert.equal(repaired.ok, true);
  if (!repaired.ok) return;

  for (const [label, sample] of [
    ['valid-two-storey-inn', validTwoStoreyInnFixture()],
    ['repaired-legacy-inn', { plan: repaired.plan, modules: repaired.modules }],
  ] as const) {
    for (const stepMeters of [DEFAULT_BROWSER_STEP_METERS, WALK_STEP_METERS] as const) {
      for (const relX of [1.10, 1.35, 1.50] as const) {
        const sim = await createInnPhysicsWorld(sample.plan, sample.modules, [relX, 0.50 + CAPSULE_FOOT_OFFSET, 0.907]);
        try {
          const bend = sim.walk(0, -1, 96, stepMeters);
          assert.equal(bend.grounded, true, `${label} speed=${stepMeters} x=${relX}: expected grounded on corner landing`);
          assert.ok(bend.z <= -0.81, `${label} speed=${stepMeters} x=${relX}: expected past corner into landing, got z=${bend.z}`);
          assert.ok(bend.feetY >= 1.20 && bend.feetY <= 1.32,
            `${label} speed=${stepMeters} x=${relX}: expected corner landing (1.20..1.32m), got feetY=${bend.feetY}`);
          const top = sim.walk(-1, 0, 125, stepMeters);
          assert.ok(top.feetY >= 2.45 && top.feetY <= 2.58,
            `${label} speed=${stepMeters} x=${relX}: expected top landing (2.45..2.58m), got feetY=${top.feetY}`);
          const deck = sim.walk(0, 1, 70, stepMeters);
          assert.equal(deck.grounded, true, `${label} speed=${stepMeters} x=${relX}: expected grounded on 2F`);
          assert.ok(deck.feetY >= 2.70 && deck.feetY <= 2.82,
            `${label} speed=${stepMeters} x=${relX}: expected 2F deck (2.70..2.82m), got feetY=${deck.feetY}`);
        } finally {
          sim.close();
        }
      }
    }
  }
});
