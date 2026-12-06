import type { WorldOp } from '../../contracts/command.ts';
import type { LggCompileContext, LggCompiledModuleRange, LggCompileResult } from '../../contracts/services/content.ts';
import type { Aabb, ChunkKey, MaterialId, Vec3 } from '../../contracts/world.ts';

const chunkEdge = 32;
const coordinateLimit = 32_768;
const moduleLimit = 64;
const opLimit = 256;
const chunkLimit = 256;
const cellLimit = 1_048_576;
const identifier = /^[a-z][a-z0-9-]{0,63}$/;
const axes = [0, 1, 2] as const;

type FillBox = Extract<WorldOp, { type: 'fillBox' }>;
type CompileError = Extract<LggCompileResult, { ok: false }>['code'];

interface CoarseModule {
  readonly bounds: Aabb;
  readonly dependencies: readonly string[];
}

class CompileIssue extends Error {
  readonly code: CompileError;
  readonly path: string;

  constructor(code: CompileError, path: string, message: string) {
    super(message);
    this.code = code;
    this.path = path;
  }
}

function invalid(path: string, message: string): never {
  throw new CompileIssue('INVALID_INPUT', path, message);
}

function limit(path: string, message: string): never {
  throw new CompileIssue('RESOURCE_LIMIT', path, message);
}

function record(value: unknown, path: string, keys: readonly string[]): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) invalid(path, 'Expected an object');
  const prototype: unknown = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) invalid(path, 'Expected a plain object');
  if (Object.keys(value).some(key => !keys.includes(key))) invalid(path, 'Object has an unsupported field');
  return value as Record<string, unknown>;
}

function id(value: unknown, path: string): string {
  if (typeof value !== 'string' || !identifier.test(value)) invalid(path, 'Expected an ASCII plan or module identifier');
  return value;
}

function coord(value: unknown, path: string): Vec3 {
  if (!Array.isArray(value) || value.length !== 3) invalid(path, 'Expected three integer cell coordinates');
  const tuple: readonly unknown[] = value;
  function read(axis: 0 | 1 | 2): number {
    const entry = tuple[axis];
    if (typeof entry !== 'number' || !Number.isInteger(entry)) invalid(path, 'Expected integer cell coordinates');
    if (Math.abs(entry) > coordinateLimit) limit(path, 'Cell coordinate exceeds the plan limit');
    return entry === 0 ? 0 : entry;
  }
  return [read(0), read(1), read(2)];
}

function box(value: unknown, path: string): Aabb {
  const input = record(value, path, ['min', 'max']);
  const min = coord(input.min, `${path}.min`);
  const max = coord(input.max, `${path}.max`);
  if (axes.some(axis => min[axis] >= max[axis])) invalid(path, 'A box must have positive extent on every axis');
  return { min, max };
}

function contains(outer: Aabb, inner: Aabb): boolean {
  return axes.every(axis => outer.min[axis] <= inner.min[axis] && inner.max[axis] <= outer.max[axis]);
}

function intersects(a: Aabb, b: Aabb): boolean {
  return a.min[0] < b.max[0] && b.min[0] < a.max[0] &&
    a.min[1] < b.max[1] && b.min[1] < a.max[1] &&
    a.min[2] < b.max[2] && b.min[2] < a.max[2];
}

function readPlan(planValue: unknown): Map<string, CoarseModule> {
  const plan = record(planValue, 'plan', ['planId', 'title', 'mobility', 'massKg', 'motionIntent', 'bounds', 'modules']);
  id(plan.planId, 'plan.planId');
  const bounds = box(plan.bounds, 'plan.bounds');
  if (!Array.isArray(plan.modules) || plan.modules.length === 0) invalid('plan.modules', 'Expected at least one module');
  if (plan.modules.length > moduleLimit) limit('plan.modules', 'Too many structure modules');

  const modules = new Map<string, CoarseModule>();
  for (const [index, value] of plan.modules.entries()) {
    const path = `plan.modules[${index}]`;
    const module = record(value, path, ['moduleId', 'bounds', 'dependsOn']);
    const moduleId = id(module.moduleId, `${path}.moduleId`);
    if (modules.has(moduleId)) invalid(`${path}.moduleId`, 'Duplicate coarse module identifier');
    const moduleBounds = box(module.bounds, `${path}.bounds`);
    if (!contains(bounds, moduleBounds)) invalid(`${path}.bounds`, 'Module extends outside the declared plan');
    if (!Array.isArray(module.dependsOn)) invalid(`${path}.dependsOn`, 'Expected a dependency list');
    if (module.dependsOn.length >= moduleLimit) limit(`${path}.dependsOn`, 'Too many dependencies');
    const dependencies = Array.from(module.dependsOn, value => id(value, `${path}.dependsOn`)).sort();
    if (new Set(dependencies).size !== dependencies.length) invalid(`${path}.dependsOn`, 'Duplicate module dependency');
    modules.set(moduleId, { bounds: moduleBounds, dependencies });
  }
  return modules;
}

function orderedModules(modules: ReadonlyMap<string, CoarseModule>): string[] {
  const ordered: string[] = [];
  const active = new Set<string>();
  const visited = new Set<string>();
  function visit(moduleId: string): void {
    if (visited.has(moduleId)) return;
    const module = modules.get(moduleId);
    if (!module) invalid(`plan.modules.${moduleId}`, 'Dependency refers to an unknown module');
    if (active.has(moduleId)) invalid(`plan.modules.${moduleId}`, 'Module dependencies form a cycle');
    active.add(moduleId);
    for (const dependency of module.dependencies) visit(dependency);
    active.delete(moduleId);
    visited.add(moduleId);
    ordered.push(moduleId);
  }
  for (const moduleId of [...modules.keys()].sort()) visit(moduleId);
  return ordered;
}

/** Partition the solid around one contained cutout into at most six disjoint boxes. */
function cutBox(bounds: Aabb, cutout: Aabb): Aabb[] {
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

const maxCutoutsPerModule = 24;

function subtractBoxes(pieces: readonly Aabb[], cutout: Aabb): Aabb[] {
  const next: Aabb[] = [];
  for (const piece of pieces) {
    if (!intersects(piece, cutout)) {
      next.push(piece);
      continue;
    }
    const overlap: Aabb = {
      min: [
        Math.max(piece.min[0], cutout.min[0]),
        Math.max(piece.min[1], cutout.min[1]),
        Math.max(piece.min[2], cutout.min[2]),
      ],
      max: [
        Math.min(piece.max[0], cutout.max[0]),
        Math.min(piece.max[1], cutout.max[1]),
        Math.min(piece.max[2], cutout.max[2]),
      ],
    };
    for (const part of cutBox(piece, overlap)) next.push(part);
  }
  return next;
}

function readDetails(values: unknown, modules: ReadonlyMap<string, CoarseModule>,
  allowedMaterials: ReadonlySet<MaterialId>): Map<string, readonly FillBox[]> {
  if (!Array.isArray(values)) invalid('modules', 'Expected the detailed module list');
  if (values.length > moduleLimit) limit('modules', 'Too many detailed modules');
  if (values.length !== modules.size) invalid('modules', 'Each coarse module needs one detailed module');

  const details = new Map<string, readonly FillBox[]>();
  for (const [index, value] of values.entries()) {
    const path = `modules[${index}]`;
    const input = record(value, path, ['moduleId', 'revision', 'description']);
    const moduleId = id(input.moduleId, `${path}.moduleId`);
    const coarse = modules.get(moduleId);
    if (!coarse || details.has(moduleId)) invalid(`${path}.moduleId`, 'Unknown or duplicate detailed module identifier');
    if (typeof input.revision !== 'number' || !Number.isSafeInteger(input.revision) || input.revision < 1) {
      invalid(`${path}.revision`, 'Expected a positive module revision');
    }
    const description = record(input.description, `${path}.description`, ['kind', 'materialId', 'cutout', 'cutouts']);
    if (description.kind !== 'grid-box-v1') invalid(`${path}.description.kind`, 'Unknown structure description');
    const { materialId } = description;
    if (typeof materialId !== 'string' || materialId.length === 0 || materialId.length > 128 || !allowedMaterials.has(materialId)) {
      invalid(`${path}.description.materialId`, 'Expected a material from the active catalog');
    }
    const hasCutout = Object.hasOwn(description, 'cutout');
    const hasCutouts = Object.hasOwn(description, 'cutouts');
    if (hasCutout && hasCutouts) invalid(`${path}.description`, 'Cannot specify both cutout and cutouts');
    let pieces: Aabb[] = [coarse.bounds];
    if (hasCutout) {
      const cutoutPath = `${path}.description.cutout`;
      const cutout = box(description.cutout, cutoutPath);
      if (!contains(coarse.bounds, cutout)) invalid(cutoutPath, 'Cutout extends outside its module');
      pieces = cutBox(coarse.bounds, cutout);
      if (pieces.length === 0) invalid(cutoutPath, 'Cutout removes the whole module');
    } else if (hasCutouts) {
      const cutoutsPath = `${path}.description.cutouts`;
      if (!Array.isArray(description.cutouts) || description.cutouts.length === 0) {
        invalid(cutoutsPath, 'Expected a non-empty list of cutouts');
      }
      if (description.cutouts.length > maxCutoutsPerModule) {
        limit(cutoutsPath, 'Too many cutouts on a single module');
      }
      for (const [cutIndex, rawCut] of description.cutouts.entries()) {
        const itemPath = `${cutoutsPath}[${cutIndex}]`;
        const cutout = box(rawCut, itemPath);
        if (!contains(coarse.bounds, cutout)) invalid(itemPath, 'Cutout extends outside its module');
        pieces = subtractBoxes(pieces, cutout);
        if (pieces.length === 0) invalid(itemPath, 'Cutouts remove the whole module');
      }
    }
    details.set(moduleId, pieces.map(aabb => ({ type: 'fillBox', aabb, materialId })));
  }
  return details;
}

function volume({ min, max }: Aabb): number {
  return (max[0] - min[0]) * (max[1] - min[1]) * (max[2] - min[2]);
}

function touchChunks({ min, max }: Aabb, chunks: Set<ChunkKey>, path: string): void {
  const lo = min.map(n => Math.floor(n / chunkEdge));
  const hi = max.map(n => Math.floor((n - 1) / chunkEdge));
  if ((hi[0] - lo[0] + 1) * (hi[1] - lo[1] + 1) * (hi[2] - lo[2] + 1) > chunkLimit) {
    limit(path, 'A fill box spans too many world chunks');
  }
  for (let x = lo[0]; x <= hi[0]; x += 1) {
    for (let y = lo[1]; y <= hi[1]; y += 1) {
      for (let z = lo[2]; z <= hi[2]; z += 1) {
        chunks.add(`${x},${y},${z}`);
        if (chunks.size > chunkLimit) limit(path, 'The plan touches too many world chunks');
      }
    }
  }
}

/** Compile a cold, untrusted structure proposal without reading or changing the live world. */
export function compileGridLgg(plan: unknown, modules: unknown, context: LggCompileContext): LggCompileResult {
  try {
    if (!Number.isSafeInteger(context.worldRevision) || context.worldRevision < 0) {
      invalid('context.worldRevision', 'Expected a nonnegative snapshot revision');
    }
    const coarse = readPlan(plan);
    const order = orderedModules(coarse);
    const details = readDetails(modules, coarse, context.allowedMaterials);
    const ops: FillBox[] = [];
    const moduleRanges: LggCompiledModuleRange[] = [];
    const touchedChunks = new Set<ChunkKey>();
    let occupiedCells = 0;
    for (const moduleId of order) {
      const path = `modules.${moduleId}`;
      const firstOp = ops.length;
      for (const op of details.get(moduleId)!) {
        if (ops.length === opLimit) limit(path, 'Too many compressed fill boxes');
        occupiedCells += volume(op.aabb);
        if (occupiedCells > cellLimit) limit(path, 'The plan occupies too many world cells');
        if (ops.some(previous => intersects(previous.aabb, op.aabb))) invalid(path, 'Solid geometry overlaps another module');
        touchChunks(op.aabb, touchedChunks, path);
        ops.push(op);
      }
      moduleRanges.push({ moduleId, firstOp, opCount: ops.length - firstOp });
    }
    return { ok: true, moduleRanges, patch: {
      ops, touchedChunks: [...touchedChunks].sort(), touchedEntities: [], dependencies: { worldRevision: context.worldRevision },
    } };
  } catch (error) {
    if (!(error instanceof CompileIssue)) throw error;
    return { ok: false, code: error.code, path: error.path, message: error.message };
  }
}
