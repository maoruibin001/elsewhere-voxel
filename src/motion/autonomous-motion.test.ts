import assert from 'node:assert/strict';
import test from 'node:test';
import {
  AutonomousMotionService,
  birdCorridorBounds,
  defaultBirdFlightIntent,
  defaultPonyTrotIntent,
  defaultPonyWalkIntent,
  defaultStaticMotionIntent,
  ponyRoamCorridorBounds,
  validateAutonomousMotionIntent,
  type AutonomousMotionHost,
} from '../contracts/autonomous-motion.ts';
import type { Aabb, Vec3 } from '../contracts/world.ts';
import { bootstrap } from '../kernel/index.ts';
import { module as motionModule } from './index.ts';

function aabbIntersects(a: Aabb, b: Aabb): boolean {
  return (
    a.min[0] < b.max[0] &&
    b.min[0] < a.max[0] &&
    a.min[1] < b.max[1] &&
    b.min[1] < a.max[1] &&
    a.min[2] < b.max[2] &&
    b.min[2] < a.max[2]
  );
}

function makeObstacleHost(options: {
  obstacles?: readonly Aabb[];
  groundHeight?: (x: number, z: number) => number | null;
  worldBoundsMeters?: Aabb;
  onActorStepped?: AutonomousMotionHost['onActorStepped'];
}): AutonomousMotionHost {
  const obstacles = options.obstacles ?? [];
  const groundHeight = options.groundHeight ?? (() => 0);
  return {
    worldBoundsMeters: options.worldBoundsMeters ?? { min: [-60, -4, -60], max: [60, 48, 60] },
    sampleGroundHeight: groundHeight,
    onActorStepped: options.onActorStepped,
    sweepAabb(originMeters: Vec3, motionMeters: Vec3, halfExtentsMeters: Vec3) {
      const targetX = originMeters[0] + motionMeters[0];
      const targetY = originMeters[1] + motionMeters[1];
      const targetZ = originMeters[2] + motionMeters[2];
      const sweptBox: Aabb = {
        min: [
          Math.min(originMeters[0], targetX) - halfExtentsMeters[0],
          Math.min(originMeters[1], targetY) - halfExtentsMeters[1],
          Math.min(originMeters[2], targetZ) - halfExtentsMeters[2],
        ],
        max: [
          Math.max(originMeters[0], targetX) + halfExtentsMeters[0],
          Math.max(originMeters[1], targetY) + halfExtentsMeters[1],
          Math.max(originMeters[2], targetZ) + halfExtentsMeters[2],
        ],
      };
      for (let i = 0; i < obstacles.length; i++) {
        if (aabbIntersects(sweptBox, obstacles[i]!)) {
          return { ok: true, blocked: true, hitFraction: 0 };
        }
      }
      return { ok: true, blocked: false };
    },
  };
}

test('constrained motion intent validator accepts valid intents and rejects arbitrary scripts or out-of-range fields', () => {
  assert.equal(validateAutonomousMotionIntent(defaultStaticMotionIntent).ok, true);
  assert.equal(validateAutonomousMotionIntent(defaultPonyWalkIntent).ok, true);
  assert.equal(validateAutonomousMotionIntent(defaultPonyTrotIntent).ok, true);
  assert.equal(validateAutonomousMotionIntent(defaultBirdFlightIntent).ok, true);
  assert.equal(validateAutonomousMotionIntent({ kind: 'ground-gait' }).ok, true);
  assert.equal(validateAutonomousMotionIntent({ kind: 'low-flight', pattern: 'figure8' }).ok, true);

  assert.equal(validateAutonomousMotionIntent({ kind: 'script', code: 'while(true){}' }).ok, false);
  assert.equal(validateAutonomousMotionIntent({ kind: 'ground-gait', script: 'velocity_m_s 99 0 0' }).ok, false);
  assert.equal(validateAutonomousMotionIntent({ kind: 'static', speedMetersPerSecond: 1 }).ok, false);
  assert.equal(validateAutonomousMotionIntent({ kind: 'ground-gait', speedMetersPerSecond: 50 }).ok, false);
  assert.equal(validateAutonomousMotionIntent({ kind: 'low-flight', altitudeMeters: 0.2 }).ok, false);
  assert.equal(validateAutonomousMotionIntent({ kind: 'low-flight', flapPeriodTicks: 2 }).ok, false);
});

test('motion ModuleDef claims zero duplicate capabilities and drives actors solely from kernel fixed-step', async () => {
  assert.equal(motionModule.capabilities, undefined);
  let steppedCallbacks = 0;
  const rt = await bootstrap([motionModule], { seed: 7 });
  const motion = rt.read(AutonomousMotionService);
  motion.bindHost(
    makeObstacleHost({
      onActorStepped: () => { steppedCallbacks += 1; },
    }),
  );

  const upserted = motion.upsertActor({
    structureId: 'structure-static-pony',
    intent: defaultStaticMotionIntent,
    originMeters: [2, 0.75, 3],
    halfExtentsMeters: [0.4, 0.75, 0.9],
    yawQuarter: 0,
  });
  assert.equal(upserted.ok, true);

  rt.stepTo(240);
  assert.equal(steppedCallbacks, 240);
  const after = motion.readActor('structure-static-pony');
  assert.ok(after);
  assert.equal(after.state, 'static');
  assert.equal(after.phaseTick, 0);
  assert.deepEqual(after.positionMeters, [2, 0.75, 3]);
});

test('ground pony autonomous gait moves with zero input, stays grounded, avoids obstacles, and stops when boxed in', async () => {
  const rt = await bootstrap([motionModule], { seed: 11 });
  const motion = rt.read(AutonomousMotionService);

  const wallObstacle: Aabb = { min: [0.8, 0, -2], max: [1.8, 2.5, 4] };
  motion.bindHost(
    makeObstacleHost({
      obstacles: [wallObstacle],
      groundHeight: (x, z) => (Math.abs(x) <= 20 && Math.abs(z) <= 20 ? 0.25 : null),
    }),
  );

  assert.equal(
    motion.upsertActor({
      structureId: 'structure-pony-1',
      intent: defaultPonyWalkIntent,
      originMeters: [0, 1.0, 0],
      halfExtentsMeters: [0.375, 0.75, 0.9],
      yawQuarter: 0,
      seed: 101,
    }).ok,
    true,
  );

  for (let tick = 1; tick <= 180; tick++) {
    rt.stepTo(tick);
    const state = motion.readActor('structure-pony-1');
    assert.ok(state);
    assert.ok(Math.abs(state.positionMeters[1] - 1.0) < 1e-6);
    const ponyBox: Aabb = {
      min: [
        state.positionMeters[0] - state.halfExtentsMeters[0],
        state.positionMeters[1] - state.halfExtentsMeters[1],
        state.positionMeters[2] - state.halfExtentsMeters[2],
      ],
      max: [
        state.positionMeters[0] + state.halfExtentsMeters[0],
        state.positionMeters[1] + state.halfExtentsMeters[1],
        state.positionMeters[2] + state.halfExtentsMeters[2],
      ],
    };
    assert.equal(aabbIntersects(ponyBox, wallObstacle), false, `pony clipped obstacle at tick ${tick}`);
  }

  const movedPony = motion.readActor('structure-pony-1');
  assert.ok(movedPony);
  assert.ok(movedPony.phaseTick > 100);
  assert.ok(Math.hypot(movedPony.positionMeters[0], movedPony.positionMeters[2]) > 0.5);

  // Tightly boxed-in pony (< 1 step clearance on all 4 sides) must settle to 'stopped' without moving.
  const rtBoxed = await bootstrap([motionModule], { seed: 11 });
  const boxedMotion = rtBoxed.read(AutonomousMotionService);
  boxedMotion.bindHost(
    makeObstacleHost({
      obstacles: [
        { min: [-2, 0, -2], max: [2, 3, -0.605] },
        { min: [-2, 0, 0.605], max: [2, 3, 2] },
        { min: [-2, 0, -2], max: [-0.38, 3, 2] },
        { min: [0.38, 0, -2], max: [2, 3, 2] },
      ],
    }),
  );
  boxedMotion.upsertActor({
    structureId: 'structure-pony-boxed',
    intent: { ...defaultPonyWalkIntent, stopWhenBlockedTicks: 20 },
    originMeters: [0, 0.75, 0],
    halfExtentsMeters: [0.375, 0.75, 0.6],
    yawQuarter: 0,
    seed: 202,
  });
  rtBoxed.stepTo(30);
  const boxed = boxedMotion.readActor('structure-pony-boxed');
  assert.ok(boxed);
  assert.equal(boxed.state, 'stopped');
  assert.equal(boxed.phaseTick, 0);
  assert.deepEqual(boxed.positionMeters, [0, 0.75, 0]);
});

test('low-altitude bird flies in safe airspace, respects obstacle clearance, and supports figure8', async () => {
  const rt = await bootstrap([motionModule], { seed: 19 });
  const motion = rt.read(AutonomousMotionService);
  motion.bindHost(makeObstacleHost({ groundHeight: () => 0 }));

  assert.equal(
    motion.upsertActor({
      structureId: 'structure-bird-1',
      intent: { ...defaultBirdFlightIntent, pattern: 'figure8' },
      originMeters: [0, 3.2, 0],
      halfExtentsMeters: [1.1, 0.375, 0.875],
      yawQuarter: 0,
      seed: 303,
    }).ok,
    true,
  );

  rt.stepTo(120);
  const bird = motion.readActor('structure-bird-1');
  assert.ok(bird);
  assert.equal(bird.state, 'moving');
  assert.equal(bird.phaseTick, 120);
  assert.ok(bird.positionMeters[1] >= 1.8);
  assert.ok(Math.hypot(bird.positionMeters[0], bird.positionMeters[2]) > 0.25);

  const corridor = birdCorridorBounds({ min: [-1, 3, -1], max: [1, 3.75, 1] }, defaultBirdFlightIntent);
  assert.ok(corridor.max[0] - corridor.min[0] > defaultBirdFlightIntent.radiusMeters * 2);
  const ponyCorridor = ponyRoamCorridorBounds({ min: [-0.5, 0, -0.5], max: [0.5, 1.5, 0.5] }, defaultPonyWalkIntent);
  assert.ok(ponyCorridor.max[0] > 1.5);
});

test('save/restore persistence and deterministic replay produce identical pose and phase', async () => {
  const host = makeObstacleHost({ groundHeight: () => 0 });

  const rtA = await bootstrap([motionModule], { seed: 42 });
  const motionA = rtA.read(AutonomousMotionService);
  motionA.bindHost(host);
  motionA.upsertActor({
    structureId: 'structure-pony-replay',
    intent: defaultPonyTrotIntent,
    originMeters: [1, 0.75, -2],
    halfExtentsMeters: [0.375, 0.75, 0.9],
    yawQuarter: 1,
    seed: 404,
  });
  motionA.upsertActor({
    structureId: 'structure-bird-replay',
    intent: defaultBirdFlightIntent,
    originMeters: [-2, 3.4, 1],
    halfExtentsMeters: [1.1, 0.375, 0.875],
    yawQuarter: 2,
    seed: 505,
  });

  rtA.stepTo(90);
  const serialized = motionA.serialize();
  rtA.stepTo(210);
  const continuousSnapshot = motionA.exportSnapshot();

  const rtB = await bootstrap([motionModule], { seed: 42 });
  const motionB = rtB.read(AutonomousMotionService);
  motionB.bindHost(host);
  assert.equal(motionB.deserialize(serialized).ok, true);
  rtB.stepTo(120);

  assert.deepEqual(motionB.listActors(), continuousSnapshot.actors);
});
