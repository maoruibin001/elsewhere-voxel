import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createWorldContext, World } from '@forgeax/engine/ecs';
import { vec3 } from '@forgeax/engine/math';
import {
  CharacterController, Collider, ColliderShapeValue, PhysicsWorldResource, RigidBody, RigidBodyTypeValue,
} from '@forgeax/engine/physics';
import { createRapier3DPhysicsWorld, loadRapier3D, registerPhysicsSystems } from '@forgeax/engine/physics-rapier3d';
import { scenePlugin, Transform } from '@forgeax/engine/scene';
import { compileGridLgg } from 'file:///Users/maoruibin/.codex/worktrees/elsewhere-core-integration-qa/elsewhere-voxel/src/content/internal/grid-lgg.ts';
import type { LggModule, LggPlan } from 'file:///Users/maoruibin/.codex/worktrees/elsewhere-core-integration-qa/elsewhere-voxel/src/contracts/command.ts';
import type { StoredStructureFill } from 'file:///Users/maoruibin/.codex/worktrees/elsewhere-core-integration-qa/elsewhere-voxel/src/contracts/services/world.ts';
import { repairStairTraversalBounded } from 'file:///Users/maoruibin/.codex/worktrees/elsewhere-core-integration-qa/elsewhere-voxel/src/world/internal/stair-traversal.ts';
import {
  legacyBrokenTwoStoreyInnFixture,
  validStraightStairLoftFixture,
  validTwoStoreyInnFixture,
} from 'file:///Users/maoruibin/.codex/worktrees/elsewhere-core-integration-qa/elsewhere-voxel/src/world/internal/stair-traversal-fixtures.ts';

const CELL = 0.25;
const CAPSULE_RADIUS = 0.23;
const CAPSULE_HALF_HEIGHT = 0.26;
const CAPSULE_FOOT_OFFSET = CAPSULE_RADIUS + CAPSULE_HALF_HEIGHT; // 0.49m

const allowedMaterials = new Set([
  'stone', 'limestone', 'brick', 'wood', 'metal', 'steel', 'bronze', 'brass',
  'plaster', 'sandstone', 'terracotta', 'slate', 'clay', 'glass', 'grass',
  'water', 'soil', 'concrete', 'armor', 'emissive', 'fabric',
]);

async function createInnPhysicsWorld(plan: LggPlan, modules: readonly LggModule[], startPos: [number, number, number], walkStepMeters: number) {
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

  function walk(dirX: number, dirZ: number, ticks: number) {
    let vy = 0;
    for (let i = 0; i < ticks; i++) {
      const grounded = world.get(player, CharacterController).unwrap().grounded;
      vy = Math.max(vy - 0.18, -12);
      if (grounded) vy = Math.max(vy, -0.4);
      physics.moveAndSlide(player, vec3.create(dirX * walkStepMeters, vy / 60, dirZ * walkStepMeters));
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


const observations = [];
for (const [label,shape] of [
  ['valid',validTwoStoreyInnFixture()],
  ['legacy',(()=>{const raw=legacyBrokenTwoStoreyInnFixture();const fixed=repairStairTraversalBounded(raw.plan,raw.modules);if(!fixed.ok)throw Error('repair');return fixed;})()],
] as const) {
  for(const speed of [0.051,5/60]) {
    for(const x of [1.10, 1.35, 1.5]) {
      const sim = await createInnPhysicsWorld(shape.plan,shape.modules,[x,0.9901,0.87],speed);
      const bend=sim.walk(0,-1,110);
      observations.push({label,speed,x,bend});
      sim.close();
    }
  }
}
console.log(JSON.stringify(observations,null,2));
