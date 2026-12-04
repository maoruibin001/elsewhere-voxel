import type { StoredStructureFill } from '../../contracts/services/world.ts';
import type { Aabb } from '../../contracts/world.ts';
import { cellSizeMeters } from './chunk-grid.ts';

const axes = [0, 1, 2] as const;

export function validPlayerBounds(value: Aabb | undefined): value is Aabb {
  return !!value && Array.isArray(value.min) && value.min.length === 3 && Array.isArray(value.max) && value.max.length === 3 &&
    axes.every(axis => Number.isFinite(value.min[axis]) && Number.isFinite(value.max[axis]) && value.min[axis] < value.max[axis]);
}

export function intersectsPlayer(ops: readonly StoredStructureFill[], player: Aabb): boolean {
  return ops.some(({ aabb }) => axes.every(axis =>
    aabb.min[axis] * cellSizeMeters < player.max[axis] && aabb.max[axis] * cellSizeMeters > player.min[axis]));
}
