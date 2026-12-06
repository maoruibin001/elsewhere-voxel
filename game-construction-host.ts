import type { LggPlan } from './src/contracts/command.ts';
import type { ModuleDef } from './src/contracts/kernel.ts';
import { PresenterService, type ConstructionHandle, type ConstructionTiming } from './src/contracts/services/presenter.ts';
import type { ConstructionCaptureBinding } from './src/contracts/services/render.ts';
import type { Aabb, Vec3 } from './src/contracts/world.ts';
import { resolveModulePreviewBoxes } from './src/command/planner/structure-stream.ts';
import type { describeStableSurfaceBindings, RawEntityBinding } from './src/capture/raw-episode.ts';

export { resolveModulePreviewBoxes as resolveStreamedModulePreviewBoxes };

export const DEFAULT_CONSTRUCTION_PREVIEW_TICKS = 12;
export const MAX_STAGED_BUILD_TICKS = 180;
export const MAX_SINGLE_STAGE_TICKS = 120;
export const MIN_STAGE_MODULE_TICKS = 2;
const CELL_SIZE_METERS = 0.25;

export interface PlannedConstructionTiming extends ConstructionTiming {
  readonly criticalPathStages: number;
  readonly estimatedBuildTicks: number;
}

/** Computes DAG critical-path stage depth (longest dependency chain) for a validated LGG plan. */
export function computePlanCriticalPathStages(plan: LggPlan): number {
  const byId = new Map(plan.modules.map(mod => [mod.moduleId, mod]));
  const memo = new Map<string, number>();
  const visiting = new Set<string>();
  function depthOf(moduleId: string): number {
    const cached = memo.get(moduleId);
    if (cached !== undefined) return cached;
    if (visiting.has(moduleId)) throw new RangeError('Dependency cycle at ' + moduleId);
    const mod = byId.get(moduleId);
    if (!mod) throw new RangeError('Unknown module dependency: ' + moduleId);
    visiting.add(moduleId);
    let maxParent = 0;
    for (const dep of mod.dependsOn) {
      const parentDepth = depthOf(dep);
      if (parentDepth > maxParent) maxParent = parentDepth;
    }
    visiting.delete(moduleId);
    const depth = maxParent + 1;
    memo.set(moduleId, depth);
    return depth;
  }
  let maxDepth = 1;
  for (const mod of plan.modules) {
    const depth = depthOf(mod.moduleId);
    if (depth > maxDepth) maxDepth = depth;
  }
  return maxDepth;
}

/**
 * Plans bounded staged construction timing so dependency-ordered staged presentation is preserved
 * while total build latency stays capped (<= 3.0s @ 60 Hz) instead of scaling linearly with module count.
 */
export function planConstructionPresentationTiming(
  plan: LggPlan,
  firstTick: number,
  previewTicks = DEFAULT_CONSTRUCTION_PREVIEW_TICKS,
): PlannedConstructionTiming {
  const criticalPathStages = computePlanCriticalPathStages(plan);
  const moduleTicks = Math.max(
    MIN_STAGE_MODULE_TICKS,
    Math.min(MAX_SINGLE_STAGE_TICKS, Math.floor(MAX_STAGED_BUILD_TICKS / criticalPathStages)),
  );
  return {
    firstTick,
    previewTicks,
    moduleTicks,
    mode: 'staged',
    criticalPathStages,
    estimatedBuildTicks: criticalPathStages * moduleTicks,
  };
}

interface ConstructionPreparation {
  readonly readyAfterTick: number;
  readonly moduleIds: readonly string[];
}

export function createPrairieConstructionClock() {
  let waiting: { handle: ConstructionHandle; preparation?: ConstructionPreparation; resolve(admit: boolean): void } | undefined;
  let disposed = false;

  function settle(admit: boolean) {
    const current = waiting;
    waiting = undefined;
    current?.resolve(admit);
  }

  const module: ModuleDef = {
    id: 'prairie-construction-host',
    requires: [PresenterService],
    install(ctx) {
      ctx.schedule({ id: 'prairie-construction-host.admit', phase: 'admit', run({ simTick }) {
        if (!waiting) return;
        const { handle, preparation } = waiting;
        if (handle.phase === 'cancelled') {
          settle(false);
          return;
        }
        if (preparation && simTick >= preparation.readyAfterTick) {
          for (const moduleId of preparation.moduleIds) handle.markReady(moduleId);
          waiting.preparation = undefined;
        }
        if (handle.beginAdmission()) settle(true);
      } });
      return () => {
        disposed = true;
        settle(false);
      };
    },
  };

  function waitForAdmission(handle: ConstructionHandle, preparation?: ConstructionPreparation): Promise<boolean> {
    if (disposed) return Promise.resolve(false);
    if (waiting) throw new Error('Only one construction can await admission');
    return new Promise(resolve => { waiting = { handle, preparation, resolve }; });
  }

  return { module, waitForAdmission };
}

interface ConstructionBoxes {
  readonly moduleId: string;
  readonly occupiedLocalCells: readonly Aabb[];
}

export async function bindPrairieConstructionParts(requestId: string, modules: readonly ConstructionBoxes[],
  describe: typeof describeStableSurfaceBindings) {
  const text = new TextEncoder();
  async function digest(value: string): Promise<string> {
    const hash = await crypto.subtle.digest('SHA-256', text.encode(JSON.stringify(value)));
    return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
  }
  const instance = `prairie/construction/request-${await digest(requestId)}`;
  const moduleDigests = await Promise.all(modules.map(({ moduleId }) => digest(moduleId)));
  type Name = Parameters<typeof describeStableSurfaceBindings>[0][number];
  const names: Name[] = [];
  const boxes = new Map<string, readonly number[]>();
  for (const [index, { moduleId, occupiedLocalCells }] of modules.entries()) {
    if (boxes.has(moduleId)) throw new Error('Construction capture contains duplicate module IDs');
    const prefix = `${instance}/module-${moduleDigests[index]}`;
    boxes.set(moduleId, occupiedLocalCells.map((_, boxIndex) => {
      const entityKey = names.length;
      names.push({ entityKey, instance, part: `${prefix}/box-${boxIndex}`, semantic: 'structure/construction' });
      return entityKey;
    }));
  }
  const { idMap, entries } = describe(names);
  return {
    combine(base: ReturnType<typeof describeStableSurfaceBindings>) {
      const merged = { instance: { ...base.idMap.instance }, part: { ...base.idMap.part }, semantic: { ...base.idMap.semantic } };
      for (const kind of ['instance', 'part', 'semantic'] as const) {
        for (const [id, name] of Object.entries(idMap[kind])) {
          const previous = merged[kind][Number(id)];
          if (previous !== undefined && previous !== name) throw new Error('Construction capture surface ID collides with the world');
          merged[kind][Number(id)] = name;
        }
      }
      return merged;
    },
    read(base: readonly RawEntityBinding[], visible: readonly ConstructionCaptureBinding[]): readonly RawEntityBinding[] {
      const handles = new Set(base.map(binding => binding.entityKey));
      const parts = new Set<number>();
      const joined = [...base];
      for (const { visualEntity, moduleId, boxIndex } of visible) {
        const index = boxes.get(moduleId)?.[boxIndex];
        if (!Number.isInteger(visualEntity) || visualEntity < 0 || visualEntity > 0xffffffff ||
            handles.has(visualEntity) || !Number.isSafeInteger(boxIndex) || boxIndex < 0 || index === undefined || parts.has(index)) {
          throw new Error('Construction capture returned an unknown or duplicate visible part');
        }
        handles.add(visualEntity);
        parts.add(index);
        joined.push({ entityKey: visualEntity, ids: entries[index]!.ids });
      }
      return joined;
    },
  };
}

export function trackVisibleConstructionParts(
  view: Pick<ConstructionHandle, 'phase' | 'modules'>,
  modules: readonly ConstructionBoxes[],
): () => boolean {
  const nonEmptyIds = new Set(
    modules.filter(entry => entry.occupiedLocalCells.length > 0).map(entry => entry.moduleId),
  );
  return () => {
    if (view.phase !== 'building' && view.phase !== 'completed') return false;
    return view.modules.some(mod => mod.progress > 0 && nonEmptyIds.has(mod.moduleId));
  };
}

export interface ConstructionProjectionView {
  readonly planId: string;
  readonly bounds: Aabb;
  readonly modules: readonly {
    readonly moduleId: string;
    readonly bounds: Aabb;
    readonly dependsOn?: readonly string[];
  }[];
  readonly anchorMeters?: readonly [number, number, number];
}

export type ConstructionProjectionMismatchReason =
  | 'ANCHOR_MISMATCH'
  | 'PLAN_ID_MISMATCH'
  | 'PLAN_BOUNDS_MISMATCH'
  | 'MODULE_COUNT_MISMATCH'
  | 'MODULE_ID_MISMATCH'
  | 'MODULE_BOUNDS_MISMATCH'
  | 'MODULE_DEPENDS_MISMATCH';

export type ConstructionProjectionMatchResult =
  | { readonly matches: true }
  | { readonly matches: false; readonly reason: ConstructionProjectionMismatchReason; readonly moduleId?: string };

function sameConstructionAabb(left: Aabb | undefined, right: Aabb | undefined): boolean {
  if (!left || !right || left.min.length !== 3 || left.max.length !== 3 || right.min.length !== 3 || right.max.length !== 3) {
    return false;
  }
  return left.min[0] === right.min[0] && left.min[1] === right.min[1] && left.min[2] === right.min[2] &&
    left.max[0] === right.max[0] && left.max[1] === right.max[1] && left.max[2] === right.max[2];
}

function sameConstructionDependencies(left: readonly string[], right: readonly string[]): boolean {
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index++) {
    if (left[index] !== right[index]) return false;
  }
  return true;
}

/**
 * Verifies whether an active construction presentation projection matches the compiler's authoritative
 * post-placement plan. Any mismatch triggers an atomic segment rebind under the same requestId.
 */
export function inspectConstructionProjectionMatch(
  active: ConstructionProjectionView,
  authoritativePlan: LggPlan,
  authoritativeAnchorMeters?: readonly [number, number, number],
): ConstructionProjectionMatchResult {
  if (authoritativeAnchorMeters && active.anchorMeters) {
    if (active.anchorMeters[0] !== authoritativeAnchorMeters[0] ||
        active.anchorMeters[1] !== authoritativeAnchorMeters[1] ||
        active.anchorMeters[2] !== authoritativeAnchorMeters[2]) {
      return { matches: false, reason: 'ANCHOR_MISMATCH' };
    }
  }
  if (active.planId !== authoritativePlan.planId) {
    return { matches: false, reason: 'PLAN_ID_MISMATCH' };
  }
  if (!sameConstructionAabb(active.bounds, authoritativePlan.bounds)) {
    return { matches: false, reason: 'PLAN_BOUNDS_MISMATCH' };
  }
  if (active.modules.length !== authoritativePlan.modules.length) {
    return { matches: false, reason: 'MODULE_COUNT_MISMATCH' };
  }
  for (let index = 0; index < authoritativePlan.modules.length; index++) {
    const activeMod = active.modules[index];
    const authMod = authoritativePlan.modules[index];
    if (!activeMod || !authMod || activeMod.moduleId !== authMod.moduleId) {
      return { matches: false, reason: 'MODULE_ID_MISMATCH', moduleId: authMod?.moduleId ?? activeMod?.moduleId };
    }
    if (!sameConstructionAabb(activeMod.bounds, authMod.bounds)) {
      return { matches: false, reason: 'MODULE_BOUNDS_MISMATCH', moduleId: authMod.moduleId };
    }
    if (activeMod.dependsOn && !sameConstructionDependencies(activeMod.dependsOn, authMod.dependsOn)) {
      return { matches: false, reason: 'MODULE_DEPENDS_MISMATCH', moduleId: authMod.moduleId };
    }
  }
  return { matches: true };
}

export function constructionProjectionMatches(
  active: ConstructionProjectionView,
  authoritativePlan: LggPlan,
  authoritativeAnchorMeters?: readonly [number, number, number],
): boolean {
  return inspectConstructionProjectionMatch(active, authoritativePlan, authoritativeAnchorMeters).matches;
}

/**
 * Pure non-mutating admission clearance guard for a compiled AuthoritativeBuildBundle.
 * Replaces double placeModelStructure() calls so a moving player can NEVER shift anchorMeters
 * away from the recorded preview trace before commitWorldPlan.
 */
export function verifyCompiledStructureClearance(
  anchorMeters: Vec3,
  previewModules: readonly ConstructionBoxes[],
  playerBoundsMeters: Aabb,
): { readonly ok: true } | { readonly ok: false; readonly reason: 'UNSAFE_PLAYER_POSITION'; readonly message: string } {
  const anchorCells: Vec3 = [anchorMeters[0] / CELL_SIZE_METERS, anchorMeters[1] / CELL_SIZE_METERS, anchorMeters[2] / CELL_SIZE_METERS];
  for (const mod of previewModules) {
    for (const box of mod.occupiedLocalCells) {
      const minX = (box.min[0] + anchorCells[0]) * CELL_SIZE_METERS;
      const minY = (box.min[1] + anchorCells[1]) * CELL_SIZE_METERS;
      const minZ = (box.min[2] + anchorCells[2]) * CELL_SIZE_METERS;
      const maxX = (box.max[0] + anchorCells[0]) * CELL_SIZE_METERS;
      const maxY = (box.max[1] + anchorCells[1]) * CELL_SIZE_METERS;
      const maxZ = (box.max[2] + anchorCells[2]) * CELL_SIZE_METERS;
      if (minX < playerBoundsMeters.max[0] && playerBoundsMeters.min[0] < maxX &&
          minY < playerBoundsMeters.max[1] && playerBoundsMeters.min[1] < maxY &&
          minZ < playerBoundsMeters.max[2] && playerBoundsMeters.min[2] < maxZ) {
        return {
          ok: false,
          reason: 'UNSAFE_PLAYER_POSITION',
          message: '请先离开将被占用的空间，再建造结构。',
        };
      }
    }
  }
  return { ok: true };
}
