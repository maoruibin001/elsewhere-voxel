import {
  birdGeometry,
  birdTemplateBounds,
  birdWingPartIds,
  ponyGeometry,
  ponyLegPartIds,
  ponyStandardX,
  ponyStandardY,
  ponyStandardZ,
  ponyV2Geometries,
  type AutonomousMotionGaitStyle,
  type BirdWingPartId,
  type PonyLegPartId,
  type PonySize,
  type Quat,
} from '../src/contracts/autonomous-motion.ts';
import type { StoredStructure, StoredStructureFill } from '../src/contracts/services/world.ts';
import type { Aabb, Vec3 } from '../src/contracts/world.ts';

const cellMeters = 0.25;
const TWO_PI = Math.PI * 2;
const ponyLegSet = new Set<string>(ponyLegPartIds);
const birdWingSet = new Set<string>(birdWingPartIds);

export interface ArticulatedPartSpec<PartId extends string> {
  readonly partId: PartId;
  readonly ops: readonly StoredStructureFill[];
  readonly pivotMeters: Vec3;
  readonly axis: Vec3;
}

export interface PonyArticulatedRig {
  readonly size: PonySize;
  readonly body: readonly StoredStructureFill[];
  readonly legs: readonly ArticulatedPartSpec<PonyLegPartId>[];
}

export interface BirdArticulatedRig {
  readonly body: readonly StoredStructureFill[];
  readonly wings: readonly ArticulatedPartSpec<BirdWingPartId>[];
}

function rotateQuarter([x, y, z]: Vec3, yaw: 0 | 1 | 2 | 3): Vec3 {
  switch (yaw) {
    case 0: return [x, y, z];
    case 1: return [z, y, -x];
    case 2: return [-x, y, -z];
    case 3: return [-z, y, x];
  }
}

function aabbKey({ min, max }: Aabb): string {
  return [...min, ...max].join(':');
}

function ponyPoint(point: Vec3, size: PonySize): Vec3 {
  if (size === 'small') return [...point];
  return [ponyStandardX[point[0] + 1]!, ponyStandardY[point[1]]!, ponyStandardZ[point[2] + 4]!];
}

function trySplitPonyV1Size(entry: StoredStructure, size: PonySize): PonyArticulatedRig | undefined {
  if (!entry.pose || entry.ops.length !== ponyGeometry.length) return undefined;
  const { pivotCells, yawQuarter } = entry.pose;
  function worldCells(local: Vec3): Vec3 {
    const mapped = ponyPoint(local, size);
    const [x, y, z] = rotateQuarter(mapped, yawQuarter);
    return [pivotCells[0] + x, pivotCells[1] + y, pivotCells[2] + z];
  }

  const actual = new Map(entry.ops.map((op) => [aabbKey(op.aabb), op]));
  const body: StoredStructureFill[] = [];
  const legs: ArticulatedPartSpec<PonyLegPartId>[] = [];
  const legAxis = rotateQuarter([1, 0, 0], yawQuarter);

  for (const part of ponyGeometry) {
    const a = worldCells(part.min);
    const b = worldCells(part.max);
    const box: Aabb = {
      min: [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.min(a[2], b[2])],
      max: [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.max(a[2], b[2])],
    };
    const op = actual.get(aabbKey(box));
    if (!op) return undefined;
    if (ponyLegSet.has(part.id)) {
      const pivotMeters: Vec3 = [
        ((box.min[0] + box.max[0]) * 0.5) * cellMeters,
        box.max[1] * cellMeters,
        ((box.min[2] + box.max[2]) * 0.5) * cellMeters,
      ];
      legs.push({ partId: part.id as PonyLegPartId, ops: [op], pivotMeters, axis: legAxis });
    } else {
      body.push(op);
    }
  }
  return { size, body, legs };
}

function trySplitPonyV2Size(entry: StoredStructure, size: PonySize): PonyArticulatedRig | undefined {
  const parts = ponyV2Geometries[size];
  if (!entry.pose || entry.ops.length !== parts.length) return undefined;
  const { pivotCells, yawQuarter } = entry.pose;
  function worldCells(local: Vec3): Vec3 {
    const [x, y, z] = rotateQuarter(local, yawQuarter);
    return [pivotCells[0] + x, pivotCells[1] + y, pivotCells[2] + z];
  }

  const actual = new Map(entry.ops.map((op) => [aabbKey(op.aabb), op]));
  const body: StoredStructureFill[] = [];
  const legOps = new Map<PonyLegPartId, StoredStructureFill[]>();
  const legAxis = rotateQuarter([1, 0, 0], yawQuarter);

  for (const part of parts) {
    const a = worldCells(part.min);
    const b = worldCells(part.max);
    const box: Aabb = {
      min: [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.min(a[2], b[2])],
      max: [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.max(a[2], b[2])],
    };
    const op = actual.get(aabbKey(box));
    if (!op) return undefined;
    if (part.leg) {
      let group = legOps.get(part.leg);
      if (!group) {
        group = [];
        legOps.set(part.leg, group);
      }
      group.push(op);
    } else {
      body.push(op);
    }
  }

  const legs: ArticulatedPartSpec<PonyLegPartId>[] = [];
  for (const partId of ponyLegPartIds) {
    const ops = legOps.get(partId);
    if (!ops || ops.length === 0) return undefined;
    let minX = Infinity, maxX = -Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const op of ops) {
      minX = Math.min(minX, op.aabb.min[0]);
      maxX = Math.max(maxX, op.aabb.max[0]);
      maxY = Math.max(maxY, op.aabb.max[1]);
      minZ = Math.min(minZ, op.aabb.min[2]);
      maxZ = Math.max(maxZ, op.aabb.max[2]);
    }
    const pivotMeters: Vec3 = [
      ((minX + maxX) * 0.5) * cellMeters,
      maxY * cellMeters,
      ((minZ + maxZ) * 0.5) * cellMeters,
    ];
    legs.push({ partId, ops, pivotMeters, axis: legAxis });
  }
  return { size, body, legs };
}

/** Splits a canonical pony-v2 or legacy pony-v1 StoredStructure into torso/head body + 4 articulated legs. */
export function splitPonyRig(entry: StoredStructure): PonyArticulatedRig | undefined {
  return trySplitPonyV2Size(entry, 'standard')
    ?? trySplitPonyV2Size(entry, 'small')
    ?? trySplitPonyV1Size(entry, 'small')
    ?? trySplitPonyV1Size(entry, 'standard');
}

/** Splits a canonical bird-v1 StoredStructure into torso/head/tail body + 2 articulated wings. */
export function splitBirdRig(entry: StoredStructure): BirdArticulatedRig | undefined {
  if (!entry.pose || entry.ops.length !== birdGeometry.length) return undefined;
  const { pivotCells, yawQuarter } = entry.pose;
  function worldCells(local: Vec3): Vec3 {
    const [x, y, z] = rotateQuarter(local, yawQuarter);
    return [pivotCells[0] + x, pivotCells[1] + y - birdTemplateBounds.min[1], pivotCells[2] + z];
  }

  const actual = new Map(entry.ops.map((op) => [aabbKey(op.aabb), op]));
  const body: StoredStructureFill[] = [];
  const wings: ArticulatedPartSpec<BirdWingPartId>[] = [];
  const wingAxis = rotateQuarter([0, 0, 1], yawQuarter);

  for (const part of birdGeometry) {
    const a = worldCells(part.min);
    const b = worldCells(part.max);
    const box: Aabb = {
      min: [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.min(a[2], b[2])],
      max: [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.max(a[2], b[2])],
    };
    const op = actual.get(aabbKey(box));
    if (!op) return undefined;
    if (birdWingSet.has(part.id)) {
      const localRoot: Vec3 = part.id === 'left-wing' ? [0, 1.5, 0] : [1, 1.5, 0];
      const rootCells = worldCells(localRoot);
      wings.push({
        partId: part.id as BirdWingPartId,
        ops: [op],
        pivotMeters: [rootCells[0] * cellMeters, rootCells[1] * cellMeters, rootCells[2] * cellMeters],
        axis: wingAxis,
      });
    } else {
      body.push(op);
    }
  }
  return { body, wings };
}

function writeAxisAngleQuat(axis: Vec3, angleRad: number, out: [number, number, number, number]): Quat {
  const half = angleRad * 0.5;
  const s = Math.sin(half);
  out[0] = axis[0] * s;
  out[1] = axis[1] * s;
  out[2] = axis[2] * s;
  out[3] = Math.cos(half);
  return out;
}

export function ponyLegQuaternion(
  axis: Vec3,
  partId: PonyLegPartId,
  phaseTick: number,
  stridePeriodTicks: number,
  gaitStyle: AutonomousMotionGaitStyle,
  active: boolean,
  out: [number, number, number, number] = [0, 0, 0, 1],
): Quat {
  if (!active || stridePeriodTicks <= 0) {
    out[0] = 0; out[1] = 0; out[2] = 0; out[3] = 1;
    return out;
  }
  const basePhase = ((phaseTick % stridePeriodTicks) * TWO_PI) / stridePeriodTicks;
  const pairOffset = partId === 'front-left' || partId === 'rear-right' ? 0 : Math.PI;
  const maxSwingRad = gaitStyle === 'trot' ? 0.56 : 0.34;
  return writeAxisAngleQuat(axis, Math.sin(basePhase + pairOffset) * maxSwingRad, out);
}

export function birdWingQuaternion(
  axis: Vec3,
  partId: BirdWingPartId,
  phaseTick: number,
  flapPeriodTicks: number,
  active: boolean,
  out: [number, number, number, number] = [0, 0, 0, 1],
): Quat {
  if (!active || flapPeriodTicks <= 0) {
    out[0] = 0; out[1] = 0; out[2] = 0; out[3] = 1;
    return out;
  }
  const cycle = ((phaseTick % flapPeriodTicks) * TWO_PI) / flapPeriodTicks;
  const flapRad = Math.sin(cycle) * 0.68 - Math.sin(2 * cycle) * 0.1;
  return writeAxisAngleQuat(axis, partId === 'left-wing' ? flapRad : -flapRad, out);
}

export function composeYawRollQuaternion(
  yawRad: number,
  rollRad: number,
  out: [number, number, number, number] = [0, 0, 0, 1],
): Quat {
  const hy = yawRad * 0.5;
  const hr = rollRad * 0.5;
  const cy = Math.cos(hy);
  const sy = Math.sin(hy);
  const cr = Math.cos(hr);
  const sr = Math.sin(hr);
  out[0] = sy * sr;
  out[1] = sy * cr;
  out[2] = cy * sr;
  out[3] = cy * cr;
  return out;
}
