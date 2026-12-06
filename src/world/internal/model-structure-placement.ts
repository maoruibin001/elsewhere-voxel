import type { LggModule, LggPlan, WorldPatch } from '../../contracts/command.ts';
import type { ModelStructureResult } from '../../contracts/services/planner.ts';
import type { ModelStructureAnchor, ModelStructurePlacementContext, ModelStructurePreview } from '../../contracts/services/stored-structures.ts';
import type { WorldStoreFailure } from '../../contracts/services/world.ts';
import type { Aabb, Vec3 } from '../../contracts/world.ts';
import { measureStructureBoxes, StructureDataError } from '../../kernel/index.ts';
import { cellCoordinateLimit, cellSizeMeters } from './chunk-grid.ts';
import { projectCompiledStructurePreview } from './compiled-structure-preview.ts';
import { repairStairTraversalBounded, validateStairTraversal, type StairTraversalReport } from './stair-traversal.ts';
import { intersectsPlayer, validPlayerBounds } from './structure-clearance.ts';

export { repairStairTraversalBounded, validateStairTraversal };

const axes = [0, 1, 2] as const;
const maxModules = 64;

type PlacementPatch =
  | { readonly ok: true; readonly patch: WorldPatch; readonly pivotCells: Vec3; readonly preview?: ModelStructurePreview }
  | WorldStoreFailure;

function invalid(message: string): never {
  throw new StructureDataError('INVALID_INPUT', message);
}

function coordinates(value: Vec3): boolean {
  return Array.isArray(value) && value.length === 3 && axes.every(axis => Number.isFinite(value[axis]));
}

function box(value: Aabb): boolean {
  return !!value && coordinates(value.min) && coordinates(value.max) && axes.every(axis => value.min[axis] < value.max[axis]);
}

function anchorOffset(anchor: ModelStructureAnchor): Vec3 {
  const metres: Vec3 = [anchor?.x, anchor?.y === undefined ? 0 : anchor.y, anchor?.z];
  if (!coordinates(metres)) invalid('请面向一处可建造的空地。');
  const metersToCell = (value: number) => Math.round(value / cellSizeMeters) || 0;
  const offset: Vec3 = [metersToCell(metres[0]), metersToCell(metres[1]), metersToCell(metres[2])];
  if (!offset.every(value => Math.abs(value) <= cellCoordinateLimit)) invalid('构建锚点超出世界范围。');
  return offset;
}

function translatedBox(bounds: Aabb, offset: Vec3): Aabb {
  if (!box(bounds)) invalid('结构包围盒无效。');
  function translate(vector: Vec3): Vec3 {
    if (!vector.every(Number.isInteger)) invalid('结构包围盒必须使用整数格点。');
    const translated: Vec3 = [vector[0] + offset[0], vector[1] + offset[1], vector[2] + offset[2]];
    if (!axes.every(axis => Math.abs(vector[axis]) <= cellCoordinateLimit && Math.abs(translated[axis]) <= cellCoordinateLimit)) {
      throw new StructureDataError('RESOURCE_LIMIT', '结构超出可构建的世界格范围。');
    }
    return translated;
  }
  return { ...bounds, min: translate(bounds.min), max: translate(bounds.max) };
}

function translatedModule(module: LggModule, offset: Vec3): LggModule {
  const description = module?.description;
  if (!description || description.kind !== 'grid-box-v1') invalid('结构模块需要 grid-box-v1 格点盒。');
  const hasCutout = Object.hasOwn(description, 'cutout');
  const hasCutouts = Object.hasOwn(description, 'cutouts');
  if (hasCutout && hasCutouts) invalid('结构模块不能同时指定 cutout 与 cutouts。');
  if (!hasCutout && !hasCutouts) return { ...module, description: { ...description } };
  if (hasCutout) {
    const cutout = translatedBox(description.cutout as unknown as Aabb, offset);
    return { ...module, description: { ...description, cutout: { ...cutout } } };
  }
  const rawCutouts = description.cutouts;
  if (!Array.isArray(rawCutouts) || rawCutouts.length === 0 || rawCutouts.length > 24) {
    invalid('结构模块 cutouts 数量无效。');
  }
  const cutouts = rawCutouts.map(item => ({ ...translatedBox(item as unknown as Aabb, offset) }));
  return { ...module, description: { ...description, cutouts } };
}

function placement(result: ModelStructureResult, offset: Vec3): { plan: LggPlan; modules: readonly LggModule[] } {
  if (result?.kind !== 'structure' || !Array.isArray(result.plan?.modules) || !Array.isArray(result.modules)) {
    invalid('缺少可编译的结构建议。');
  }
  if (result.plan.modules.length > maxModules || result.modules.length > maxModules) {
    throw new StructureDataError('RESOURCE_LIMIT', '结构模块数量超出上限。');
  }
  return {
    plan: {
      ...result.plan,
      bounds: translatedBox(result.plan.bounds, offset),
      modules: result.plan.modules.map(module => ({
        ...module, bounds: translatedBox(module?.bounds, offset), dependsOn: Array.isArray(module?.dependsOn)
          ? module.dependsOn.slice() : module?.dependsOn,
      })),
    },
    modules: result.modules.map(module => translatedModule(module, offset)),
  };
}

function stairUnwalkableFailure(report: StairTraversalReport): WorldStoreFailure {
  const codes = new Set(report.issues.map(issue => issue.code));
  const reasons: string[] = [];
  if (codes.has('RISER_TOO_HIGH')) reasons.push('台阶单步高度超过 0.25m');
  if (codes.has('HEADROOM_BLOCKED')) reasons.push('楼梯上方净空不足或被二层楼板封堵');
  if (codes.has('TREAD_TOO_SHALLOW') || codes.has('WIDTH_TOO_NARROW')) reasons.push('踏面深度或净宽不足');
  if (codes.has('UPPER_FLOOR_UNREACHABLE') && reasons.length === 0) reasons.push('无法从一层步行连续到达二层');
  const summary = reasons.length > 0 ? reasons.join('、') : '楼梯不满足正常步行通行条件';
  return {
    ok: false,
    reason: 'STAIR_UNWALKABLE',
    message: `该建筑的楼梯无法正常步行上楼（${summary}），且受限于当前室内空间无法自动修复，场景未修改。请增大室内面积、指定 L 形或直跑楼梯并留出二层楼梯口后重试。`,
  };
}

function repairedPlanId(planId: string): string {
  const suffix = '-repaired';
  if (planId.endsWith(suffix)) {
    return `${planId.slice(0, 64 - 3)}-v2`;
  }
  return `${planId.slice(0, 64 - suffix.length)}${suffix}`;
}

export async function compileModelStructure(worldRevision: number, result: ModelStructureResult,
  anchor: ModelStructureAnchor, context: ModelStructurePlacementContext): Promise<PlacementPatch> {
  if (result?.kind !== 'structure' || !Array.isArray(result.plan?.modules) || !Array.isArray(result.modules)) {
    invalid('缺少可编译的结构建议。');
  }
  if (result.plan.modules.length > maxModules || result.modules.length > maxModules) {
    throw new StructureDataError('RESOURCE_LIMIT', '结构模块数量超出上限。');
  }
  let effectiveResult = result;
  const stairCheck = repairStairTraversalBounded(result.plan, result.modules);
  if (!stairCheck.ok) {
    return stairUnwalkableFailure(stairCheck.report);
  }
  if (stairCheck.repaired) {
    effectiveResult = {
      kind: 'structure',
      plan: { ...stairCheck.plan, planId: repairedPlanId(stairCheck.plan.planId) },
      modules: stairCheck.modules,
    };
  }
  const offset = anchorOffset(anchor);
  const { plan, modules } = placement(effectiveResult, offset);
  if (!validPlayerBounds(context?.playerBoundsMeters)) invalid('无法确认玩家的安全空间。');
  const player = structuredClone(context.playerBoundsMeters);
  const allowedMaterials = new Set(context.allowedMaterials);
  let compiled: Awaited<ReturnType<ModelStructurePlacementContext['compiler']['compile']>>;
  try {
    compiled = await context.compiler.compile(plan, modules, { worldRevision, allowedMaterials: new Set(allowedMaterials) });
  } catch {
    return { ok: false, reason: 'PUBLISH_REJECTED', message: '结构编译未完成，请重试。' };
  }
  if (!compiled.ok) return { ok: false, reason: compiled.code, message: compiled.message };

  const { ops } = measureStructureBoxes(compiled.patch.ops);
  if (ops.some(op => !allowedMaterials.has(op.materialId))) invalid('结构使用了当前不可选的材质。');
  if (intersectsPlayer(ops, player)) {
    return { ok: false, reason: 'UNSAFE_PLAYER_POSITION', message: '请先离开将被占用的空间，再建造结构。' };
  }
  if (compiled.moduleRanges === undefined) return { ok: true, patch: compiled.patch, pivotCells: offset };
  return {
    ok: true,
    patch: compiled.patch,
    pivotCells: offset,
    preview: projectCompiledStructurePreview(plan, ops, compiled.moduleRanges, offset),
  };
}
