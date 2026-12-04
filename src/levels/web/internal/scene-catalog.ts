import type { WorldOp, WorldPatch } from '../../../contracts/command.ts';
import type { LevelCatalogEntry, LevelDef, LevelFailure, LevelPreparationContext } from '../../../contracts/services/levels.ts';
import type { ChunkKey, MaterialId, Pose, Vec3 } from '../../../contracts/world.ts';

type BoxFill = Extract<WorldOp, { type: 'fillBox' }>;
type FailureCode = LevelFailure['code'];

const limits = Object.freeze({
  manifestBytes: 131_072,
  scenes: 64,
  references: 32,
  boxes: 256,
  chunks: 256,
  cellWrites: 1_048_576,
  cellCoordinate: 32_768,
});
const chunkEdge = 32;
const cellSizeMeters = 0.25;
const chunkRadius = limits.cellCoordinate / chunkEdge;
const chunkRange = chunkRadius * 2;
const idPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const tokenPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*@[1-9][0-9]{0,8}$/;

export class SceneManifestError extends Error {
  readonly code: FailureCode;
  readonly path: string;

  constructor(code: FailureCode, path: string, message: string) {
    super(`${path}: ${message}`);
    this.name = 'SceneManifestError';
    this.code = code;
    this.path = path;
  }
}

function reject(code: FailureCode, path: string, message: string): never {
  throw new SceneManifestError(code, path, message);
}

function fields(value: unknown, allowed: readonly string[], path: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)) {
    reject('INVALID_INPUT', path, 'Expected a plain data object');
  }
  if (Object.keys(value).some((key) => !allowed.includes(key))) {
    reject('INVALID_INPUT', path, 'Unexpected field');
  }
  return value as Record<string, unknown>;
}

function identifier(value: unknown, pattern: RegExp, path: string): string {
  if (typeof value !== 'string' || value.length > 64 || !pattern.test(value)) {
    reject('INVALID_INPUT', path, 'Invalid identifier');
  }
  return value;
}

function references(value: unknown, pattern: RegExp, path: string): readonly string[] {
  if (!Array.isArray(value)) reject('INVALID_INPUT', path, 'Expected a reference list');
  if (value.length > limits.references) reject('RESOURCE_LIMIT', path, 'Too many references');
  const seen = new Set<string>();
  for (const entry of value) {
    const id = identifier(entry, pattern, path);
    if (seen.has(id)) reject('INVALID_INPUT', path, `Duplicate reference '${id}'`);
    seen.add(id);
  }
  return Object.freeze([...seen].sort());
}

function vector(value: unknown, max: number, integer: boolean, path: string): Vec3 {
  if (!Array.isArray(value) || value.length !== 3) reject('INVALID_INPUT', path, 'Expected an XYZ triple');
  const [x, y, z] = value;
  for (const component of [x, y, z]) {
    if (typeof component !== 'number' || !Number.isFinite(component) || Math.abs(component) > max ||
        (integer && !Number.isInteger(component))) {
      reject('INVALID_INPUT', path, 'Coordinate outside supported bounds');
    }
  }
  return Object.freeze([x || 0, y || 0, z || 0]);
}

function readSpawn(value: unknown): Pose {
  const { origin, yawQuarter } = fields(value, ['origin', 'yawQuarter'], 'spawn');
  if (yawQuarter !== 0 && yawQuarter !== 1 && yawQuarter !== 2 && yawQuarter !== 3) {
    reject('INVALID_INPUT', 'spawn.yawQuarter', 'Expected a quarter turn from 0 to 3');
  }
  return Object.freeze({
    origin: vector(origin, limits.cellCoordinate * cellSizeMeters, false, 'spawn.origin'),
    yawQuarter: yawQuarter || 0,
  });
}

function chunkKey(packed: number): ChunkKey {
  const z = packed % chunkRange - chunkRadius;
  const xy = Math.floor(packed / chunkRange);
  const y = xy % chunkRange - chunkRadius;
  const x = Math.floor(xy / chunkRange) - chunkRadius;
  return `${x},${y},${z}`;
}

function readSetup(value: unknown) {
  if (!Array.isArray(value)) reject('INVALID_INPUT', 'setup', 'Expected a fillBox list');
  if (value.length > limits.boxes) reject('RESOURCE_LIMIT', 'setup', 'Too many fill boxes');
  const ops: BoxFill[] = [];
  const chunks = new Set<number>();
  const materials = new Set<MaterialId>();
  let cellWrites = 0;
  for (const entry of value) {
    const path = `setup[${ops.length}]`;
    const { type, aabb, materialId } = fields(entry, ['type', 'aabb', 'materialId'], path);
    if (type !== 'fillBox') reject('INVALID_INPUT', `${path}.type`, 'Only compressed fillBox operations are supported');
    if (materialId !== null && (typeof materialId !== 'string' || !materialId.length || materialId.length > 128)) {
      reject('INVALID_INPUT', `${path}.materialId`, 'Invalid material ID');
    }
    if (materialId !== null) materials.add(materialId);
    const { min: lower, max: upper } = fields(aabb, ['min', 'max'], `${path}.aabb`);
    const min = vector(lower, limits.cellCoordinate, true, `${path}.aabb.min`);
    const max = vector(upper, limits.cellCoordinate, true, `${path}.aabb.max`);
    const width = max[0] - min[0];
    const height = max[1] - min[1];
    const depth = max[2] - min[2];
    if (width <= 0 || height <= 0 || depth <= 0) reject('INVALID_INPUT', path, 'Box must have positive half-open bounds');
    cellWrites += width * height * depth;
    if (cellWrites > limits.cellWrites) reject('RESOURCE_LIMIT', path, 'Too many cell writes');

    const x0 = Math.floor(min[0] / chunkEdge);
    const y0 = Math.floor(min[1] / chunkEdge);
    const z0 = Math.floor(min[2] / chunkEdge);
    const x1 = Math.floor((max[0] - 1) / chunkEdge);
    const y1 = Math.floor((max[1] - 1) / chunkEdge);
    const z1 = Math.floor((max[2] - 1) / chunkEdge);
    if ((x1 - x0 + 1) * (y1 - y0 + 1) * (z1 - z0 + 1) > limits.chunks) {
      reject('RESOURCE_LIMIT', path, 'One box spans too many chunks');
    }
    for (let x = x0; x <= x1; x++) {
      for (let y = y0; y <= y1; y++) {
        const row = ((x + chunkRadius) * chunkRange + y + chunkRadius) * chunkRange + chunkRadius;
        for (let z = z0; z <= z1; z++) {
          chunks.add(row + z);
          if (chunks.size > limits.chunks) reject('RESOURCE_LIMIT', path, 'Scene spans too many chunks');
        }
      }
    }
    ops.push(Object.freeze({ type, aabb: Object.freeze({ min, max }), materialId }));
  }
  return {
    ops: Object.freeze(ops),
    chunks: Object.freeze([...chunks].map(chunkKey).sort()),
    materials: Object.freeze([...materials].sort()),
    cellWrites,
  };
}

function decode(source: string): unknown {
  if (source.length > limits.manifestBytes || new TextEncoder().encode(source).length > limits.manifestBytes) {
    reject('RESOURCE_LIMIT', 'manifest', 'Scene JSON exceeds the byte limit');
  }
  try {
    return JSON.parse(source) as unknown;
  } catch {
    reject('INVALID_INPUT', 'manifest', 'Invalid scene JSON');
  }
}

function readManifest(source: unknown) {
  const data = typeof source === 'string' ? decode(source) : source;
  const { schemaVersion, id: rawId, revision, title, requires, rules, panels, spawn, setup } = fields(data,
    ['schemaVersion', 'id', 'revision', 'title', 'requires', 'rules', 'panels', 'spawn', 'setup'], 'manifest');
  if (schemaVersion !== 1) reject('INVALID_INPUT', 'schemaVersion', 'Unsupported scene schema version');
  const id = identifier(rawId, idPattern, 'id');
  if (typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision <= 0) {
    reject('INVALID_INPUT', 'revision', 'Expected a positive revision');
  }
  if (typeof title !== 'string' || !title.length || title.length > 80 || title !== title.trim() ||
      /[\u0000-\u001f\u007f]/.test(title)) {
    reject('INVALID_INPUT', 'title', 'Expected a nonempty title of at most 80 characters');
  }
  return Object.freeze({
    schemaVersion, id, revision, title,
    requires: references(requires, tokenPattern, 'requires'),
    rules: references(rules, idPattern, 'rules'),
    panels: references(panels, idPattern, 'panels'),
    spawn: readSpawn(spawn),
    ...readSetup(setup),
  });
}

type Scene = ReturnType<typeof readManifest>;

export function sceneMetadata({ schemaVersion, id, revision, title, requires, rules, panels, spawn }: Scene): LevelCatalogEntry {
  return Object.freeze({ schemaVersion, id, revision, title, requires, rules, panels, spawn });
}

export function normalizeLevelDef(source: unknown): LevelDef {
  const scene = readManifest(source);
  return Object.freeze({ ...sceneMetadata(scene), setup: scene.ops });
}

export function loadSceneCatalog(sources: readonly unknown[]) {
  if (sources.length > limits.scenes) reject('RESOURCE_LIMIT', 'catalog', 'Too many scenes');
  const indexed = new Map<string, Scene>();
  for (const source of sources) {
    const scene = readManifest(source);
    const key = `${scene.id}@${scene.revision}`;
    if (indexed.has(key)) reject('INVALID_INPUT', 'catalog', `Duplicate scene '${key}'`);
    indexed.set(key, scene);
  }
  const list = Object.freeze([...indexed.values()].sort((a, b) => a.id === b.id ? a.revision - b.revision : a.id < b.id ? -1 : 1));
  return Object.freeze({
    list,
    get(id: string, revision: number) {
      const scene = indexed.get(`${id}@${revision}`);
      if (!scene) reject('NOT_FOUND', 'catalog', `Scene '${id}@${revision}' is unavailable`);
      return scene;
    },
  });
}

export function prepareScenePatch(scene: Scene, context: LevelPreparationContext): WorldPatch | null {
  if (!Number.isSafeInteger(context.worldRevision) || context.worldRevision < 0) {
    reject('INVALID_INPUT', 'worldRevision', 'Expected an observed world revision');
  }
  function check(required: readonly string[], available: ReadonlySet<string>, path: string) {
    for (const id of required) {
      if (!available.has(id)) reject('MISSING_DEPENDENCY', path, `Scene '${scene.id}' requires '${id}'`);
    }
  }
  check(scene.requires, context.services, 'requires');
  check(scene.materials, context.materials, 'materials');
  check(scene.rules, context.rules, 'rules');
  check(scene.panels, context.panels, 'panels');
  if (scene.ops.length === 0) return null;
  return Object.freeze({
    ops: scene.ops,
    touchedChunks: scene.chunks,
    touchedEntities: Object.freeze([]),
    dependencies: Object.freeze({ worldRevision: context.worldRevision }),
  });
}
