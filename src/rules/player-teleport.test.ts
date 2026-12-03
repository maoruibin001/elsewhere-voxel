import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { test } from 'node:test';
import { createWorldContext, World } from '@forgeax/engine/ecs';
import { vec3 } from '@forgeax/engine/math';
import { CharacterController, Collider, ColliderShapeValue, PhysicsWorldResource, RigidBody, RigidBodyTypeValue } from '@forgeax/engine/physics';
import { createRapier3DPhysicsWorld, loadRapier3D, registerPhysicsSystems } from '@forgeax/engine/physics-rapier3d';
import { scenePlugin, Transform } from '@forgeax/engine/scene';
import type { Ref } from '../contracts/world.ts';
import { bootstrap } from '../kernel/index.ts';
import { PlayerTeleportService, type PlayerTeleportHost, type PlayerTeleportRequest, type TeleportFeet } from '../contracts/services/player-teleport.ts';
import { module as rulesModule } from './index.ts';

const worldId = 'teleport-courtyard';
const targets = {
  clear: [2, 0, 2],
  blocked: [0.38, 0, -2],
  unsupported: [20, 0, 20],
  snap: [-2, 2, 2],
  airborne: [2, 2, 2],
} satisfies Record<string, TeleportFeet>;
const initialMomentum = 2.75;
const targetRef = (entityId: string): Ref => ({ worldId, entityId });
const makeRequest = (requestId: string, target: string, allowAirborne?: true): PlayerTeleportRequest => ({
  requestId,
  authorization: {
    worldId, sessionEpoch: 4, worldRevision: 9, target: targetRef(target),
    origin: 'ui.text', rawText: '现在把我送到庭院边', ...(allowAirborne && { allowAirborne }),
  },
});

async function createNativeCourtyard() {
  const rapier = await loadRapier3D();
  if ('code' in rapier) throw rapier;
  const world = new World();
  await createWorldContext(world, [scenePlugin()]);
  const physics = createRapier3DPhysicsWorld(rapier);
  world.insertResource(PhysicsWorldResource, physics);
  const releasePhysics = registerPhysicsSystems(world);
  const fixedBody = { component: RigidBody, data: { type: RigidBodyTypeValue.static } };
  const ground = world.spawn(
    { component: Transform, data: { pos: [0, -0.125, 0] } }, fixedBody,
    { component: Collider, data: { shape: ColliderShapeValue.cuboid, halfExtents: [6, 0.125, 6] } },
  ).unwrap();
  const pillar = world.spawn(
    { component: Transform, data: { pos: [0, 1, -2] } }, fixedBody,
    { component: Collider, data: { shape: ColliderShapeValue.cuboid, halfExtents: [0.25, 1, 0.25] } },
  ).unwrap();
  const sensor = world.spawn(
    { component: Transform, data: { pos: [20, -0.125, 20] } }, fixedBody,
    { component: Collider, data: { shape: ColliderShapeValue.cuboid, halfExtents: [2, 0.125, 2], isSensor: true } },
  ).unwrap();
  const player = world.spawn(
    { component: Transform, data: { pos: [-3, 0.54, 0] } },
    { component: RigidBody, data: { type: RigidBodyTypeValue.kinematic } },
    { component: Collider, data: { shape: ColliderShapeValue.capsule, radius: 0.23, halfHeight: 0.26 } },
    { component: CharacterController, data: {} },
  ).unwrap();
  world.update(1 / 60).unwrap();
  const references = new Map<number, Ref>([[ground, targetRef('slab')], [pillar, targetRef('pillar')]]);
  const excludeEntities = [player, sensor];
  const rayOrigin = vec3.create();
  const move = vec3.create();
  const down = vec3.create(0, -1, 0);
  const shape = { kind: 'capsule', radius: 0.23, halfHeight: 0.26 } as const;
  const stamp = { worldId, sessionEpoch: 4, worldRevision: 9 };
  const halfHeight = 0.49;
  let verticalMomentum = initialMomentum;
  let moveCount = 0;
  let tickSeenByMove = 0;
  let fixedTick = 0;
  let rejectLanding = false;
  function readFeet(out: TeleportFeet) {
    const { pos } = world.get(player, Transform).unwrap();
    out[0] = pos[0]!;
    out[1] = pos[1]! - halfHeight;
    out[2] = pos[2]!;
    return halfHeight;
  }
  const host: PlayerTeleportHost = {
    readStamp(out) {
      Object.assign(out, stamp);
      return true;
    },
    readPlayerFeet: readFeet,
    readTargetFeet(ref, out) {
      if (!Object.hasOwn(targets, ref.entityId)) return 'missing';
      const feet = targets[ref.entityId as keyof typeof targets];
      out[0] = feet[0];
      out[1] = feet[1];
      out[2] = feet[2];
      return 'ok';
    },
    overlapCapsule(center, out) {
      const hits = physics.sweepShape({ origin: center, motion: [0, 0, 0], shape, excludeEntities, includeSensors: false,
        maxHits: 16 });
      if (!hits.ok || hits.value.truncated) return 'unavailable';
      if (hits.value.hits.length === 0) return 'clear';
      out.ref = references.get(hits.value.hits[0]!.entity) ?? null;
      return 'blocked';
    },
    raycastDown(from, reach, out) {
      rayOrigin[0] = from[0];
      rayOrigin[1] = from[1];
      rayOrigin[2] = from[2];
      const hit = physics.raycast(rayOrigin, down, reach, undefined, { excludeEntities });
      if (!hit) return 'miss';
      out.yMeters = hit.point[1]!;
      out.upNormal = hit.normal[1]!;
      out.ref = references.get(hit.entity) ?? null;
      return 'hit';
    },
    commitLanding(center, grounded, feetOut) {
      const original = vec3.clone(world.get(player, Transform).unwrap().pos);
      const originalGrounded = world.get(player, CharacterController).unwrap().grounded;
      move[0] = center[0] + (rejectLanding ? 0.02 : 0);
      rejectLanding = false;
      move[1] = center[1];
      move[2] = center[2];
      physics.synchronizeCharacter(player, { position: move, grounded });
      readFeet(feetOut);
      if (Math.hypot(feetOut[0] - center[0], feetOut[1] + halfHeight - center[1], feetOut[2] - center[2]) > 0.01) {
        physics.synchronizeCharacter(player, { position: original, grounded: originalGrounded });
        return false;
      }
      moveCount++;
      tickSeenByMove = fixedTick;
      verticalMomentum = 0;
      return true;
    },
  };
  const kernel = await bootstrap([rulesModule, {
    id: 'teleport-courtyard-fixture',
    install(ctx) {
      ctx.schedule({ id: 'courtyard.clock', phase: 'admit', order: -1, run(step) { fixedTick = step.simTick; } });
    },
  }], { clock: () => 0 });
  const session = kernel.read(PlayerTeleportService).bind(host);

  function observe() {
    const feet: TeleportFeet = [0, 0, 0];
    readFeet(feet);
    return { feet, grounded: world.get(player, CharacterController).unwrap().grounded, verticalMomentum, moveCount,
      tickSeenByMove };
  }

  return {
    kernel, session, observe, stamp,
    rejectNextLanding() { rejectLanding = true; },
    close() {
      kernel.dispose();
      releasePhysics();
      physics.dispose();
    },
  };
}

test('the actual Rapier capsule rejects a blocker and missing floor, then lands with the tracked foot position', async () => {
  const courtyard = await createNativeCourtyard();
  try {
    const initial = courtyard.observe();
    const blocked = courtyard.session.request(makeRequest('blocked-1', 'blocked'));
    assert.deepEqual(courtyard.observe(), initial);
    courtyard.kernel.stepTo(1);
    const blockedReceipt = await blocked;
    assert.equal(blockedReceipt.reason, 'BLOCKED');
    assert.deepEqual(blockedReceipt.blockerRef, targetRef('pillar'));
    assert.deepEqual(courtyard.observe(), initial);
    const unsupported = courtyard.session.request(makeRequest('unsupported-1', 'unsupported'));
    courtyard.kernel.stepTo(2);
    const unsupportedReceipt = await unsupported;
    assert.equal(unsupportedReceipt.reason, 'NO_SUPPORT');
    assert.deepEqual(courtyard.observe(), initial);
    const move = makeRequest('move-1', 'clear');
    const accepted = courtyard.session.request(move);
    assert.equal(courtyard.session.request(move), accepted);
    assert.deepEqual(courtyard.observe(), initial);
    courtyard.kernel.stepTo(3);
    const landed = await accepted;
    assert.equal(landed.status, 'applied');
    assert.equal(landed.simTick, 3);
    assert.deepEqual(landed.supportRef, targetRef('slab'));
    assert.deepEqual(landed.fromFeetMeters, initial.feet);
    assert.deepEqual(landed.landedFeetMeters, courtyard.observe().feet);
    assert.ok(landed.landingErrorMeters! <= 0.01);
    assert.equal(courtyard.observe().verticalMomentum, 0);
    assert.equal(courtyard.observe().tickSeenByMove, 3);
    assert.equal(courtyard.session.request(move), accepted);
    assert.equal((await courtyard.session.request(makeRequest('move-1', 'snap'))).reason, 'REQUEST_MISMATCH');
    courtyard.kernel.stepTo(4);
    assert.equal(courtyard.observe().moveCount, 1);
  } finally {
    courtyard.close();
  }
});

test('snap and explicit airborne keep the intended horizontal point and replay with identical native readbacks', async () => {
  const first = await createNativeCourtyard();
  const replay = await createNativeCourtyard();
  const sequence = [makeRequest('snap-1', 'snap'), makeRequest('airborne-1', 'airborne', true), makeRequest('land-1', 'clear')];
  try {
    const outcomes = [];
    for (const [index, request] of sequence.entries()) {
      const left = first.session.request(request);
      const right = replay.session.request(request);
      first.kernel.stepTo(index + 1);
      replay.kernel.stepTo(index + 1);
      const result = await left;
      assert.equal(result.status, 'applied');
      assert.deepEqual(result, await right);
      assert.deepEqual(first.observe(), replay.observe());
      outcomes.push(result);
    }
    assert.ok(outcomes[0]?.snappedFeetMeters && Math.abs(outcomes[0].snappedFeetMeters[1] - 0.01) < 1e-5);
    assert.equal(outcomes[1]?.snappedFeetMeters, null);
    assert.equal(outcomes[1]?.supported, false);
    assert.ok(outcomes[1]?.landedFeetMeters && Math.abs(outcomes[1].landedFeetMeters[1] - 2.01) < 1e-5);
  } finally {
    first.close();
    replay.close();
  }
});

test('a native landing off by more than a centimetre rolls back position and keeps momentum', async () => {
  const courtyard = await createNativeCourtyard();
  try {
    const original = courtyard.observe();
    courtyard.rejectNextLanding();
    const receipt = courtyard.session.request(makeRequest('offset', 'clear'));
    courtyard.kernel.stepTo(1);
    assert.equal((await receipt).reason, 'LANDING_FAILED');
    assert.deepEqual(courtyard.observe(), original);
  } finally {
    courtyard.close();
  }
});

test('blank authorizations, changed scope, missing references and teardown preserve native state', async () => {
  const courtyard = await createNativeCourtyard();
  try {
    const initial = courtyard.observe();
    const request = makeRequest('no-authority', 'clear');
    const invalid = await courtyard.session.request({ ...request, authorization: { ...request.authorization, rawText: '  ' } });
    assert.equal(invalid.reason, 'INVALID_REQUEST');
    const moved = courtyard.session.request(makeRequest('stale', 'clear'));
    courtyard.stamp.worldRevision++;
    courtyard.kernel.stepTo(1);
    assert.equal((await moved).reason, 'STALE_SCOPE');
    courtyard.stamp.worldRevision--;
    const gone = courtyard.session.request(makeRequest('deleted', 'gone'));
    courtyard.kernel.stepTo(2);
    assert.equal((await gone).reason, 'TARGET_GONE');
    const pending = courtyard.session.request(makeRequest('aborted', 'clear'));
    assert.equal((await courtyard.session.request(makeRequest('busy', 'clear'))).reason, 'BUSY');
    courtyard.session.close();
    assert.equal((await pending).reason, 'CANCELLED');
    courtyard.kernel.stepTo(3);
    assert.deepEqual(courtyard.observe(), initial);
  } finally {
    courtyard.close();
  }
});

const reportPath = process.env.EW_J_TELEPORT_CPU_REPORT;
test('sample the cold submission and native admit latency together', { skip: !reportPath }, async () => {
  const courtyard = await createNativeCourtyard();
  const raw: number[] = [];
  const path: { simTick: number; feet: TeleportFeet }[] = [];
  try {
    for (let tick = 1; tick <= 340; tick++) {
      const request = makeRequest('native-perf-' + tick, tick % 2 === 0 ? 'clear' : 'snap');
      const start = process.hrtime.bigint();
      const pending = courtyard.session.request(request);
      courtyard.kernel.stepTo(tick);
      const result = await pending;
      const milliseconds = Number(process.hrtime.bigint() - start) / 1e6;
      assert.equal(result.status, 'applied');
      if (tick > 40) {
        raw.push(milliseconds);
        path.push({ simTick: tick, feet: courtyard.observe().feet });
      }
    }
    const sorted = raw.slice().sort((a, b) => a - b);
    const percentile = (quantile: number) => sorted[Math.ceil(sorted.length * quantile) - 1];
    writeFileSync(reportPath!, JSON.stringify({
      scope: 'actual fixed SDK Rapier test fixture, cold submission to observed native teleport receipt',
      samples: raw.length, warmup: 40, p50Ms: percentile(0.50), p95Ms: percentile(0.95),
      rawMs: raw, path, realModelCalls: 0,
    }, null, 2) + '\n');
  } finally {
    courtyard.close();
  }
});
