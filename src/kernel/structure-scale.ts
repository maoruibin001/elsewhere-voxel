import type { StoredStructure, StoredStructureScaleFactor, WorldStoreFailure } from '../contracts/services/world.ts';
import type { Vec3 } from '../contracts/world.ts';
import { resolveStoredStructurePose, sameStructureGeometry, sameStructurePose, structureCellLimit } from './structure-pose.ts';

export function normalizeStructureScale(value: unknown): StoredStructureScaleFactor | null {
  if (!value || typeof value !== 'object') return null;
  const { numerator, denominator } = value as Partial<StoredStructureScaleFactor>;
  if (typeof numerator !== 'number' || typeof denominator !== 'number' || !Number.isSafeInteger(numerator) ||
      !Number.isSafeInteger(denominator) || numerator <= 0 || denominator <= 0) return null;
  let left = numerator;
  let right = denominator;
  while (right !== 0) {
    const remainder = left % right;
    left = right;
    right = remainder;
  }
  const divisor = left;
  return { numerator: numerator / divisor, denominator: denominator / divisor };
}

const limit = BigInt(structureCellLimit);
const nonGrid = Object.freeze({ ok: false, reason: 'UNREPRESENTABLE_SCALE', message: '这个比例无法保留格点边界，请改用其他比例。' } as const);
const tooLarge = Object.freeze({ ok: false, reason: 'RESOURCE_LIMIT', message: '缩放后的结构超出世界格范围。' } as const);

export function scaleStoredStructure(before: StoredStructure, factor: StoredStructureScaleFactor):
  { readonly ok: true; readonly structure: StoredStructure } | WorldStoreFailure {
  const pivot = resolveStoredStructurePose(before).pivotCells;
  const numerator = BigInt(factor.numerator);
  const denominator = BigInt(factor.denominator);

  function transform(point: Vec3): Vec3 | WorldStoreFailure {
    const cells: [number, number, number] = [0, 0, 0];
    for (const axis of [0, 1, 2] as const) {
      const scaled = BigInt(point[axis] - pivot[axis]) * numerator;
      if (scaled % denominator !== 0n) return nonGrid;
      const target = BigInt(pivot[axis]) + scaled / denominator;
      if (target < -limit || target > limit) return tooLarge;
      cells[axis] = Number(target);
    }
    return cells;
  }

  const ops: StoredStructure['ops'][number][] = [];
  for (const op of before.ops) {
    const min = transform(op.aabb.min);
    if ('ok' in min) return min;
    const max = transform(op.aabb.max);
    if ('ok' in max) return max;
    ops.push({ ...op, aabb: { min, max } });
  }
  return { ok: true, structure: { ...before, ops } };
}

export function matchesStoredStructureScale(before: StoredStructure, after: StoredStructure, factor: StoredStructureScaleFactor): boolean {
  if (factor.numerator === factor.denominator || before.name !== after.name || !sameStructurePose(before, after)) return false;
  const scaled = scaleStoredStructure(before, factor);
  return scaled.ok && sameStructureGeometry(scaled.structure, after);
}
