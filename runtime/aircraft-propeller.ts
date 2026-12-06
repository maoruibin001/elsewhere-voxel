import type { StoredStructure, StoredStructureFill } from '../src/contracts/services/world.ts';
import type { Vec3 } from '../src/contracts/world.ts';

const cellMeters = 0.25;
const propellerRadiansPerTick = (Math.PI * 2) / 12;

export interface SplitAircraftPropeller {
  readonly airframe: readonly StoredStructureFill[];
  readonly propeller: readonly StoredStructureFill[];
  readonly hubMeters: Vec3;
  readonly axis: Vec3;
  readonly scale: Vec3;
}

function forwardAxisForYawQuarter(yawQuarter: 0 | 1 | 2 | 3): Vec3 {
  switch (yawQuarter) {
    case 0: return [0, 0, 1];
    case 1: return [1, 0, 0];
    case 2: return [0, 0, -1];
    case 3: return [-1, 0, 0];
  }
}

/**
 * Splits the nose-mounted propeller boxes from a flying aircraft structure so the rotor
 * can spin smoothly around the fuselage forward axis as a ChildOf entity.
 */
export function splitAircraftPropeller(entry: StoredStructure): SplitAircraftPropeller | undefined {
  if (entry.mobility !== 'flying' || entry.ops.length < 4) return undefined;
  const yawQuarter = entry.pose?.yawQuarter ?? 0;
  const axis = forwardAxisForYawQuarter(yawQuarter);

  // Find the extreme nose coordinate along the forward axis (where the propeller sits).
  let maxForward = -Infinity;
  for (const op of entry.ops) {
    const cx = (op.aabb.min[0] + op.aabb.max[0]) * 0.5;
    const cz = (op.aabb.min[2] + op.aabb.max[2]) * 0.5;
    const proj = cx * axis[0] + cz * axis[2];
    if (proj > maxForward) maxForward = proj;
  }

  const propeller: StoredStructureFill[] = [];
  const airframe: StoredStructureFill[] = [];
  for (const op of entry.ops) {
    const cx = (op.aabb.min[0] + op.aabb.max[0]) * 0.5;
    const cz = (op.aabb.min[2] + op.aabb.max[2]) * 0.5;
    const proj = cx * axis[0] + cz * axis[2];
    if (maxForward - proj <= 0.6) {
      propeller.push(op);
    } else {
      airframe.push(op);
    }
  }

  if (propeller.length === 0 || airframe.length === 0) return undefined;

  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (const op of propeller) {
    minX = Math.min(minX, op.aabb.min[0] * cellMeters);
    minY = Math.min(minY, op.aabb.min[1] * cellMeters);
    minZ = Math.min(minZ, op.aabb.min[2] * cellMeters);
    maxX = Math.max(maxX, op.aabb.max[0] * cellMeters);
    maxY = Math.max(maxY, op.aabb.max[1] * cellMeters);
    maxZ = Math.max(maxZ, op.aabb.max[2] * cellMeters);
  }
  const hubMeters: Vec3 = [
    (minX + maxX) * 0.5,
    (minY + maxY) * 0.5,
    (minZ + maxZ) * 0.5,
  ];
  return {
    airframe,
    propeller,
    hubMeters,
    axis,
    scale: [1, 1, 1],
  };
}

/** Deterministic spin quaternion around the local propeller shaft axis. */
export function propellerQuaternion(axis: Vec3, tick: number): [number, number, number, number] {
  const half = ((tick * propellerRadiansPerTick) % (Math.PI * 2)) * 0.5;
  const s = Math.sin(half);
  const c = Math.cos(half);
  return [axis[0] * s, axis[1] * s, axis[2] * s, c];
}
