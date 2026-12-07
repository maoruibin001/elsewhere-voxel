import { validateAutonomousMotionIntent } from '../../contracts/autonomous-motion.ts';
import type { ErrorCode, LggModule, LggPlan } from '../../contracts/command.ts';
import type { Aabb, Vec3 } from '../../contracts/world.ts';
import { isRecord } from './json.ts';

export const maxGridCandidateBytes = 65_536;
const maxModules = 64;
const coordinateLimit = 32_768;
const identifier = /^[a-z][a-z0-9-]{0,63}$/;
const axes = [0, 1, 2] as const;
const encoder = new TextEncoder();

type CandidateError = Extract<ErrorCode, 'INVALID_INPUT' | 'RESOURCE_LIMIT'>;
type StructureCandidate =
  | { readonly ok: true; readonly plan: LggPlan; readonly modules: readonly LggModule[] }
  | { readonly ok: false; readonly code: CandidateError; readonly path: string; readonly message: string };

class InvalidCandidate extends Error {
  readonly path: string;
  readonly code: CandidateError;

  constructor(path: string, message: string, code: CandidateError) {
    super(message);
    this.path = path;
    this.code = code;
  }
}

function reject(path: string, message: string, code: CandidateError = 'INVALID_INPUT'): never {
  throw new InvalidCandidate(path, message, code);
}

function object(value: unknown, path: string, required: readonly string[], optional?: string): Record<string, unknown> {
  if (!isRecord(value) || required.some(key => !Object.hasOwn(value, key)) ||
      Object.keys(value).some(key => !required.includes(key) && key !== optional)) {
    reject(path, 'Unexpected object fields');
  }
  return value;
}

function list(value: unknown, path: string, minimum: number, maximum: number): readonly unknown[] {
  if (!Array.isArray(value) || value.length < minimum) reject(path, 'Expected a list');
  if (value.length > maximum) reject(path, 'List exceeds the candidate limit', 'RESOURCE_LIMIT');
  return value;
}

function readId(value: unknown, path: string): string {
  if (typeof value !== 'string' || !identifier.test(value)) reject(path, 'Expected a structure identifier');
  return value;
}

function vector(value: unknown, path: string): Vec3 {
  if (!Array.isArray(value) || value.length !== 3) reject(path, 'Expected three XYZ coordinates');
  const values: readonly unknown[] = value;
  function component(axis: 0 | 1 | 2): number {
    const coordinate = values[axis];
    if (typeof coordinate !== 'number' || !Number.isSafeInteger(coordinate)) reject(path, 'Expected integer cell coordinates');
    if (Math.abs(coordinate) > coordinateLimit) reject(path, 'Cell coordinate exceeds the candidate limit', 'RESOURCE_LIMIT');
    return coordinate === 0 ? 0 : coordinate;
  }
  return [component(0), component(1), component(2)];
}

function box(value: unknown, path: string, outer?: Aabb): Aabb {
  const input = object(value, path, ['min', 'max']);
  const min = vector(input.min, path + '.min');
  const max = vector(input.max, path + '.max');
  if (axes.some(axis => min[axis] >= max[axis])) reject(path, 'A half-open box needs positive extents');
  if (outer && axes.some(axis => min[axis] < outer.min[axis] || max[axis] > outer.max[axis])) {
    reject(path, 'Box exceeds its declared outer bounds');
  }
  return { min, max };
}

function rejectDependencyCycles(modules: LggPlan['modules']): void {
  const byId = new Map(modules.map(module => [module.moduleId, module]));
  const visiting = new Set<string>();
  const complete = new Set<string>();
  function visit(moduleId: string): void {
    if (complete.has(moduleId)) return;
    if (visiting.has(moduleId)) reject('plan.modules', 'Coarse modules have a dependency cycle');
    visiting.add(moduleId);
    for (const id of byId.get(moduleId)!.dependsOn) visit(id);
    visiting.delete(moduleId);
    complete.add(moduleId);
  }
  for (const { moduleId } of modules) visit(moduleId);
}

function readPlan(value: unknown): LggPlan {
  if (!isRecord(value)) reject('plan', 'Unexpected object fields');
  const allowedKeys = new Set(['planId', 'title', 'mobility', 'massKg', 'motionIntent', 'placement', 'bounds', 'modules']);
  if (!Object.hasOwn(value, 'planId') || !Object.hasOwn(value, 'bounds') || !Object.hasOwn(value, 'modules') ||
      Object.keys(value).some(key => !allowedKeys.has(key))) {
    reject('plan', 'Unexpected object fields');
  }
  const plan = value;
  const planId = readId(plan.planId, 'plan.planId');
  let title: string | undefined;
  if (Object.hasOwn(plan, 'title') && plan.title !== null && plan.title !== undefined) {
    if (typeof plan.title !== 'string' || !plan.title.trim() || plan.title.length > 80 ||
        /[\u0000-\u001f\u007f\u2028\u2029]/u.test(plan.title)) {
      reject('plan.title', 'Expected a concise display title');
    }
    title = plan.title.trim();
  }
  let mobility: LggPlan['mobility'];
  if (Object.hasOwn(plan, 'mobility') && plan.mobility !== null && plan.mobility !== undefined) {
    if (plan.mobility !== 'static' && plan.mobility !== 'pushable' && plan.mobility !== 'flying') {
      reject('plan.mobility', 'Expected static, pushable or flying mobility');
    }
    mobility = plan.mobility;
  }
  let massKg: number | undefined;
  if (Object.hasOwn(plan, 'massKg') && plan.massKg !== null && plan.massKg !== undefined) {
    if (typeof plan.massKg !== 'number' || !Number.isFinite(plan.massKg) || plan.massKg <= 0 || plan.massKg > 500) {
      reject('plan.massKg', 'Expected a positive mass in kg up to 500');
    }
    massKg = plan.massKg;
  }
  let motionIntent: LggPlan['motionIntent'];
  if (Object.hasOwn(plan, 'motionIntent') && plan.motionIntent !== null && plan.motionIntent !== undefined) {
    const checked = validateAutonomousMotionIntent(plan.motionIntent);
    if (!checked.ok) reject('plan.motionIntent', checked.message);
    motionIntent = checked.intent;
  }
  let placement: LggPlan['placement'];
  if (Object.hasOwn(plan, 'placement') && plan.placement !== null && plan.placement !== undefined) {
    const placeObj = object(plan.placement, 'plan.placement', ['forwardMeters', 'rightMeters']);
    const fwd = placeObj.forwardMeters;
    const right = placeObj.rightMeters;
    if (typeof fwd !== 'number' || !Number.isFinite(fwd) || fwd < -20 || fwd > 28) {
      reject('plan.placement.forwardMeters', 'Expected forwardMeters in [-20, 28]');
    }
    if (typeof right !== 'number' || !Number.isFinite(right) || right < -24 || right > 24) {
      reject('plan.placement.rightMeters', 'Expected rightMeters in [-24, 24]');
    }
    placement = { forwardMeters: Math.round(fwd * 4) / 4, rightMeters: Math.round(right * 4) / 4 };
  }
  const bounds = box(plan.bounds, 'plan.bounds');
  const ids = new Set<string>();
  const modules = list(plan.modules, 'plan.modules', 1, maxModules).map((value, index) => {
    const path = 'plan.modules[' + index + ']';
    const module = object(value, path, ['moduleId', 'bounds', 'dependsOn']);
    const moduleId = readId(module.moduleId, path + '.moduleId');
    if (ids.has(moduleId)) reject(path + '.moduleId', 'Duplicate coarse module');
    ids.add(moduleId);
    const dependsOn = list(module.dependsOn, path + '.dependsOn', 0, maxModules - 1)
      .map(dependency => readId(dependency, path + '.dependsOn'));
    if (new Set(dependsOn).size !== dependsOn.length || dependsOn.includes(moduleId)) {
      reject(path + '.dependsOn', 'Duplicate or self-referencing dependency');
    }
    return { moduleId, bounds: box(module.bounds, path + '.bounds', bounds), dependsOn };
  });
  for (const [index, module] of modules.entries()) {
    if (module.dependsOn.some(dependency => !ids.has(dependency))) {
      reject('plan.modules[' + index + '].dependsOn', 'Dependency has no coarse module');
    }
  }
  rejectDependencyCycles(modules);
  return {
    planId,
    ...(title ? { title } : {}),
    ...(mobility ? { mobility } : {}),
    ...(massKg !== undefined ? { massKg } : {}),
    ...(motionIntent ? { motionIntent } : {}),
    ...(placement ? { placement } : {}),
    bounds,
    modules,
  };
}

const maxCutoutsPerModule = 24;

function readDetailedModule(value: unknown, path: string, expectedBounds: Aabb): LggModule {
  const module = object(value, path, ['moduleId', 'revision', 'description']);
  const moduleId = readId(module.moduleId, path + '.moduleId');
  const revision = module.revision;
  if (typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 1) {
    reject(path + '.revision', 'Expected a positive module revision');
  }
  const descriptionPath = path + '.description';
  if (!isRecord(module.description)) reject(descriptionPath, 'Unexpected object fields');
  const descKeys = Object.keys(module.description);
  if (!Object.hasOwn(module.description, 'kind') || !Object.hasOwn(module.description, 'materialId') ||
      descKeys.some(key => key !== 'kind' && key !== 'materialId' && key !== 'cutout' && key !== 'cutouts')) {
    reject(descriptionPath, 'Unexpected object fields');
  }
  const hasCutout = Object.hasOwn(module.description, 'cutout');
  const hasCutouts = Object.hasOwn(module.description, 'cutouts');
  if (hasCutout && hasCutouts) reject(descriptionPath, 'Cannot specify both cutout and cutouts');
  const { kind, materialId } = module.description;
  if (kind !== 'grid-box-v1') reject(descriptionPath + '.kind', 'Unknown structure description');
  if (typeof materialId !== 'string' || materialId.trim().length === 0 || materialId.length > 128) {
    reject(descriptionPath + '.materialId', 'Expected a material identifier');
  }
  if (!hasCutout && !hasCutouts) return { moduleId, revision, description: { kind, materialId } };
  if (hasCutout) {
    const cutoutPath = descriptionPath + '.cutout';
    const { min, max } = box(module.description.cutout, cutoutPath, expectedBounds);
    if (axes.every(axis => min[axis] === expectedBounds.min[axis] && max[axis] === expectedBounds.max[axis])) {
      reject(cutoutPath, 'Cutout removes the entire module');
    }
    return { moduleId, revision, description: { kind, materialId, cutout: { min, max } } };
  }
  const cutoutsPath = descriptionPath + '.cutouts';
  const rawCutouts = list(module.description.cutouts, cutoutsPath, 1, maxCutoutsPerModule);
  const parsedCutouts = rawCutouts.map((raw, idx) => {
    const itemPath = `${cutoutsPath}[${idx}]`;
    const { min, max } = box(raw, itemPath, expectedBounds);
    if (axes.every(axis => min[axis] === expectedBounds.min[axis] && max[axis] === expectedBounds.max[axis])) {
      reject(itemPath, 'Cutout removes the entire module');
    }
    return { min, max };
  });
  return { moduleId, revision, description: { kind, materialId, cutouts: parsedCutouts } };
}

function readModules(value: unknown, plan: LggPlan): readonly LggModule[] {
  const remaining = new Map(plan.modules.map(module => [module.moduleId, module.bounds]));
  const inputs = list(value, 'modules', 1, maxModules);
  if (inputs.length !== remaining.size) reject('modules', 'Each coarse module needs one detailed module');
  return inputs.map((value, index): LggModule => {
    const path = 'modules[' + index + ']';
    const moduleObj = object(value, path, ['moduleId', 'revision', 'description']);
    const moduleId = readId(moduleObj.moduleId, path + '.moduleId');
    const bounds = remaining.get(moduleId);
    if (!bounds) reject(path + '.moduleId', 'Unknown or duplicate detailed module');
    remaining.delete(moduleId);
    return readDetailedModule(value, path, bounds);
  });
}

/** Validate a streamed coarse plan using the exact same rules as final candidate parsing. */
export function readLggCoarsePlan(value: unknown): { readonly ok: true; readonly plan: LggPlan }
  | { readonly ok: false; readonly code: CandidateError; readonly path: string; readonly message: string } {
  try {
    return { ok: true, plan: readPlan(value) };
  } catch (error) {
    if (!(error instanceof InvalidCandidate)) throw error;
    return { ok: false, code: error.code, path: error.path, message: error.message };
  }
}

/** Validate one streamed detailed module against its declared coarse plan bounds. */
export function readLggModule(value: unknown, plan: LggPlan): { readonly ok: true; readonly module: LggModule }
  | { readonly ok: false; readonly code: CandidateError; readonly path: string; readonly message: string } {
  try {
    const moduleObj = object(value, 'module', ['moduleId', 'revision', 'description']);
    const moduleId = readId(moduleObj.moduleId, 'module.moduleId');
    const coarse = plan.modules.find(item => item.moduleId === moduleId);
    if (!coarse) reject('module.moduleId', 'Unknown detailed module');
    return { ok: true, module: readDetailedModule(value, 'module', coarse.bounds) };
  } catch (error) {
    if (!(error instanceof InvalidCandidate)) throw error;
    return { ok: false, code: error.code, path: error.path, message: error.message };
  }
}

/** Parse a provisional wire candidate. The content compiler must still validate the geometry and catalog. */
export function parseGridBoxCandidate(rawOutput: string): StructureCandidate {
  if (rawOutput.length > maxGridCandidateBytes || encoder.encode(rawOutput).length > maxGridCandidateBytes) {
    return { ok: false, code: 'RESOURCE_LIMIT', path: 'output', message: 'Structure candidate exceeds the UTF-8 size limit' };
  }
  let value: unknown;
  try {
    value = JSON.parse(rawOutput);
  } catch {
    return { ok: false, code: 'INVALID_INPUT', path: 'output', message: 'Expected a JSON structure candidate' };
  }
  return readGridBoxCandidate(value);
}

/** Shared shape validation after the enclosing transport has checked its byte limit. */
export function readGridBoxCandidate(value: unknown): StructureCandidate {
  try {
    const candidate = object(value, 'output', ['plan', 'modules']);
    const plan = readPlan(candidate.plan);
    return { ok: true, plan, modules: readModules(candidate.modules, plan) };
  } catch (error) {
    if (!(error instanceof InvalidCandidate)) throw error;
    return { ok: false, code: error.code, path: error.path, message: error.message };
  }
}
