import assert from 'node:assert/strict';
import test from 'node:test';
import {
  AutonomousMotionService,
  birdGeometry,
  birdTemplateBounds,
  defaultBirdFlightIntent,
  defaultPonyWalkIntent,
  defaultStaticMotionIntent,
  ponyGeometry,
  ponyStandardX,
  ponyStandardY,
  ponyStandardZ,
  ponyV2Geometries,
  type PonySize,
} from '../src/contracts/autonomous-motion.ts';
import type { StoredStructureFill } from '../src/contracts/services/world.ts';
import type { Vec3 } from '../src/contracts/world.ts';
import { bootstrap } from '../src/kernel/index.ts';
import { module as motionModule } from '../src/motion/index.ts';
import { createAutonomousMotionHost, type AutonomousMotionStructure } from './autonomous-motion-host.ts';
import {
  birdWingQuaternion,
  composeYawRollQuaternion,
  ponyLegQuaternion,
  splitBirdRig,
  splitPonyRig,
} from './autonomous-motion-rig.ts';

function rotateQuarter([x, y, z]: Vec3, yaw: 0 | 1 | 2 | 3): Vec3 {
  switch (yaw) {
    case 0: return [x, y, z];
    case 1: return [z, y, -x];
    case 2: return [-x, y, -z];
    case 3: return [-z, y, x];
  }
}

function buildPonyStructure(
  size: PonySize,
  yawQuarter: 0 | 1 | 2 | 3,
  motionIntent: AutonomousMotionStructure['motionIntent'] = defaultStaticMotionIntent,
): AutonomousMotionStructure {
  const pivotCells: Vec3 = [8, 0, -4];
  const mapPoint = (pt: Vec3): Vec3 =>
    size === 'small' ? [...pt] : [ponyStandardX[pt[0] + 1]!, ponyStandardY[pt[1]]!, ponyStandardZ[pt[2] + 4]!];
  const ops: StoredStructureFill[] = ponyGeometry.map((part) => {
    const a = rotateQuarter(mapPoint(part.min), yawQuarter);
    const b = rotateQuarter(mapPoint(part.max), yawQuarter);
    return {
      type: 'fillBox',
      materialId: 'clay',
      aabb: {
        min: [pivotCells[0] + Math.min(a[0], b[0]), pivotCells[1] + Math.min(a[1], b[1]), pivotCells[2] + Math.min(a[2], b[2])],
        max: [pivotCells[0] + Math.max(a[0], b[0]), pivotCells[1] + Math.max(a[1], b[1]), pivotCells[2] + Math.max(a[2], b[2])],
      },
    };
  });
  return {
    id: 'structure-1',
    houseUndoDepth: 0,
    ops,
    name: '小马',
    pose: { pivotCells, yawQuarter },
    mobility: 'static',
    motionIntent,
  };
}

function buildBirdStructure(
  yawQuarter: 0 | 1 | 2 | 3,
  motionIntent: AutonomousMotionStructure['motionIntent'] = defaultBirdFlightIntent,
): AutonomousMotionStructure {
  const pivotCells: Vec3 = [4, 12, 6];
  const ops: StoredStructureFill[] = birdGeometry.map((part) => {
    const a = rotateQuarter(part.min, yawQuarter);
    const b = rotateQuarter(part.max, yawQuarter);
    return {
      type: 'fillBox',
      materialId: part.materialId,
      aabb: {
        min: [
          pivotCells[0] + Math.min(a[0], b[0]),
          pivotCells[1] + Math.min(a[1], b[1]) - birdTemplateBounds.min[1],
          pivotCells[2] + Math.min(a[2], b[2]),
        ],
        max: [
          pivotCells[0] + Math.max(a[0], b[0]),
          pivotCells[1] + Math.max(a[1], b[1]) - birdTemplateBounds.min[1],
          pivotCells[2] + Math.max(a[2], b[2]),
        ],
      },
    };
  });
  return {
    id: 'structure-2',
    houseUndoDepth: 0,
    ops,
    name: '小鸟',
    pose: { pivotCells, yawQuarter },
    mobility: 'flying',
    motionIntent,
  };
}

test('splitPonyRig and splitBirdRig preserve all ops across yaw quarters', () => {
  for (const size of ['small', 'standard'] as const) {
    for (const yaw of [0, 1, 2, 3] as const) {
      const rig = splitPonyRig(buildPonyStructure(size, yaw));
      assert.ok(rig);
      assert.equal(rig.legs.length, 4);
      assert.equal(rig.body.length + rig.legs.length, ponyGeometry.length);
    }
  }
  for (const yaw of [0, 1, 2, 3] as const) {
    const rig = splitBirdRig(buildBirdStructure(yaw));
    assert.ok(rig);
    assert.equal(rig.wings.length, 2);
    assert.equal(rig.body.length + rig.wings.length, birdGeometry.length);
  }
});

test('ponyLegQuaternion and birdWingQuaternion are deterministic, symmetric, and identity when inactive', () => {
  assert.deepEqual(ponyLegQuaternion([1, 0, 0], 'front-left', 12, 48, 'walk', false), [0, 0, 0, 1]);
  assert.deepEqual(birdWingQuaternion([0, 0, 1], 'left-wing', 6, 18, false), [0, 0, 0, 1]);

  const fl = ponyLegQuaternion([1, 0, 0], 'front-left', 12, 48, 'walk', true);
  const fr = ponyLegQuaternion([1, 0, 0], 'front-right', 12, 48, 'walk', true);
  const rr = ponyLegQuaternion([1, 0, 0], 'rear-right', 12, 48, 'walk', true);
  assert.ok(Math.abs(fl[0] - rr[0]) < 1e-9);
  assert.ok(Math.abs(fl[0] + fr[0]) < 1e-9);

  const lw = birdWingQuaternion([0, 0, 1], 'left-wing', 4, 18, true);
  const rw = birdWingQuaternion([0, 0, 1], 'right-wing', 4, 18, true);
  assert.ok(Math.abs(lw[2] + rw[2]) < 1e-9);

  const composed = composeYawRollQuaternion(Math.PI / 2, -0.2);
  assert.ok(Math.abs(Math.hypot(composed[0], composed[1], composed[2], composed[3]) - 1) < 1e-9);
});

test('autonomous-motion-host mounts native bodies & articulated parts and syncs transforms on kernel fixed-step', async () => {
  const rt = await bootstrap([motionModule], { seed: 3 });
  const service = rt.read(AutonomousMotionService);
  let nextId = 1;
  const bodies = new Map<number, [number, number, number]>();
  const partQuats = new Map<number, [number, number, number, number]>();
  const seenKinds = new Set<string>();

  const host = createAutonomousMotionHost({
    service,
    worldBoundsMeters: { min: [-60, -4, -60], max: [60, 48, 60] },
    sampleGroundHeight: () => 0,
    sweepCuboid: (_o, _m, _h, _e, kind) => {
      if (kind) seenKinds.add(kind);
      return { ok: true, blocked: false };
    },
    hasBody: (id) => bodies.has(id),
    readBodyPos: (id) => bodies.get(id) ?? null,
    spawnBody: (_ops, center) => {
      const body = nextId++;
      bodies.set(body, [center[0], center[1], center[2]]);
      return { body, meshHandle: nextId++ };
    },
    spawnPart: () => {
      const entity = nextId++;
      partQuats.set(entity, [0, 0, 0, 1]);
      return { entity, meshHandle: nextId++ };
    },
    setTransform: (entity, pos) => {
      bodies.set(entity, [pos[0], pos[1], pos[2]]);
    },
    setLocalQuat: (entity, quat) => {
      partQuats.set(entity, [quat[0], quat[1], quat[2], quat[3]]);
    },
    despawnEntity: (entity) => {
      bodies.delete(entity);
      partQuats.delete(entity);
    },
  });

  // Static pony must NOT be mounted as autonomous; walking pony and flying bird MUST mount with 4 legs & 2 wings.
  const staticPony = { ...buildPonyStructure('small', 0, defaultStaticMotionIntent), id: 'structure-99' as const };
  const walkingPony = buildPonyStructure('small', 0, defaultPonyWalkIntent);
  const flyingBird = buildBirdStructure(0, defaultBirdFlightIntent);

  assert.equal(host.syncStructures([staticPony, walkingPony, flyingBird]), true);
  rt.stepTo(60);

  const obs = host.observe();
  assert.equal(obs.length, 2);
  const ponyObs = obs.find((o) => o.id === 'structure-1');
  const birdObs = obs.find((o) => o.id === 'structure-2');
  assert.ok(ponyObs && birdObs);
  assert.equal(ponyObs.partCount, 4);
  assert.equal(birdObs.partCount, 2);
  assert.equal(ponyObs.phaseTick, 60);
  assert.equal(birdObs.phaseTick, 60);
  assert.ok(partQuats.size === 6);
  assert.equal(seenKinds.has('ground-gait'), true);
  assert.equal(seenKinds.has('low-flight'), true);

  host.dispose();
  assert.equal(bodies.size, 0);
});

test('host ownership prevents stale or failed candidate dispose from unbinding the active scene host', async () => {
  const rt = await bootstrap([motionModule], { seed: 9 });
  const service = rt.read(AutonomousMotionService);
  let nextId = 1;
  function makeStubHost(autoBind: boolean) {
    const bodies = new Map<number, [number, number, number]>();
    const host = createAutonomousMotionHost(
      {
        service,
        worldBoundsMeters: { min: [-60, -4, -60], max: [60, 48, 60] },
        sampleGroundHeight: () => 0,
        sweepCuboid: () => ({ ok: true, blocked: false }),
        hasBody: (id) => bodies.has(id),
        readBodyPos: (id) => bodies.get(id) ?? null,
        spawnBody: (_ops, center) => {
          const body = nextId++;
          bodies.set(body, [center[0], center[1], center[2]]);
          return { body, meshHandle: nextId++ };
        },
        spawnPart: () => ({ entity: nextId++, meshHandle: nextId++ }),
        setTransform: (entity, pos) => { bodies.set(entity, [pos[0], pos[1], pos[2]]); },
        setLocalQuat: () => {},
        despawnEntity: (entity) => { bodies.delete(entity); },
      },
      { autoBind },
    );
    return { host, bodies };
  }

  const pony = buildPonyStructure('small', 0, defaultPonyWalkIntent);

  // Active scene A
  const sceneA = makeStubHost(true);
  sceneA.host.syncStructures([pony]);
  rt.stepTo(20);
  const posA20 = sceneA.host.observe()[0]!.renderPos;

  // Failed candidate C (autoBind: false) prepares and disposes without activating -> A must stay active
  const failedC = makeStubHost(false);
  failedC.host.syncStructures([pony]);
  failedC.host.dispose();
  rt.stepTo(40);
  const posA40 = sceneA.host.observe()[0]!.renderPos;
  assert.notDeepEqual(posA40, posA20, 'disposing failed candidate must not freeze active scene A');

  // Successful switch A -> B: B activates, then old A disposes -> B must keep moving
  const sceneB = makeStubHost(false);
  sceneB.host.syncStructures([pony]);
  assert.ok(sceneB.host.activate() > 0);
  sceneA.host.dispose();
  const posB40 = sceneB.host.observe()[0]!.renderPos;
  rt.stepTo(60);
  const posB60 = sceneB.host.observe()[0]!.renderPos;
  assert.notDeepEqual(posB60, posB40, 'disposing old scene A after handoff must not freeze new scene B');
  sceneB.host.dispose();
});

function buildPonyV2Structure(
  size: PonySize,
  yawQuarter: 0 | 1 | 2 | 3,
  id: `structure-${number}` = 'structure-3',
  motionIntent: AutonomousMotionStructure['motionIntent'] = defaultPonyWalkIntent,
): AutonomousMotionStructure {
  const pivotCells: Vec3 = [12, 0, -6];
  const parts = ponyV2Geometries[size];
  const ops: StoredStructureFill[] = parts.map((part) => {
    const a = rotateQuarter(part.min, yawQuarter);
    const b = rotateQuarter(part.max, yawQuarter);
    return {
      type: 'fillBox',
      materialId: part.role === 'hoof' ? 'slate' : part.role === 'mane' ? 'soil' : part.role === 'muzzle' ? 'sandstone' : 'clay',
      aabb: {
        min: [pivotCells[0] + Math.min(a[0], b[0]), pivotCells[1] + Math.min(a[1], b[1]), pivotCells[2] + Math.min(a[2], b[2])],
        max: [pivotCells[0] + Math.max(a[0], b[0]), pivotCells[1] + Math.max(a[1], b[1]), pivotCells[2] + Math.max(a[2], b[2])],
      },
    };
  });
  return {
    id,
    houseUndoDepth: 0,
    ops,
    name: '小马',
    pose: { pivotCells, yawQuarter },
    mobility: 'static',
    motionIntent,
  };
}

test('splitPonyRig supports pony-v2 (4 multi-box legs + body) while preserving legacy pony-v1 and replay', async () => {
  for (const size of ['small', 'standard'] as const) {
    for (const yaw of [0, 1, 2, 3] as const) {
      const rig = splitPonyRig(buildPonyV2Structure(size, yaw));
      assert.ok(rig);
      assert.equal(rig.size, size);
      assert.equal(rig.legs.length, 4);
      assert.ok(rig.legs.every((leg) => leg.ops.length === 2));
      const totalOps = rig.body.length + rig.legs.reduce((sum, leg) => sum + leg.ops.length, 0);
      assert.equal(totalOps, ponyV2Geometries[size].length);
    }
  }

  const rt = await bootstrap([motionModule], { seed: 11 });
  const service = rt.read(AutonomousMotionService);
  let nextId = 1;
  const bodies = new Map<number, [number, number, number]>();
  const host = createAutonomousMotionHost({
    service,
    worldBoundsMeters: { min: [-60, -4, -60], max: [60, 48, 60] },
    sampleGroundHeight: () => 0,
    sweepCuboid: () => ({ ok: true, blocked: false }),
    hasBody: (id) => bodies.has(id),
    readBodyPos: (id) => bodies.get(id) ?? null,
    spawnBody: (_ops, center) => {
      const body = nextId++;
      bodies.set(body, [center[0], center[1], center[2]]);
      return { body, meshHandle: nextId++ };
    },
    spawnPart: () => ({ entity: nextId++, meshHandle: nextId++ }),
    setTransform: (entity, pos) => { bodies.set(entity, [pos[0], pos[1], pos[2]]); },
    setLocalQuat: () => {},
    despawnEntity: (entity) => { bodies.delete(entity); },
  });

  const legacyV1 = buildPonyStructure('standard', 0, defaultPonyWalkIntent);
  const sculptedV2 = buildPonyV2Structure('standard', 0, 'structure-3', defaultPonyWalkIntent);
  const staticV2 = buildPonyV2Structure('small', 1, 'structure-4', defaultStaticMotionIntent);
  assert.equal(host.syncStructures([legacyV1, sculptedV2, staticV2]), true);
  rt.stepTo(60);
  const obs = host.observe();
  assert.equal(obs.length, 2);
  for (const id of ['structure-1', 'structure-3'] as const) {
    const item = obs.find((o) => o.id === id);
    assert.ok(item);
    assert.equal(item.partCount, 4);
    assert.equal(item.phaseTick, 60);
  }
  const serialized = service.serialize();
  assert.equal(service.deserialize(serialized).ok, true);
  assert.equal(service.readActor('structure-1')?.phaseTick, 60);
  assert.equal(service.readActor('structure-3')?.phaseTick, 60);
  host.dispose();
});
