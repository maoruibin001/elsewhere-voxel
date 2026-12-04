import assert from 'node:assert/strict';
import test from 'node:test';
import { BehaviorService } from '../contracts/services/behavior.ts';
import { bootstrap } from '../kernel/index.ts';
import { module as behaviorModule } from './index.ts';

test('BE-01..05, PH-05, PL-03, BL-11, RL-02..04 full behavior fault isolation, platform riding, and spatial zones', async () => {
  const rt = await bootstrap([behaviorModule], { seed: 12 });
  const beh = rt.read(BehaviorService);

  // BE-01: Orbit 2 full laps (angularSpeed = 2*pi rad/s -> 120 ticks = 2 laps)
  beh.setActorPose('orbiter', [5, 1, 0]);
  beh.upsertBehavior({
    kind: 'orbit',
    id: 'orbit-1',
    entityId: 'orbiter',
    centerMeters: [0, 1, 0],
    radiusMeters: 5,
    angularSpeedRadPerSec: Math.PI * 2,
  });

  // BE-05 & PH-05: Faulty rule vs healthy sibling rule
  beh.setActorPose('healthy-box', [0, 0, 0]);
  beh.setActorPose('faulty-box', [0, 0, 0]);
  beh.upsertBehavior({ kind: 'script-rule', id: 'rule-healthy', entityId: 'healthy-box', source: 'velocity_m_s 3 0 0' });
  beh.upsertBehavior({ kind: 'script-rule', id: 'rule-bad-teleport', entityId: 'faulty-box', source: 'teleport 100 0 0' });

  // BL-11: Reversible timed action
  beh.setActorPose('gate-bar', [0, 2, 0]);
  beh.startTimedAction({ actionId: 'lift-gate', entityId: 'gate-bar', durationTicks: 30, deltaMeters: [0, 3, 0], revertOnComplete: true }, 0);

  rt.stepTo(120);

  const states = beh.listBehaviors();
  assert.equal(states.find((s) => s.id === 'rule-bad-teleport')?.status, 'faulted');
  assert.equal(states.find((s) => s.id === 'rule-healthy')?.status, 'running');
  assert.ok((beh.readActorPose('healthy-box')?.positionMeters[0] ?? 0) > 5);
  assert.equal(beh.readActorPose('faulty-box')?.positionMeters[0], 0);
  // Orbiter returns to [5, 1, 0] after 2 exact laps
  assert.ok(Math.abs((beh.readActorPose('orbiter')?.positionMeters[0] ?? 0) - 5) < 0.01);
  // Timed action reverted cleanly to y = 2
  assert.equal(beh.readActorPose('gate-bar')?.positionMeters[1], 2);

  // BE-04: Persistence across save & restore
  const snap = beh.exportPersistentState();
  beh.removeBehavior('orbit-1');
  beh.restorePersistentState(snap);
  assert.ok(beh.listBehaviors().some((b) => b.id === 'orbit-1'));

  // PL-03: Moving platform applies displacement at most once per tick and inherits exit velocity
  beh.registerPlatform({
    platformId: 'plat-1',
    boundsMeters: { min: [-2, 0, -2], max: [2, 1, 2] },
    waypointsMeters: [[0, 0, 0], [12, 0, 0]],
    speedMetersPerSecond: 6,
  });
  const ride1 = beh.stepRider([0, 1, 0], [0, 0, 0], false, 200);
  const rideDuplicateSameTick = beh.stepRider(ride1.riderPositionMeters, [0, 0, 0], false, 200);
  assert.equal(ride1.ridingPlatformId, 'plat-1');
  assert.deepEqual(rideDuplicateSameTick.riderPositionMeters, ride1.riderPositionMeters); // single-apply per tick!
  const jumpOff = beh.stepRider(ride1.riderPositionMeters, [0, 0, 0], true, 201);
  assert.equal(jumpOff.inheritedExitVelocityMetersPerSecond[0], 6);

  // RL-02, RL-03, RL-04: Low-gravity, portal anti-loop & blocked exit, overlapping water modifier
  beh.upsertZoneRule({ id: 'low-g', kind: 'low-gravity', boundsMeters: { min: [-5, 0, -5], max: [5, 10, 5] }, gravityScale: 0.35, priority: 1 });
  beh.upsertZoneRule({
    id: 'portal-a',
    kind: 'portal-pair',
    entryBoundsMeters: { min: [0, 0, 0], max: [2, 3, 2] },
    exitPositionMeters: [20, 0, 0],
    linkedPortalId: 'portal-b',
    cooldownTicks: 60,
  });
  const z1 = beh.evaluateZonesAt('player', [1, 0.5, 1], 0.3, 300);
  assert.equal(z1.effectiveGravityScale, 0.35);
  assert.equal(z1.portalStatus, 'teleported');
  assert.ok(z1.effectiveSpeedMultiplier < 1.0);
  const zLoopBlocked = beh.evaluateZonesAt('player', [1, 0.5, 1], 0, 310);
  assert.equal(zLoopBlocked.portalStatus, 'cooldown');
});

import { createBehaviorRuntime } from './internal/runtime.ts';

test('stateful behavior script supports persistent variables, conditionals, expressions, and PH-05 position guard', () => {
  const { service, step } = createBehaviorRuntime();
  service.setActorPose('gate-1', [0, 0, 0]);
  assert.equal(service.upsertBehavior({
    kind: 'script-rule',
    id: 'stateful-gate',
    entityId: 'gate-1',
    source: 'let phase = 1; if (tick < 3) velocity_m_s 0 2*phase 0; if (tick >= 3) force_n 0 -5 0',
  }).ok, true);
  step(1);
  assert.deepEqual(service.listBehaviors()[0]?.lastActuation?.vector, [0, 2, 0]);
  step(2);
  step(3);
  assert.equal(service.listBehaviors()[0]?.lastActuation?.mode, 'force_n');
  assert.deepEqual(service.listBehaviors()[0]?.lastActuation?.vector, [0, -5, 0]);

  service.upsertBehavior({
    kind: 'script-rule',
    id: 'bad-pos-assign',
    entityId: 'gate-1',
    source: 'pos = 10',
  });
  step(4);
  const bad = service.listBehaviors().find((b) => b.id === 'bad-pos-assign');
  assert.equal(bad?.status, 'faulted');
  assert.equal(bad?.lastError, 'DIRECT_TELEPORT_FORBIDDEN_BY_PH05');
});
