import { aircraftGeometry, aircraftTemplateBounds } from '../src/contracts/aircraft.ts';
import type { StoredStructure, StoredStructureFill } from '../src/contracts/services/world.ts';
import type { Aabb, Vec3 } from '../src/contracts/world.ts';

const cellMeters = 0.25;
const propellerHubCells: Vec3 = [0.5, 0.5, 6.5];
const rotorParts = new Set(['propeller', 'propeller-left', 'propeller-right']);
const propellerPeriodTicks = 18;

interface AircraftPropeller {
  readonly airframe: readonly StoredStructureFill[];
  readonly propeller: readonly StoredStructureFill[];
  readonly hubMeters: Vec3;
  readonly scale: Vec3;
  readonly axis: Vec3;
}

function rotate([x, y, z]: Vec3, yaw: 0 | 1 | 2 | 3): Vec3 {
  switch (yaw) {
    case 0: return [x, y, z];
    case 1: return [z, y, -x];
    case 2: return [-x, y, -z];
    case 3: return [-z, y, x];
  }
}

function signature(material: string, { min, max }: Aabb): string {
  return [material, ...min, ...max].join(':');
}

function largestPropellerRadius(): number {
  let radius = 0;
  for (const part of aircraftGeometry) {
    if (!rotorParts.has(part.id)) continue;
    radius = Math.max(radius, Math.hypot(
      Math.max(Math.abs(part.min[0] - propellerHubCells[0]), Math.abs(part.max[0] - propellerHubCells[0])),
      Math.max(Math.abs(part.min[1] - propellerHubCells[1]), Math.abs(part.max[1] - propellerHubCells[1])),
    ));
  }
  return radius;
}

const maxRadius = largestPropellerRadius();
const radialScale = Math.min(1,
  (propellerHubCells[0] - aircraftTemplateBounds.min[0]) / maxRadius,
  (aircraftTemplateBounds.max[0] - propellerHubCells[0]) / maxRadius,
  (propellerHubCells[1] - aircraftTemplateBounds.min[1]) / maxRadius,
  (aircraftTemplateBounds.max[1] - propellerHubCells[1]) / maxRadius,
);

/** Older saves omit module names. Only animate a complete exact reconstruction of aircraft-v1. */
export function splitAircraftPropeller(entry: StoredStructure): AircraftPropeller | undefined {
  if (entry.mobility !== 'flying' || !entry.pose || entry.ops.length !== aircraftGeometry.length) return;
  const { pivotCells, yawQuarter } = entry.pose;
  function worldCells(local: Vec3): Vec3 {
    const [x, y, z] = rotate(local, yawQuarter);
    return [pivotCells[0] + x, pivotCells[1] + y - aircraftTemplateBounds.min[1], pivotCells[2] + z];
  }
  const actual = new Map(entry.ops.map(op => [signature(op.materialId, op.aabb), op]));
  const airframe: StoredStructureFill[] = [];
  const propeller: StoredStructureFill[] = [];
  for (const { id, min, max, materialId } of aircraftGeometry) {
    const a = worldCells(min);
    const b = worldCells(max);
    const op = actual.get(signature(materialId, {
      min: [Math.min(a[0], b[0]), a[1], Math.min(a[2], b[2])],
      max: [Math.max(a[0], b[0]), b[1], Math.max(a[2], b[2])],
    }));
    if (!op) return;
    (rotorParts.has(id) ? propeller : airframe).push(op);
  }
  const [x, y, z] = worldCells(propellerHubCells);
  const axis = rotate([0, 0, 1], yawQuarter);
  const scale: Vec3 = axis[0] ? [1, radialScale, radialScale] : [radialScale, radialScale, 1];
  return { airframe, propeller, axis, scale, hubMeters: [x * cellMeters, y * cellMeters, z * cellMeters] };
}

/** Local orientation depends only on the accepted flight tick, so pauses and replay preserve phase. */
export function propellerQuaternion(axis: Vec3, tick: number): [number, number, number, number] {
  const halfAngle = (tick % propellerPeriodTicks) * Math.PI / propellerPeriodTicks;
  const sine = Math.sin(halfAngle);
  return [axis[0] * sine, axis[1] * sine, axis[2] * sine, Math.cos(halfAngle)];
}
