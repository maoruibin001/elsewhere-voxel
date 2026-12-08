import { birdCorridorBounds, type LowFlightMotionIntent } from '../../contracts/autonomous-motion.ts';
import type { LggModule, LggPlan, WorldPatch } from '../../contracts/command.ts';
import type { ModelStructureResult } from '../../contracts/services/planner.ts';
import {
  aircraftAltitudeMeters, aircraftCorridorBounds, type ModelStructureAnchor, type ModelStructurePlacementContext, type ModelStructurePreview,
} from '../../contracts/services/stored-structures.ts';
import type { StructureCompileDiagnostic, WorldStoreFailure } from '../../contracts/services/world.ts';
import type { Aabb, JsonObject, Vec3 } from '../../contracts/world.ts';
import { measureStructureBoxes, StructureDataError } from '../../kernel/index.ts';
import { cellCoordinateLimit, cellSizeMeters } from './chunk-grid.ts';
import { projectCompiledStructurePreview } from './compiled-structure-preview.ts';
import { repairStairTraversalBounded, validateStairTraversal, type StairTraversalReport } from './stair-traversal.ts';
import { intersectsPlayer, validPlayerBounds } from './structure-clearance.ts';

export { repairStairTraversalBounded, validateStairTraversal };

const axes = [0, 1, 2] as const;
const maxModules = 64;
const maxReconciledCutoutsPerModule = 24;
const maxTotalCompiledBoxes = 256;

export type PlacementPatch =
  | {
      readonly ok: true;
      readonly patch: WorldPatch;
      readonly pivotCells: Vec3;
      readonly yawQuarter: 0 | 1 | 2 | 3;
      readonly preview?: ModelStructurePreview;
    }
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

function containsBox(outer: Aabb, inner: Aabb): boolean {
  return axes.every(axis => outer.min[axis] <= inner.min[axis] && inner.max[axis] <= outer.max[axis]);
}

function intersectCells(a: Aabb, b: Aabb): Aabb | null {
  const min: Vec3 = [Math.max(a.min[0], b.min[0]), Math.max(a.min[1], b.min[1]), Math.max(a.min[2], b.min[2])];
  const max: Vec3 = [Math.min(a.max[0], b.max[0]), Math.min(a.max[1], b.max[1]), Math.min(a.max[2], b.max[2])];
  if (min[0] >= max[0] || min[1] >= max[1] || min[2] >= max[2]) return null;
  return { min, max };
}

function partitionAroundCutout(bounds: Aabb, cutout: Aabb): Aabb[] {
  const min: [number, number, number] = [...bounds.min];
  const max: [number, number, number] = [...bounds.max];
  const pieces: Aabb[] = [];
  for (const axis of axes) {
    if (min[axis] < cutout.min[axis]) {
      const face: [number, number, number] = [...max];
      face[axis] = cutout.min[axis];
      pieces.push({ min: [...min], max: face });
      min[axis] = face[axis];
    }
    if (cutout.max[axis] < max[axis]) {
      const face: [number, number, number] = [...min];
      face[axis] = cutout.max[axis];
      pieces.push({ min: face, max: [...max] });
      max[axis] = face[axis];
    }
  }
  return pieces;
}

function subtractCutoutList(bounds: Aabb, cutouts: readonly Aabb[]): Aabb[] | null {
  let pieces: Aabb[] = [bounds];
  for (const cut of cutouts) {
    const next: Aabb[] = [];
    for (const piece of pieces) {
      const sub = intersectCells(piece, cut);
      if (!sub) next.push(piece);
      else next.push(...partitionAroundCutout(piece, sub));
    }
    pieces = next;
    if (pieces.length > maxTotalCompiledBoxes) return null;
  }
  return pieces;
}

function orderedModuleIds(plan: LggPlan): string[] | null {
  const byId = new Map(plan.modules.map(m => [m.moduleId, m]));
  const ordered: string[] = [];
  const active = new Set<string>();
  const visited = new Set<string>();
  function visit(id: string): boolean {
    if (visited.has(id)) return true;
    const mod = byId.get(id);
    if (!mod || active.has(id)) return false;
    active.add(id);
    const deps = [...mod.dependsOn].sort();
    for (const dep of deps) {
      if (!visit(dep)) return false;
    }
    active.delete(id);
    visited.add(id);
    ordered.push(id);
    return true;
  }
  for (const id of [...byId.keys()].sort()) {
    if (!visit(id)) return null;
  }
  return ordered;
}

function moduleInitialPieces(coarseBounds: Aabb, detail: LggModule): Aabb[] | null {
  const desc = detail?.description;
  if (!desc || desc.kind !== 'grid-box-v1') return null;
  if (Object.hasOwn(desc, 'cutout')) {
    const cut = desc.cutout as unknown as Aabb;
    if (!box(cut) || !containsBox(coarseBounds, cut)) return null;
    return partitionAroundCutout(coarseBounds, cut);
  }
  if (Object.hasOwn(desc, 'cutouts') && Array.isArray(desc.cutouts)) {
    const cuts = desc.cutouts as unknown as readonly Aabb[];
    if (cuts.some(c => !box(c) || !containsBox(coarseBounds, c))) return null;
    return subtractCutoutList(coarseBounds, cuts);
  }
  return [coarseBounds];
}

export function detectSolidModuleOverlaps(
  plan: LggPlan,
  modules: readonly LggModule[],
): NonNullable<StructureCompileDiagnostic['overlappingModules']> {
  const order = orderedModuleIds(plan);
  if (!order) return [];
  const coarseMap = new Map(plan.modules.map(m => [m.moduleId, m]));
  const detailMap = new Map(modules.map(m => [m.moduleId, m]));
  const prior: { moduleId: string; aabb: Aabb }[] = [];
  const overlaps: { moduleId: string; overlapsWith: string; overlapCells: Aabb }[] = [];
  const seenPairs = new Set<string>();

  for (const moduleId of order) {
    const coarse = coarseMap.get(moduleId);
    const detail = detailMap.get(moduleId);
    if (!coarse || !detail || !box(coarse.bounds)) continue;
    const pieces = moduleInitialPieces(coarse.bounds, detail);
    if (!pieces) continue;
    for (const piece of pieces) {
      for (const prev of prior) {
        const inter = intersectCells(piece, prev.aabb);
        if (inter) {
          const key = `${moduleId}::${prev.moduleId}`;
          if (!seenPairs.has(key)) {
            seenPairs.add(key);
            overlaps.push({ moduleId, overlapsWith: prev.moduleId, overlapCells: inter });
          }
        }
      }
    }
    for (const piece of pieces) prior.push({ moduleId, aabb: piece });
  }
  return overlaps;
}

export function reconcileModuleOverlapsBounded(
  plan: LggPlan,
  modules: readonly LggModule[],
  preferSmallParts = false,
): {
  readonly ok: true;
  readonly plan: LggPlan;
  readonly modules: readonly LggModule[];
  readonly reconciledModuleIds: readonly string[];
} | { readonly ok: false } {
  const order = orderedModuleIds(plan);
  if (!order) return { ok: false };
  const coarseMap = new Map(plan.modules.map(m => [m.moduleId, m]));
  const detailMap = new Map(modules.map(m => [m.moduleId, m]));
  if (coarseMap.size !== plan.modules.length || detailMap.size !== modules.length) return { ok: false };

  const accepted: { moduleId: string; aabb: Aabb }[] = [];
  const updatedBounds = new Map<string, Aabb>();
  const updatedDetails = new Map<string, LggModule>();
  const reconciledIds: string[] = [];
  const volume = (id: string) => {
    const bounds = coarseMap.get(id)!.bounds;
    return (bounds.max[0] - bounds.min[0]) * (bounds.max[1] - bounds.min[1]) * (bounds.max[2] - bounds.min[2]);
  };
  // Occupancy priority can differ from delivery order. Keep the plan's dependency order in the output.
  const occupancyOrder = preferSmallParts ? [...order].sort((a, b) => volume(a) - volume(b)) : order;

  for (const moduleId of occupancyOrder) {
    const coarse = coarseMap.get(moduleId);
    const detail = detailMap.get(moduleId);
    if (!coarse || !detail || !box(coarse.bounds)) return { ok: false };
    const desc = detail.description;
    if (!desc || desc.kind !== 'grid-box-v1' || typeof desc.materialId !== 'string') return { ok: false };

    let curBounds: Aabb = { min: [...coarse.bounds.min], max: [...coarse.bounds.max] };
    let baseCutouts: Aabb[] = [];
    if (Object.hasOwn(desc, 'cutout')) {
      const cut = desc.cutout as unknown as Aabb;
      if (!box(cut) || !containsBox(curBounds, cut)) return { ok: false };
      baseCutouts = [cut];
    } else if (Object.hasOwn(desc, 'cutouts') && Array.isArray(desc.cutouts)) {
      const cuts = desc.cutouts as unknown as readonly Aabb[];
      if (cuts.some(c => !box(c) || !containsBox(curBounds, c))) return { ok: false };
      baseCutouts = [...cuts];
    }

    const initialPieces = subtractCutoutList(curBounds, baseCutouts);
    if (!initialPieces || initialPieces.length === 0) return { ok: false };

    const hasAnyOverlap = initialPieces.some(p => accepted.some(prev => intersectCells(p, prev.aabb) !== null));
    if (!hasAnyOverlap) {
      if (accepted.length + initialPieces.length > maxTotalCompiledBoxes) return { ok: false };
      for (const p of initialPieces) accepted.push({ moduleId, aabb: p });
      updatedBounds.set(moduleId, curBounds);
      updatedDetails.set(moduleId, detail);
      continue;
    }

    reconciledIds.push(moduleId);

    // Phase 1: Clean full-face flush trim (e.g. neck Y=[4,7) overlapping torso Y=[2,5) trims flush to Y=[5,7) as 1 box)
    for (let pass = 0; pass < 6; pass++) {
      let trimmedFace = false;
      for (const prev of accepted) {
        const ov = intersectCells(curBounds, prev.aabb);
        if (!ov) continue;
        for (const axis of axes) {
          const o1 = ((axis + 1) % 3) as 0 | 1 | 2;
          const o2 = ((axis + 2) % 3) as 0 | 1 | 2;
          const spansCrossSection =
            ov.min[o1] === curBounds.min[o1] && ov.max[o1] === curBounds.max[o1] &&
            ov.min[o2] === curBounds.min[o2] && ov.max[o2] === curBounds.max[o2];
          if (!spansCrossSection) continue;
          let nextBounds: Aabb | null = null;
          if (ov.min[axis] === curBounds.min[axis] && ov.max[axis] < curBounds.max[axis]) {
            const nextMin: [number, number, number] = [curBounds.min[0], curBounds.min[1], curBounds.min[2]];
            nextMin[axis] = ov.max[axis];
            nextBounds = { min: nextMin, max: [...curBounds.max] };
          } else if (ov.max[axis] === curBounds.max[axis] && ov.min[axis] > curBounds.min[axis]) {
            const nextMax: [number, number, number] = [curBounds.max[0], curBounds.max[1], curBounds.max[2]];
            nextMax[axis] = ov.min[axis];
            nextBounds = { min: [...curBounds.min], max: nextMax };
          }
          if (nextBounds && box(nextBounds)) {
            const clippedBase = baseCutouts
              .map(c => intersectCells(nextBounds!, c))
              .filter((c): c is Aabb => c !== null);
            const testPieces = subtractCutoutList(nextBounds, clippedBase);
            if (testPieces && testPieces.length > 0) {
              curBounds = nextBounds;
              baseCutouts = clippedBase;
              trimmedFace = true;
              break;
            }
          }
        }
        if (trimmedFace) break;
      }
      if (!trimmedFace) break;
    }

    // Phase 2: Bounded sub-box cutouts for remaining corner / socket overlaps
    const extraCuts: Aabb[] = [];
    for (const prev of accepted) {
      const ov = intersectCells(curBounds, prev.aabb);
      if (!ov) continue;
      const dup = [...baseCutouts, ...extraCuts].some(c =>
        c.min[0] === ov.min[0] && c.min[1] === ov.min[1] && c.min[2] === ov.min[2] &&
        c.max[0] === ov.max[0] && c.max[1] === ov.max[1] && c.max[2] === ov.max[2]);
      if (!dup) extraCuts.push(ov);
    }

    const allCuts = [...baseCutouts, ...extraCuts];
    if (allCuts.length > maxReconciledCutoutsPerModule) return { ok: false };
    const finalPieces = subtractCutoutList(curBounds, allCuts);
    if (!finalPieces || finalPieces.length === 0) return { ok: false };
    if (accepted.length + finalPieces.length > maxTotalCompiledBoxes) return { ok: false };

    let nextDescription: JsonObject;
    if (allCuts.length === 0) {
      nextDescription = { kind: 'grid-box-v1', materialId: desc.materialId };
    } else if (allCuts.length === 1) {
      const cutJson: JsonObject = { min: [...allCuts[0]!.min], max: [...allCuts[0]!.max] };
      nextDescription = { kind: 'grid-box-v1', materialId: desc.materialId, cutout: cutJson };
    } else {
      const cutsJson: JsonObject[] = allCuts.map(c => ({ min: [...c.min], max: [...c.max] }));
      nextDescription = { kind: 'grid-box-v1', materialId: desc.materialId, cutouts: cutsJson };
    }

    updatedBounds.set(moduleId, curBounds);
    updatedDetails.set(moduleId, {
      moduleId: detail.moduleId,
      revision: detail.revision,
      description: nextDescription,
    });
    for (const p of finalPieces) accepted.push({ moduleId, aabb: p });
  }

  const nextPlan: LggPlan = {
    ...plan,
    modules: plan.modules.map(m => ({
      ...m,
      bounds: updatedBounds.get(m.moduleId) ?? m.bounds,
      dependsOn: [...m.dependsOn],
    })),
  };
  const nextModules: LggModule[] = modules.map(m => updatedDetails.get(m.moduleId) ?? m);
  return {
    ok: true,
    plan: nextPlan,
    modules: nextModules,
    reconciledModuleIds: Object.freeze(reconciledIds),
  };
}

function metersToCell(value: number): number {
  return Math.round(value / cellSizeMeters) || 0;
}

function anchorOffset(anchor: ModelStructureAnchor): Vec3 {
  const metres: Vec3 = [anchor?.x, anchor?.y === undefined ? 0 : anchor.y, anchor?.z];
  if (!coordinates(metres)) invalid('请面向一处可建造的空地。');
  const offset: Vec3 = [metersToCell(metres[0]), metersToCell(metres[1]), metersToCell(metres[2])];
  if (!offset.every(value => Math.abs(value) <= cellCoordinateLimit)) invalid('构建锚点超出世界范围。');
  return offset;
}

function rotatePointQuarter(point: Vec3, yawQuarter: 0 | 1 | 2 | 3): Vec3 {
  const [x, y, z] = point;
  switch (yawQuarter) {
    case 0: return [x || 0, y || 0, z || 0];
    case 1: return [z || 0, y || 0, (-x) || 0];
    case 2: return [(-x) || 0, y || 0, (-z) || 0];
    case 3: return [(-z) || 0, y || 0, x || 0];
  }
}

export function rotateLocalBoxQuarter(bounds: Aabb, yawQuarter: 0 | 1 | 2 | 3, yShiftCells = 0): Aabb {
  if (!box(bounds)) invalid('结构包围盒无效。');
  if (!bounds.min.every(Number.isInteger) || !bounds.max.every(Number.isInteger)) {
    invalid('结构包围盒必须使用整数格点。');
  }
  const shiftedMin: Vec3 = [bounds.min[0], bounds.min[1] + yShiftCells, bounds.min[2]];
  const shiftedMax: Vec3 = [bounds.max[0], bounds.max[1] + yShiftCells, bounds.max[2]];
  if (yawQuarter === 0) return { min: shiftedMin, max: shiftedMax };
  const a = rotatePointQuarter(shiftedMin, yawQuarter);
  const b = rotatePointQuarter(shiftedMax, yawQuarter);
  return {
    min: [Math.min(a[0], b[0]) || 0, Math.min(a[1], b[1]) || 0, Math.min(a[2], b[2]) || 0],
    max: [Math.max(a[0], b[0]) || 0, Math.max(a[1], b[1]) || 0, Math.max(a[2], b[2]) || 0],
  };
}

export function orientLocalPlanAndModules(
  plan: LggPlan,
  modules: readonly LggModule[],
  yawQuarter: 0 | 1 | 2 | 3,
  groundSnap = true,
): { readonly plan: LggPlan; readonly modules: readonly LggModule[] } {
  if (!Array.isArray(plan?.modules) || plan.modules.length === 0) invalid('缺少可编译的结构建议。');
  let minY = Infinity;
  for (const mod of plan.modules) {
    if (!box(mod?.bounds) || !mod.bounds.min.every(Number.isInteger) || !mod.bounds.max.every(Number.isInteger)) {
      invalid('结构包围盒必须使用整数格点。');
    }
    minY = Math.min(minY, mod.bounds.min[1]);
  }
  const yShift = groundSnap && Number.isFinite(minY) && minY !== 0 ? -minY : 0;
  if (yawQuarter === 0 && yShift === 0) return { plan, modules };
  const orientedPlan: LggPlan = {
    ...plan,
    bounds: rotateLocalBoxQuarter(plan.bounds, yawQuarter, yShift),
    modules: plan.modules.map(mod => ({
      ...mod,
      bounds: rotateLocalBoxQuarter(mod.bounds, yawQuarter, yShift),
      dependsOn: Array.isArray(mod.dependsOn) ? mod.dependsOn.slice() : mod.dependsOn,
    })),
  };
  const orientedModules: LggModule[] = modules.map(mod => {
    const description = mod?.description;
    if (!description || description.kind !== 'grid-box-v1') invalid('结构模块需要 grid-box-v1 格点盒。');
    if (Object.hasOwn(description, 'cutout')) {
      const cutout = rotateLocalBoxQuarter(description.cutout as unknown as Aabb, yawQuarter, yShift);
      const cutoutJson: JsonObject = { min: [...cutout.min], max: [...cutout.max] };
      return { ...mod, description: { ...description, cutout: cutoutJson } };
    }
    if (Object.hasOwn(description, 'cutouts') && Array.isArray(description.cutouts)) {
      const cuts = (description.cutouts as unknown as readonly Aabb[]).map(c => {
        const r = rotateLocalBoxQuarter(c, yawQuarter, yShift);
        return { min: [...r.min], max: [...r.max] } as JsonObject;
      });
      return { ...mod, description: { ...description, cutouts: cuts } };
    }
    return { ...mod, description: { ...description } };
  });
  return { plan: orientedPlan, modules: orientedModules };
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
  if (Object.hasOwn(description, 'cutout')) {
    const cutout = translatedBox(description.cutout as unknown as Aabb, offset);
    const cutoutJson: JsonObject = { min: [...cutout.min], max: [...cutout.max] };
    return { ...module, description: { ...description, cutout: cutoutJson } };
  }
  if (Object.hasOwn(description, 'cutouts') && Array.isArray(description.cutouts)) {
    const cuts = (description.cutouts as unknown as readonly Aabb[]).map(c => {
      const t = translatedBox(c, offset);
      return { min: [...t.min], max: [...t.max] } as JsonObject;
    });
    return { ...module, description: { ...description, cutouts: cuts } };
  }
  return { ...module, description: { ...description } };
}

function aabbOverlapMeters(a: Aabb, b: Aabb, padMeters = 0): boolean {
  return (
    a.min[0] - padMeters < b.max[0] && b.min[0] < a.max[0] + padMeters &&
    a.min[1] - padMeters < b.max[1] && b.min[1] < a.max[1] + padMeters &&
    a.min[2] - padMeters < b.max[2] && b.min[2] < a.max[2] + padMeters
  );
}

function worldBoundsForCells(localBounds: Aabb, offsetCells: Vec3): Aabb {
  return {
    min: [
      (localBounds.min[0] + offsetCells[0]) * cellSizeMeters,
      (localBounds.min[1] + offsetCells[1]) * cellSizeMeters,
      (localBounds.min[2] + offsetCells[2]) * cellSizeMeters,
    ],
    max: [
      (localBounds.max[0] + offsetCells[0]) * cellSizeMeters,
      (localBounds.max[1] + offsetCells[1]) * cellSizeMeters,
      (localBounds.max[2] + offsetCells[2]) * cellSizeMeters,
    ],
  };
}

function offsetToMeters(offset: Vec3): Vec3 {
  return [offset[0] * cellSizeMeters, offset[1] * cellSizeMeters, offset[2] * cellSizeMeters];
}

export function resolveCandidateAnchorOffset(
  localPlanBounds: Aabb,
  primaryAnchor: ModelStructureAnchor,
  context: ModelStructurePlacementContext,
  flying = false,
  lowFlightIntent?: LowFlightMotionIntent,
): { readonly ok: true; readonly offset: Vec3; readonly anchorMeters: Vec3 } | WorldStoreFailure {
  const primaryOffset = anchorOffset(primaryAnchor);
  const hasWorldPlacementChecks = Boolean(
    context.sampleGroundHeight || context.obstaclesMeters?.length || context.worldBoundsMeters,
  );
  if (!hasWorldPlacementChecks && !flying) {
    return { ok: true, offset: primaryOffset, anchorMeters: offsetToMeters(primaryOffset) };
  }

  const obstacles = context.obstaclesMeters ?? [];
  const worldBounds = context.worldBoundsMeters;
  const player = context.playerBoundsMeters;
  const sampleGround = context.sampleGroundHeight;
  const size: Vec3 = [
    (localPlanBounds.max[0] - localPlanBounds.min[0]) * cellSizeMeters,
    (localPlanBounds.max[1] - localPlanBounds.min[1]) * cellSizeMeters,
    (localPlanBounds.max[2] - localPlanBounds.min[2]) * cellSizeMeters,
  ];
  const [width, , depth] = size;
  if (worldBounds && size.some((meters, axis) =>
    meters > worldBounds.max[axis]! - worldBounds.min[axis]!)) {
    return {
      ok: false, reason: 'PLACEMENT_TOO_LARGE',
      message: '方案尺寸超过这张地图的可建范围。可以在指令中指定较小的尺寸。',
    };
  }
  let foundFlatGround = false;
  let checkedWithinMap = false;
  let foundMissingGround = false;

  const indoorBounds = !flying && !lowFlightIntent ? context.indoorBoundsMeters : undefined;
  const fitsInsideRoom = Boolean(
    indoorBounds &&
    width <= (indoorBounds.max[0] - indoorBounds.min[0]) - 0.1 &&
    size[1] <= (indoorBounds.max[1] - indoorBounds.min[1]) - 0.05 &&
    depth <= (indoorBounds.max[2] - indoorBounds.min[2]) - 0.1,
  );
  const localCenterX = (localPlanBounds.min[0] + localPlanBounds.max[0]) * 0.5 * cellSizeMeters;
  const localCenterZ = (localPlanBounds.min[2] + localPlanBounds.max[2]) * 0.5 * cellSizeMeters;

  function checkCandidate(
    candX: number,
    candZ: number,
    restrictToIndoor = false,
    extraAltitudeMeters = 0,
    relaxObstacleMargin = false,
  ): Vec3 | null {
    const centerSampleX = candX + localCenterX;
    const centerSampleZ = candZ + localCenterZ;
    let groundY = primaryAnchor.y ?? 0;
    if (sampleGround) {
      const centerGround = sampleGround(centerSampleX, centerSampleZ);
      if (centerGround === null || !Number.isFinite(centerGround)) {
        foundMissingGround = true;
        return null;
      }
      groundY = centerGround;
    }
    const baseAltitude = lowFlightIntent ? lowFlightIntent.altitudeMeters : (flying ? aircraftAltitudeMeters : 0);
    const altitude = baseAltitude + extraAltitudeMeters;
    const cellOffset: Vec3 = [metersToCell(candX), metersToCell(groundY + altitude), metersToCell(candZ)];
    if (!cellOffset.every(v => Math.abs(v) <= cellCoordinateLimit)) return null;
    const initialBounds = worldBoundsForCells(localPlanBounds, cellOffset);
    const candidateWorld = lowFlightIntent ? birdCorridorBounds(initialBounds, lowFlightIntent) : (flying ? aircraftCorridorBounds(initialBounds) : initialBounds);
    if (restrictToIndoor && indoorBounds) {
      if (candidateWorld.min[0] < indoorBounds.min[0] - 0.02 || candidateWorld.max[0] > indoorBounds.max[0] + 0.02 ||
          candidateWorld.min[1] < indoorBounds.min[1] - 0.05 || candidateWorld.max[1] > indoorBounds.max[1] + 0.05 ||
          candidateWorld.min[2] < indoorBounds.min[2] - 0.02 || candidateWorld.max[2] > indoorBounds.max[2] + 0.02) {
        return null;
      }
    }
    if (worldBounds) {
      if (candidateWorld.min[0] < worldBounds.min[0] || candidateWorld.max[0] > worldBounds.max[0] ||
          candidateWorld.min[1] < worldBounds.min[1] || candidateWorld.max[1] > worldBounds.max[1] ||
          candidateWorld.min[2] < worldBounds.min[2] || candidateWorld.max[2] > worldBounds.max[2]) {
        return null;
      }
    }
    checkedWithinMap = true;
    if (sampleGround) {
      const corners: readonly [number, number][] = [
        [candidateWorld.min[0], candidateWorld.min[2]],
        [candidateWorld.max[0], candidateWorld.min[2]],
        [candidateWorld.min[0], candidateWorld.max[2]],
        [candidateWorld.max[0], candidateWorld.max[2]],
      ];
      for (const [cx, cz] of corners) {
        const gy = sampleGround(cx, cz);
        if (gy === null || !Number.isFinite(gy)) return null;
        if (flying ? gy > candidateWorld.min[1] - 0.5 : Math.abs(gy - groundY) > 0.55) return null;
      }
    }
    foundFlatGround = true;
    const playerMargin = restrictToIndoor ? 0.10 : 0.35;
    const obstacleMargin = restrictToIndoor ? 0.03 : (relaxObstacleMargin ? 0.05 : 0.2);
    if (aabbOverlapMeters(candidateWorld, player, playerMargin)) return null;
    for (const obs of obstacles) {
      if (aabbOverlapMeters(candidateWorld, obs, obstacleMargin)) return null;
    }
    return cellOffset;
  }

  function checkWorldCenter(
    worldCenterX: number,
    worldCenterZ: number,
    restrictToIndoor = false,
    extraAltitudeMeters = 0,
    relaxObstacleMargin = false,
  ): Vec3 | null {
    const cx = Math.round((worldCenterX - localCenterX) / cellSizeMeters) * cellSizeMeters;
    const cz = Math.round((worldCenterZ - localCenterZ) / cellSizeMeters) * cellSizeMeters;
    return checkCandidate(cx, cz, restrictToIndoor, extraAltitudeMeters, relaxObstacleMargin);
  }

  if (fitsInsideRoom && indoorBounds) {
    const firstIndoor = checkCandidate(primaryAnchor.x, primaryAnchor.z, true)
      ?? (Math.abs(localCenterX) > 1e-3 || Math.abs(localCenterZ) > 1e-3
        ? checkWorldCenter(primaryAnchor.x, primaryAnchor.z, true)
        : null);
    if (firstIndoor) return { ok: true, offset: firstIndoor, anchorMeters: offsetToMeters(firstIndoor) };
    if (context.playerOriginMeters && context.lookForwardXZ) {
      const [px, , pz] = context.playerOriginMeters;
      const [fx, fz] = context.lookForwardXZ;
      const rx = -fz;
      const rz = fx;
      const minIndoorDist = Math.max(0.75, Math.min(width, depth) * 0.5 + 0.45);
      const indoorDistances = [minIndoorDist, minIndoorDist + 0.25, minIndoorDist + 0.5, minIndoorDist + 0.75, minIndoorDist + 1.0, minIndoorDist + 1.5, minIndoorDist + 2.0, minIndoorDist + 2.5];
      const indoorLaterals = [0, 0.25, -0.25, 0.5, -0.5, 1.0, -1.0, 1.5, -1.5, 2.0, -2.0];
      for (const dist of indoorDistances) {
        for (const lat of indoorLaterals) {
          const found = checkWorldCenter(px + fx * dist + rx * lat, pz + fz * dist + rz * lat, true);
          if (found) return { ok: true, offset: found, anchorMeters: offsetToMeters(found) };
        }
      }
    }
    // Final indoor sweep: scan interior grid cells sorted by closeness to primary anchor so
    // room-sized furniture stays inside the room instead of leaking outside onto the grass.
    const candidates: Array<{ x: number; z: number; distSq: number }> = [];
    const minX = Math.ceil((indoorBounds.min[0] + width * 0.5) / cellSizeMeters) * cellSizeMeters;
    const maxX = Math.floor((indoorBounds.max[0] - width * 0.5) / cellSizeMeters) * cellSizeMeters;
    const minZ = Math.ceil((indoorBounds.min[2] + depth * 0.5) / cellSizeMeters) * cellSizeMeters;
    const maxZ = Math.floor((indoorBounds.max[2] - depth * 0.5) / cellSizeMeters) * cellSizeMeters;
    const step = Math.max(cellSizeMeters, Math.min(0.5, Math.max(maxX - minX, maxZ - minZ) / 10));
    for (let cx = minX; cx <= maxX + 1e-6; cx += step) {
      for (let cz = minZ; cz <= maxZ + 1e-6; cz += step) {
        const sx = Math.round(cx / cellSizeMeters) * cellSizeMeters;
        const sz = Math.round(cz / cellSizeMeters) * cellSizeMeters;
        const dx = sx - primaryAnchor.x;
        const dz = sz - primaryAnchor.z;
        candidates.push({ x: sx, z: sz, distSq: dx * dx + dz * dz });
      }
    }
    candidates.sort((a, b) => a.distSq - b.distSq);
    for (const c of candidates) {
      const found = checkWorldCenter(c.x, c.z, true);
      if (found) return { ok: true, offset: found, anchorMeters: offsetToMeters(found) };
    }
  }

  // Tier 1: Exact preferred anchor (try raw offset first, then center-aligned if local bounds are asymmetric).
  const firstTry = flying && context.playerOriginMeters && context.lookForwardXZ
    ? null
    : (checkCandidate(primaryAnchor.x, primaryAnchor.z, false)
      ?? (Math.abs(localCenterX) > 1e-3 || Math.abs(localCenterZ) > 1e-3
        ? checkWorldCenter(primaryAnchor.x, primaryAnchor.z, false)
        : null));
  if (firstTry) return { ok: true, offset: firstTry, anchorMeters: offsetToMeters(firstTry) };

  // Tier 2 (ground/non-flying): Concentric spiral around primaryAnchor so directional intent
  // (e.g. "在我左边", "在天安门旁边", or in-place replacements) nudges cleanly off minor overlaps
  // instead of jumping far away or failing outright.
  if (!flying) {
    const baseAngle = context.lookForwardXZ
      ? Math.atan2(context.lookForwardXZ[1], context.lookForwardXZ[0])
      : 0;
    const spiralRadii = [0.75, 1.5, 2.5, 3.75, 5.25, 7.0, 9.5];
    const angleSlots = 12;
    for (const radius of spiralRadii) {
      for (let i = 0; i < angleSlots; i++) {
        const theta = baseAngle + (i * Math.PI * 2) / angleSlots;
        const found = checkWorldCenter(
          primaryAnchor.x + Math.cos(theta) * radius,
          primaryAnchor.z + Math.sin(theta) * radius,
          false,
        );
        if (found) return { ok: true, offset: found, anchorMeters: offsetToMeters(found) };
      }
    }
  }

  // Tier 3: Wide & deep player forward view cone (airspace bands for flying, wide open meadow for ground).
  if (context.playerOriginMeters && context.lookForwardXZ) {
    const [px, , pz] = context.playerOriginMeters;
    const [fx, fz] = context.lookForwardXZ;
    const rx = -fz;
    const rz = fx;
    if (flying) {
      // First search preferred low-sky band (aircraftAltitudeMeters = 3.8 m) with wide lateral clearance;
      // if tall landmarks (e.g. 天安门 / multi-storey buildings) or existing aircraft occupy low sky,
      // automatically climb to higher clear airspace bands directly above the scene.
      const altitudeOffsets = [0, 2.0, 4.5, 7.5, 11.0, 15.0, 20.0];
      const lowDistances = [10.5, 11.75, 13.0, 14.5, 16.0, 18.5, 22.5, 7.5];
      const climbDistances = [8.5, 10.5, 13.0, 16.0, 20.0, 5.0];
      const flightLaterals = [0, 2, -2, 4.5, -4.5, 8, -8, 12, -12, 16, -16, 22, -22];
      for (const extraAlt of altitudeOffsets) {
        const dists = extraAlt === 0 ? lowDistances : climbDistances;
        for (const dist of dists) {
          for (const lat of flightLaterals) {
            const found = checkWorldCenter(px + fx * dist + rx * lat, pz + fz * dist + rz * lat, false, extraAlt);
            if (found) return { ok: true, offset: found, anchorMeters: offsetToMeters(found) };
          }
        }
      }
      // Last-resort rear airspace fallback when player stands at the map boundary facing outward
      for (const extraAlt of [0, 4.5, 11.0, 17.0]) {
        for (const dist of [-6.0, -10.0, -16.0]) {
          for (const lat of [0, 4.5, -4.5, 9, -9, 15, -15]) {
            const found = checkWorldCenter(px + fx * dist + rx * lat, pz + fz * dist + rz * lat, false, extraAlt);
            if (found) return { ok: true, offset: found, anchorMeters: offsetToMeters(found) };
          }
        }
      }
    } else {
      const minDist = Math.max(2.0, Math.min(width, depth) * 0.5 + 1.0);
      const distances = [
        minDist, minDist + 1.5, minDist + 3, minDist + 5, minDist + 7.5,
        minDist + 10.5, minDist + 14, minDist + 18, minDist + 24, minDist + 30,
      ];
      const wideSide = Math.max(12, Math.min(28, Math.max(width, depth) * 1.25));
      const laterals = [0, 1.5, -1.5, 3, -3, 5, -5, 8, -8, 12, -12, wideSide, -wideSide];
      for (const dist of distances) {
        for (const lat of laterals) {
          const found = checkWorldCenter(px + fx * dist + rx * lat, pz + fz * dist + rz * lat, false);
          if (found) return { ok: true, offset: found, anchorMeters: offsetToMeters(found) };
        }
      }
    }
  }

  // Tier 4: 360-degree full-map ranked open-space solver.
  // Guarantees that as long as any valid flat obstacle-free region exists inside worldBounds,
  // we select the closest valid spot (gently preferring the player's front hemisphere)
  // rather than failing because the narrow forward strip happened to be crowded or at the map edge.
  if (worldBounds) {
    const padX = width * 0.5 + 0.25;
    const padZ = depth * 0.5 + 0.25;
    const minCx = worldBounds.min[0] + padX;
    const maxCx = worldBounds.max[0] - padX;
    const minCz = worldBounds.min[2] + padZ;
    const maxCz = worldBounds.max[2] - padZ;
    if (minCx <= maxCx && minCz <= maxCz) {
      const span = Math.max(maxCx - minCx, maxCz - minCz);
      const step = Math.max(1.5, Math.min(4.0, span / 22));
      const refX = primaryAnchor.x;
      const refZ = primaryAnchor.z;
      const origin = context.playerOriginMeters;
      const fwd = context.lookForwardXZ;
      const gridPoints: Array<{ x: number; z: number; score: number }> = [];
      for (let cx = minCx; cx <= maxCx + 1e-6; cx += step) {
        for (let cz = minCz; cz <= maxCz + 1e-6; cz += step) {
          const dist = Math.hypot(cx - refX, cz - refZ);
          let weight = 1.0;
          if (origin && fwd) {
            const dot = (cx - origin[0]) * fwd[0] + (cz - origin[2]) * fwd[1];
            if (dot >= 0) weight = 0.78;
          }
          gridPoints.push({ x: cx, z: cz, score: dist * weight });
        }
      }
      gridPoints.sort((a, b) => a.score - b.score);
      if (flying) {
        for (const extraAlt of [0, 4.5, 10.0, 16.0, 22.0]) {
          for (const pt of gridPoints) {
            const found = checkWorldCenter(pt.x, pt.z, false, extraAlt, true);
            if (found) return { ok: true, offset: found, anchorMeters: offsetToMeters(found) };
          }
        }
      } else {
        for (const pt of gridPoints) {
          const found = checkWorldCenter(pt.x, pt.z, false, 0, true);
          if (found) return { ok: true, offset: found, anchorMeters: offsetToMeters(found) };
        }
      }
    }
  }

  return {
    ok: false,
    reason: 'NO_VALID_PLACEMENT',
    message: flying ? '前方没有足够净空让飞机安全盘旋。' :
      foundFlatGround ? '方案与角色或场景物体重叠，附近没有找到安全落点。'
      : checkedWithinMap ? '附近的地面不够平整，无法支撑这个方案。'
        : foundMissingGround ? '没有找到可用地面来支撑这个方案。'
        : '当前朝向没有找到能放下这个方案的地图区域。',
  };
}

function placement(result: ModelStructureResult, offset: Vec3, yawQuarter: 0 | 1 | 2 | 3, groundSnap: boolean): {
  plan: LggPlan;
  modules: readonly LggModule[];
  localOrientedPlan: LggPlan;
} {
  if (result?.kind !== 'structure' || !Array.isArray(result.plan?.modules) || !Array.isArray(result.modules)) {
    invalid('缺少可编译的结构建议。');
  }
  if (result.plan.modules.length > maxModules || result.modules.length > maxModules) {
    throw new StructureDataError('RESOURCE_LIMIT', '结构模块数量超出上限。');
  }
  const oriented = orientLocalPlanAndModules(result.plan, result.modules, yawQuarter, groundSnap);
  return {
    localOrientedPlan: oriented.plan,
    plan: {
      ...oriented.plan,
      bounds: translatedBox(oriented.plan.bounds, offset),
      modules: oriented.plan.modules.map(module => ({
        ...module, bounds: translatedBox(module?.bounds, offset), dependsOn: Array.isArray(module?.dependsOn)
          ? module.dependsOn.slice() : module?.dependsOn,
      })),
    },
    modules: oriented.modules.map(module => translatedModule(module, offset)),
  };
}

function playerCompileFailureMessage(
  code: string,
  path: string | undefined,
  rawMessage: string,
  overlaps: NonNullable<StructureCompileDiagnostic['overlappingModules']>,
): string {
  if (overlaps.length > 0 || /overlaps/i.test(rawMessage) || /removes the whole module/i.test(rawMessage)) {
    const conflictIds = overlaps.length > 0
      ? [...new Set(overlaps.flatMap(o => [o.moduleId, o.overlapsWith]))].slice(0, 4).join('、')
      : (path?.startsWith('modules.') ? path.slice('modules.'.length) : '局部构件');
    return `生成方案中部件（${conflictIds}）发生几何冲突，无法保留所有部件。场景没有变化。可重试，或指定冲突部件的位置。`;
  }
  if (code === 'RESOURCE_LIMIT') {
    return '生成的物体体积或构件数量超出单次建造预算，未修改当前世界；请缩小尺寸或减少部件后重试。';
  }
  return '生成方案的几何结构未通过校验，未修改当前世界；请换一种描述方式重试。';
}

function projectGeometryPlan(plan: LggPlan): LggPlan {
  return {
    planId: plan.planId,
    ...(plan.title !== undefined ? { title: plan.title } : {}),
    ...(plan.mobility !== undefined ? { mobility: plan.mobility } : {}),
    ...(plan.massKg !== undefined ? { massKg: plan.massKg } : {}),
    bounds: plan.bounds,
    modules: plan.modules,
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
  const yawQuarter: 0 | 1 | 2 | 3 = context?.yawQuarter ?? 0;
  const groundSnap = effectiveResult.plan.mobility === 'flying' || Boolean(context?.sampleGroundHeight);
  const preOriented = orientLocalPlanAndModules(effectiveResult.plan, effectiveResult.modules, yawQuarter, groundSnap);
  const lowFlightIntent = effectiveResult.plan.motionIntent?.kind === 'low-flight' ? effectiveResult.plan.motionIntent : undefined;
  const resolved = resolveCandidateAnchorOffset(preOriented.plan.bounds, anchor, context, effectiveResult.plan.mobility === 'flying', lowFlightIntent);
  if (!resolved.ok) return resolved;
  const offset = resolved.offset;
  const translated = placement(effectiveResult, offset, yawQuarter, groundSnap);
  if (!validPlayerBounds(context?.playerBoundsMeters)) invalid('无法确认玩家的安全空间。');
  const player = structuredClone(context.playerBoundsMeters);
  const allowedMaterials = new Set(context.allowedMaterials);

  let activePlan = translated.plan;
  let reconciledModuleIds: readonly string[] | undefined;
  let compiled: Awaited<ReturnType<ModelStructurePlacementContext['compiler']['compile']>>;
  try {
    compiled = await context.compiler.compile(projectGeometryPlan(translated.plan), translated.modules, {
      worldRevision, allowedMaterials: new Set(allowedMaterials),
    });
  } catch {
    return { ok: false, reason: 'PUBLISH_REJECTED', message: '结构编译未完成，请重试。' };
  }

  if (!compiled.ok) {
    const overlaps = detectSolidModuleOverlaps(translated.plan, translated.modules);
    if (compiled.code === 'INVALID_INPUT' && compiled.path.startsWith('modules.') && overlaps.length > 0) {
      const initialReconciliation = reconcileModuleOverlapsBounded(translated.plan, translated.modules);
      const reconciled = initialReconciliation.ok ? initialReconciliation
        : reconcileModuleOverlapsBounded(translated.plan, translated.modules, true);
      if (reconciled.ok && reconciled.reconciledModuleIds.length > 0) {
        try {
          const retried = await context.compiler.compile(projectGeometryPlan(reconciled.plan), reconciled.modules, {
            worldRevision, allowedMaterials: new Set(allowedMaterials),
          });
          if (retried.ok) {
            compiled = retried;
            activePlan = reconciled.plan;
            reconciledModuleIds = reconciled.reconciledModuleIds;
          } else {
            return {
              ok: false,
              reason: retried.code,
              message: playerCompileFailureMessage(retried.code, retried.path || compiled.path, retried.message, overlaps),
              diagnostic: Object.freeze({
                code: retried.code,
                path: retried.path || compiled.path,
                rawMessage: retried.message,
                overlappingModules: overlaps,
              }),
            };
          }
        } catch {
          return { ok: false, reason: 'PUBLISH_REJECTED', message: '结构编译未完成，请重试。' };
        }
      }
    }

    if (!compiled.ok) {
      return {
        ok: false,
        reason: compiled.code,
        message: playerCompileFailureMessage(compiled.code, compiled.path, compiled.message, overlaps),
        diagnostic: Object.freeze({
          code: compiled.code,
          path: compiled.path,
          rawMessage: compiled.message,
          ...(overlaps.length ? { overlappingModules: overlaps } : {}),
        }),
      };
    }
  }

  const { ops } = measureStructureBoxes(compiled.patch.ops);
  if (ops.some(op => !allowedMaterials.has(op.materialId))) invalid('结构使用了当前不可选的材质。');
  if (intersectsPlayer(ops, player)) {
    return { ok: false, reason: 'UNSAFE_PLAYER_POSITION', message: '请先离开将被占用的空间，再建造结构。' };
  }
  if (compiled.moduleRanges === undefined) return { ok: true, patch: compiled.patch, pivotCells: offset, yawQuarter };
  const basePreview = projectCompiledStructurePreview(activePlan, ops, compiled.moduleRanges, offset);
  const preview: ModelStructurePreview = reconciledModuleIds?.length
    ? Object.freeze({ ...basePreview, reconciledModuleIds })
    : basePreview;
  return {
    ok: true,
    patch: compiled.patch,
    pivotCells: offset,
    yawQuarter,
    preview,
  };
}
