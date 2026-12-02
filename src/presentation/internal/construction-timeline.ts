// @deterministic
import type { LggPlan } from '../../contracts/command.ts';
import type { Aabb, Vec3 } from '../../contracts/world.ts';

const maximumModules = 64;
const axes = [0, 1, 2] as const;

export type ConstructionPhase = 'preview' | 'building' | 'completed' | 'cancelled';

export interface ConstructionTiming {
  readonly firstTick: number;
  readonly previewTicks: number;
  readonly moduleTicks: number;
  readonly mode: 'staged' | 'together';
}

export interface ConstructionModuleView {
  readonly moduleId: string;
  readonly bounds: Aabb;
  readonly startTick: number | null;
  readonly finishTick: number | null;
  readonly progress: number;
}

export interface ConstructionTimeline {
  readonly planId: string;
  readonly bounds: Aabb;
  readonly modules: readonly ConstructionModuleView[];
  readonly phase: ConstructionPhase;
  readonly tick: number;
  readonly skipped: boolean;
  readonly admissionStarted: boolean;
  markReady(moduleId: string): boolean;
  requestSkip(): boolean;
  requestCancel(): boolean;
  advance(tick: number): void;
  beginAdmission(): boolean;
}

function copyBounds(value: Aabb, path: string): Aabb {
  if (!value || !Array.isArray(value.min) || !Array.isArray(value.max) ||
      value.min.length !== 3 || value.max.length !== 3 ||
      axes.some(axis => !Number.isFinite(value.min[axis]) || !Number.isFinite(value.max[axis]) ||
        value.min[axis] >= value.max[axis])) {
    throw new RangeError(path + ': expected finite nonempty bounds');
  }
  function copyVector(vector: Vec3): Vec3 {
    return Object.freeze([vector[0], vector[1], vector[2]]);
  }
  return Object.freeze({ min: copyVector(value.min), max: copyVector(value.max) });
}

/** Cold work shared by live and replay paths. Validates all edges before running a tick. */
function compile(plan: LggPlan) {
  if (!plan || typeof plan.planId !== 'string' || !plan.planId.length ||
      !Array.isArray(plan.modules) || !plan.modules.length || plan.modules.length > maximumModules) {
    throw new RangeError('Expected an identified plan with 1 to 64 modules');
  }
  const bounds = copyBounds(plan.bounds, 'bounds');
  const indices = new Map<string, number>();
  const modules = plan.modules.map((module, index) => {
    const { moduleId } = module;
    if (typeof moduleId !== 'string' || !moduleId.length || indices.has(moduleId)) {
      throw new RangeError('Invalid or duplicate module ID at index ' + index);
    }
    const ownBounds = copyBounds(module.bounds, 'modules[' + index + '].bounds');
    if (axes.some(axis => ownBounds.min[axis] < bounds.min[axis] || ownBounds.max[axis] > bounds.max[axis])) {
      throw new RangeError('Module ' + moduleId + ' exceeds plan bounds');
    }
    indices.set(moduleId, index);
    return { moduleId, bounds: ownBounds };
  });
  const dependencies = plan.modules.map(({ dependsOn, moduleId }) => {
    if (!Array.isArray(dependsOn) || dependsOn.length >= modules.length) {
      throw new RangeError('Invalid dependencies for ' + moduleId);
    }
    const seen = new Set<number>();
    return dependsOn.map(dependency => {
      const index = indices.get(dependency);
      if (index === undefined || dependency === moduleId || seen.has(index)) {
        throw new RangeError('Invalid dependency for ' + moduleId + ': ' + dependency);
      }
      seen.add(index);
      return index;
    });
  });

  const order: number[] = [];
  const visits = new Uint8Array(modules.length);
  function visit(index: number) {
    if (visits[index] === 2) return;
    if (visits[index] === 1) throw new RangeError('Dependency cycle at ' + modules[index].moduleId);
    visits[index] = 1;
    for (const dependency of dependencies[index]) visit(dependency);
    visits[index] = 2;
    order.push(index);
  }
  for (let index = 0; index < modules.length; index++) visit(index);
  return { planId: plan.planId, bounds, modules, indices, dependencies, order };
}

/** Presentation only. Call advance from the kernel's growth phase with its absolute tick. */
export function createConstructionTimeline(plan: LggPlan, timing: ConstructionTiming): ConstructionTimeline {
  const { firstTick, previewTicks, moduleTicks, mode } = timing;
  const firstBuildTick = firstTick + previewTicks;
  if (![firstTick, previewTicks, moduleTicks, firstBuildTick + moduleTicks].every(Number.isSafeInteger) ||
      firstTick < 1 || previewTicks < 1 || moduleTicks < 1 || (mode !== 'staged' && mode !== 'together')) {
    throw new RangeError('Invalid fixed-step construction timing');
  }
  const projection = compile(plan);
  const count = projection.modules.length;
  const ready = new Uint8Array(count);
  const completed = new Uint8Array(count);
  const starts = new Float64Array(count).fill(Infinity);
  const finishes = new Float64Array(count).fill(Infinity);
  let readyCount = 0;
  let remaining = count;
  let nextCompletion = Infinity;
  let readinessChanged = false;
  let cancelPending = false;
  let skipPending = false;
  let phase: ConstructionPhase = 'preview';
  let tick = firstTick - 1;
  let skipped = false;
  let admitted = false;

  const view = Object.freeze(projection.modules.map(({ moduleId, bounds }, index) => Object.freeze({
    moduleId, bounds,
    get startTick() { return starts[index] === Infinity ? null : starts[index]; },
    get finishTick() { return finishes[index] === Infinity ? null : finishes[index]; },
    get progress() {
      if (phase === 'cancelled' || starts[index] === Infinity) return 0;
      if (tick >= finishes[index]) return 1;
      return (tick - starts[index]) / (finishes[index] - starts[index]);
    },
  })));

  function dependenciesFinished(index: number): boolean {
    const dependencies = projection.dependencies[index];
    for (let edge = 0; edge < dependencies.length; edge++) {
      if (!completed[dependencies[edge]]) return false;
    }
    return true;
  }

  function progressModules() {
    nextCompletion = Infinity;
    for (let position = 0; position < projection.order.length; position++) {
      const index = projection.order[position];
      if (completed[index]) continue;
      if (starts[index] === Infinity) {
        if (!ready[index] || (mode === 'staged' && !dependenciesFinished(index))) continue;
        starts[index] = tick;
        finishes[index] = tick + moduleTicks;
        phase = 'building';
      }
      if (skipped) finishes[index] = tick;
      if (finishes[index] <= tick) {
        completed[index] = 1;
        remaining--;
      } else {
        nextCompletion = Math.min(nextCompletion, finishes[index]);
      }
    }
    if (remaining === 0) phase = 'completed';
  }

  return {
    planId: projection.planId,
    bounds: projection.bounds,
    modules: view,
    get phase() { return phase; },
    get tick() { return tick; },
    get skipped() { return skipped; },
    get admissionStarted() { return admitted; },
    markReady(moduleId) {
      const index = projection.indices.get(moduleId);
      if (index === undefined) throw new RangeError('Unknown construction module: ' + moduleId);
      if (phase === 'cancelled' || cancelPending || ready[index]) return false;
      ready[index] = 1;
      readyCount++;
      readinessChanged = true;
      return true;
    },
    requestSkip() {
      if (phase === 'cancelled' || phase === 'completed' || cancelPending || skipped || skipPending) return false;
      skipPending = true;
      return true;
    },
    requestCancel() {
      if (phase === 'cancelled' || admitted || cancelPending) return false;
      cancelPending = true;
      return true;
    },
    advance(nextTick) {
      if (nextTick === tick) return;
      if (nextTick !== tick + 1 || !Number.isSafeInteger(nextTick + moduleTicks)) {
        throw new RangeError('Construction needs consecutive safe fixed ticks');
      }
      tick = nextTick;
      if (cancelPending) {
        phase = 'cancelled';
        cancelPending = false;
        return;
      }
      if (phase === 'cancelled' || phase === 'completed' || tick < firstBuildTick) return;
      if (!readinessChanged && !skipPending && tick !== firstBuildTick && tick < nextCompletion) return;
      readinessChanged = false;
      if (skipPending) {
        skipped = true;
        skipPending = false;
      }
      if (mode === 'together' && readyCount !== count) return;
      progressModules();
    },
    beginAdmission() {
      if (phase !== 'completed' || cancelPending || admitted) return false;
      admitted = true;
      return true;
    },
  };
}
