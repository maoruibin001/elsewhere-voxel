import type { StoredStructure, StoredStructurePose } from '../contracts/services/world.ts';
import type { Aabb, Vec3 } from '../contracts/world.ts';

export const structureCellLimit = 32_768;
type QuarterTurns = -1 | 0 | 1;

export function samePivot(left: Vec3, right: Vec3): boolean {
  return left[0] === right[0] && left[1] === right[1] && left[2] === right[2];
}

/** Older records did not retain their anchor. Use a stable minimum corner until the first pose edit. */
export function resolveStoredStructurePose(structure: StoredStructure): StoredStructurePose {
  if (structure.pose) return structure.pose;
  const pivot: [number, number, number] = [...structure.ops[0]!.aabb.min];
  for (const { aabb: { min } } of structure.ops) {
    pivot[0] = Math.min(pivot[0], min[0]);
    pivot[1] = Math.min(pivot[1], min[1]);
    pivot[2] = Math.min(pivot[2], min[2]);
  }
  return { pivotCells: pivot, yawQuarter: 0 };
}

function rotateCorner(corner: Vec3, origin: Vec3, target: Vec3, turns: QuarterTurns): Vec3 {
  const x = corner[0] - origin[0];
  const z = corner[2] - origin[2];
  const rotatedX = turns === 0 ? x : turns * z;
  const rotatedZ = turns === 0 ? z : -turns * x;
  return [target[0] + rotatedX, target[1] + (corner[1] - origin[1]), target[2] + rotatedZ];
}

function transformBox(box: Aabb, origin: Vec3, target: Vec3, turns: QuarterTurns): Aabb {
  const a = rotateCorner(box.min, origin, target, turns);
  const b = rotateCorner(box.max, origin, target, turns);
  return {
    min: [Math.min(a[0], b[0]), a[1], Math.min(a[2], b[2])],
    max: [Math.max(a[0], b[0]), b[1], Math.max(a[2], b[2])],
  };
}

/** Quarter turns preserve half-open solid boxes, write order, material and exact empty space. */
export function transformStoredStructure(before: StoredStructure, target: Vec3, turns: QuarterTurns): StoredStructure {
  const { pivotCells: origin, yawQuarter } = resolveStoredStructurePose(before);
  const pivotCells: Vec3 = [target[0] || 0, target[1] || 0, target[2] || 0];
  return {
    id: before.id, houseUndoDepth: before.houseUndoDepth,
    ops: before.ops.map(op => ({ ...op, aabb: transformBox(op.aabb, origin, pivotCells, turns) })),
    ...(before.name === undefined ? {} : { name: before.name }),
    ...(before.mobility === undefined ? {} : { mobility: before.mobility }),
    ...(before.massKg === undefined ? {} : { massKg: before.massKg }),
    ...(before.motionIntent === undefined ? {} : { motionIntent: before.motionIntent }),
    pose: { pivotCells, yawQuarter: ((yawQuarter + turns + 4) % 4) as StoredStructurePose['yawQuarter'] },
  };
}

export function sameStructureGeometry(left: StoredStructure, right: StoredStructure): boolean {
  return left.id === right.id && left.houseUndoDepth === right.houseUndoDepth &&
    left.mobility === right.mobility && left.massKg === right.massKg &&
    JSON.stringify(left.motionIntent) === JSON.stringify(right.motionIntent) &&
    left.ops.length === right.ops.length &&
    left.ops.every((op, index) => {
      const other = right.ops[index]!;
      return op.materialId === other.materialId && samePivot(op.aabb.min, other.aabb.min) && samePivot(op.aabb.max, other.aabb.max);
    });
}

export function sameStructurePose(left: StoredStructure, right: StoredStructure): boolean {
  if (!left.pose || !right.pose) return left.pose === right.pose;
  return left.pose.yawQuarter === right.pose.yawQuarter && samePivot(left.pose.pivotCells, right.pose.pivotCells);
}

export function matchesStoredStructureTransform(before: StoredStructure, after: StoredStructure): boolean {
  if (!after.pose || before.name !== after.name || before.mobility !== after.mobility || before.massKg !== after.massKg ||
      JSON.stringify(before.motionIntent) !== JSON.stringify(after.motionIntent)) return false;
  const source = resolveStoredStructurePose(before);
  const { pivotCells: target, yawQuarter } = after.pose;
  const delta = (yawQuarter - source.yawQuarter + 4) % 4;
  if (delta === 2 || (delta === 0 && samePivot(source.pivotCells, target))) return false;
  const turns = delta === 3 ? -1 : delta as 0 | 1;
  return sameStructureGeometry(transformStoredStructure(before, target, turns), after);
}
