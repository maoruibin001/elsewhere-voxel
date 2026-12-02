import type { LggPlan } from '../../contracts/command.ts';
import type { LggCompiledModuleRange } from '../../contracts/services/content.ts';
import type { ModelStructurePreview, ModelStructurePreviewModule } from '../../contracts/services/stored-structures.ts';
import type { StoredStructureFill } from '../../contracts/services/world.ts';
import type { Aabb, Vec3 } from '../../contracts/world.ts';
import { StructureDataError } from '../../kernel/index.ts';
import { cellSizeMeters } from './chunk-grid.ts';

const axes = [0, 1, 2] as const;

function invalidOwnership(): never {
  throw new StructureDataError('INVALID_INPUT', '施工预览与编译后的模块占据范围不一致。');
}

function relativeBounds(bounds: Aabb, offset: Vec3): Aabb {
  function relative(point: Vec3): Vec3 {
    return Object.freeze([point[0] - offset[0], point[1] - offset[1], point[2] - offset[2]]);
  }
  return Object.freeze({ min: relative(bounds.min), max: relative(bounds.max) });
}

function contains(outer: Aabb, inner: Aabb): boolean {
  return axes.every(axis => outer.min[axis] <= inner.min[axis] && outer.max[axis] >= inner.max[axis]);
}

function intersects(left: Aabb, right: Aabb): boolean {
  return axes.every(axis => left.min[axis] < right.max[axis] && right.min[axis] < left.max[axis]);
}

export function projectCompiledStructurePreview(plan: LggPlan, ops: readonly StoredStructureFill[],
  ranges: readonly LggCompiledModuleRange[], offset: Vec3): ModelStructurePreview {
  const planModules = new Map(plan.modules.map(module => [module.moduleId, module]));
  if (!Array.isArray(ranges) || ranges.length !== plan.modules.length || planModules.size !== plan.modules.length) {
    invalidOwnership();
  }

  const previewModules = new Map<string, ModelStructurePreviewModule>();
  let nextOp = 0;
  for (const range of ranges) {
    if (!range || typeof range !== 'object' || !Number.isSafeInteger(range.opCount) || range.opCount < 1 ||
        range.firstOp !== nextOp || range.opCount > ops.length - nextOp || previewModules.has(range.moduleId)) {
      invalidOwnership();
    }
    const module = planModules.get(range.moduleId);
    if (!module) invalidOwnership();

    const occupiedLocalCells: Aabb[] = [];
    const end = nextOp + range.opCount;
    for (; nextOp < end; nextOp++) {
      const { aabb } = ops[nextOp]!;
      if (!contains(module.bounds, aabb)) invalidOwnership();
      for (let earlier = 0; earlier < nextOp; earlier++) {
        if (intersects(ops[earlier]!.aabb, aabb)) invalidOwnership();
      }
      occupiedLocalCells.push(relativeBounds(aabb, offset));
    }
    previewModules.set(range.moduleId, Object.freeze({
      moduleId: range.moduleId, occupiedLocalCells: Object.freeze(occupiedLocalCells),
    }));
  }
  if (nextOp !== ops.length) invalidOwnership();

  const localPlan: LggPlan = Object.freeze({
    planId: plan.planId,
    bounds: relativeBounds(plan.bounds, offset),
    modules: Object.freeze(plan.modules.map(module => Object.freeze({
      moduleId: module.moduleId,
      bounds: relativeBounds(module.bounds, offset),
      dependsOn: Object.freeze(module.dependsOn.slice()),
    }))),
  });
  const anchorMeters: Vec3 = Object.freeze([
    offset[0] * cellSizeMeters, offset[1] * cellSizeMeters, offset[2] * cellSizeMeters,
  ]);
  return Object.freeze({
    anchorMeters,
    plan: localPlan,
    modules: Object.freeze(plan.modules.map(module => previewModules.get(module.moduleId)!)),
  });
}
