import type {
  BrowserWorldState, StoredCellFill, StoredEditReceipt, StoredLevelBase, StoredStructure, StoredStructureFill,
} from '../contracts/services/world.ts';
import type { ChunkKey, JsonValue, Vec3 } from '../contracts/world.ts';
import { canonicalJson } from './replay.ts';

export const storedStructureLimit = 32;
const boxLimit = 256;
const chunkLimit = 256;
const cellWriteLimit = 1_048_576;
const coordinateLimit = 32_768;
const chunkEdge = 32;
const structureIdPattern = /^structure-([1-9][0-9]*)$/;
const levelIdPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export class StructureDataError extends Error {
  readonly reason: 'INVALID_INPUT' | 'RESOURCE_LIMIT';

  constructor(reason: StructureDataError['reason'], message: string) {
    super(message);
    this.reason = reason;
  }
}

function invalid(): never {
  throw new StructureDataError('INVALID_INPUT', '格点盒或世界持久记录无效。');
}

function overBudget(): never {
  throw new StructureDataError('RESOURCE_LIMIT', '结构层已达到格点、区块或盒数量上限。');
}

function record(value: unknown, keys: readonly string[]): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' ||
      (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)) return false;
  return Reflect.ownKeys(value).length === keys.length && keys.every(key => {
    const field = Object.getOwnPropertyDescriptor(value, key);
    return field?.enumerable === true && 'value' in field;
  });
}

function list(value: unknown): value is readonly unknown[] {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype ||
      Reflect.ownKeys(value).length !== value.length + 1) return false;
  for (let index = 0; index < value.length; index++) {
    const field = Object.getOwnPropertyDescriptor(value, index);
    if (!field?.enumerable || !('value' in field)) return false;
  }
  return true;
}

export function isStructureRevision(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function corner(value: unknown): value is Vec3 {
  return list(value) && value.length === 3 && [0, 1, 2].every(index => {
    const entry = value[index];
    return typeof entry === 'number' && Number.isInteger(entry) && Math.abs(entry) <= coordinateLimit;
  });
}

type Usage = { boxes: number; cellWrites: number; chunks: Set<ChunkKey> };

function measureBoxes(value: unknown, usage: Usage): asserts value is readonly StoredStructureFill[];
function measureBoxes(value: unknown, usage: Usage, terrain: true): asserts value is readonly StoredCellFill[];
function measureBoxes(value: unknown, usage: Usage, terrain = false) {
  if (!Array.isArray(value) || (!terrain && value.length === 0)) invalid();
  usage.boxes += value.length;
  if (usage.boxes > boxLimit) overBudget();
  if (!list(value)) invalid();

  for (const op of value) {
    if (!record(op, ['type', 'aabb', 'materialId']) || op.type !== 'fillBox' ||
        (!(terrain && op.materialId === null) &&
          (typeof op.materialId !== 'string' || op.materialId.length === 0 || op.materialId.length > 128)) ||
        !record(op.aabb, ['min', 'max']) || !corner(op.aabb.min) || !corner(op.aabb.max)) invalid();
    const { min, max } = op.aabb;
    const width = max[0] - min[0];
    const height = max[1] - min[1];
    const depth = max[2] - min[2];
    if (width <= 0 || height <= 0 || depth <= 0) invalid();
    usage.cellWrites += width * height * depth;
    if (usage.cellWrites > cellWriteLimit) overBudget();

    const minX = Math.floor(min[0] / chunkEdge);
    const minY = Math.floor(min[1] / chunkEdge);
    const minZ = Math.floor(min[2] / chunkEdge);
    const maxX = Math.floor((max[0] - 1) / chunkEdge);
    const maxY = Math.floor((max[1] - 1) / chunkEdge);
    const maxZ = Math.floor((max[2] - 1) / chunkEdge);
    if ((maxX - minX + 1) * (maxY - minY + 1) * (maxZ - minZ + 1) > chunkLimit) overBudget();

    for (let x = minX; x <= maxX; x++) {
      for (let y = minY; y <= maxY; y++) {
        for (let z = minZ; z <= maxZ; z++) {
          usage.chunks.add(`${x},${y},${z}`);
          if (usage.chunks.size > chunkLimit) overBudget();
        }
      }
    }
  }
}

export function measureStructureBoxes(value: unknown): {
  readonly ops: readonly StoredStructureFill[];
  readonly touchedChunks: readonly ChunkKey[];
} {
  const usage: Usage = { boxes: 0, cellWrites: 0, chunks: new Set() };
  measureBoxes(value, usage);
  return { ops: value, touchedChunks: [...usage.chunks].sort() };
}

function levelBase(value: unknown, usage: Usage): asserts value is StoredLevelBase {
  if (!record(value, ['schemaVersion', 'id', 'revision', 'spawn', 'ops']) || value.schemaVersion !== 1 ||
      typeof value.id !== 'string' || value.id.length > 64 || !levelIdPattern.test(value.id) ||
      !isStructureRevision(value.revision) || value.revision === 0 ||
      !record(value.spawn, ['origin', 'yawQuarter']) || !list(value.spawn.origin) || value.spawn.origin.length !== 3 ||
      !value.spawn.origin.every(axis => typeof axis === 'number' && Number.isFinite(axis) &&
        Math.abs(axis) <= coordinateLimit * 0.25) ||
      !isStructureRevision(value.spawn.yawQuarter) || value.spawn.yawQuarter > 3) invalid();
  measureBoxes(value.ops, usage, true);
}

export function inspectStoredLevelBase(value: unknown) {
  const usage: Usage = { boxes: 0, cellWrites: 0, chunks: new Set() };
  levelBase(value, usage);
  return { base: value, touchedChunks: [...usage.chunks].sort() };
}

export function inspectStoredStructureLayer(value: unknown): {
  readonly ops: readonly StoredCellFill[];
  readonly touchedChunks: readonly ChunkKey[];
} {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid();
  const usage: Usage = { boxes: 0, cellWrites: 0, chunks: new Set() };
  const ops: StoredCellFill[] = [];
  const storedBase = Object.getOwnPropertyDescriptor(value, 'levelBase');
  if (storedBase) {
    if (storedBase.enumerable !== true || !('value' in storedBase)) invalid();
    const base: unknown = storedBase.value;
    levelBase(base, usage);
    ops.push(...base.ops);
  }
  if (!Object.hasOwn(value, 'structureState')) return { ops, touchedChunks: [...usage.chunks].sort() };
  const { revision, undo, structureState } = value as Record<string, unknown>;
  if (!isStructureRevision(revision) || !Array.isArray(undo) ||
      !record(structureState, ['schemaVersion', 'structures']) || structureState.schemaVersion !== 1 ||
      !Array.isArray(structureState.structures) || structureState.structures.length === 0) invalid();
  if (structureState.structures.length > storedStructureLimit) overBudget();
  if (!list(structureState.structures)) invalid();

  let lastRevision = 0;
  let lastDepth = 0;
  for (const structure of structureState.structures) {
    if (!record(structure, ['id', 'houseUndoDepth', 'ops']) || typeof structure.id !== 'string' ||
        !isStructureRevision(structure.houseUndoDepth) || structure.houseUndoDepth < lastDepth ||
        structure.houseUndoDepth > undo.length) invalid();
    const id = structureIdPattern.exec(structure.id);
    const created = id && Number(id[1]);
    if (!isStructureRevision(created) || created <= lastRevision || created > revision ||
        structure.houseUndoDepth >= created) invalid();
    measureBoxes(structure.ops, usage);
    ops.push(...structure.ops);
    lastRevision = created;
    lastDepth = structure.houseUndoDepth;
  }
  return { ops, touchedChunks: [...usage.chunks].sort() };
}

export function isStoredStructureSnapshot(value: unknown): boolean {
  try {
    inspectStoredStructureLayer(value);
    return true;
  } catch (error) {
    if (!(error instanceof StructureDataError)) throw error;
    return false;
  }
}

function same(value: unknown, other: unknown): boolean {
  return JSON.stringify(value) === JSON.stringify(other);
}

function sameLegacy(before: BrowserWorldState, after: BrowserWorldState): boolean {
  return before.lastHouseId === after.lastHouseId && same(before.houses, after.houses) && same(before.undo, after.undo);
}

/** Both states are validated first. Independent serializations may have different field insertion order. */
export function sameStoredLevelBase(before: BrowserWorldState, after: BrowserWorldState): boolean {
  const left = before.levelBase;
  const right = after.levelBase;
  if (left === right) return true;
  return left !== undefined && right !== undefined &&
    canonicalJson(left as unknown as JsonValue) === canonicalJson(right as unknown as JsonValue);
}

/** Called inside the store's existing revision-checked transaction. Checkpoint restores compare full snapshots. */
export function validStoredStructureTransition(before: BrowserWorldState, after: BrowserWorldState,
  receipt: StoredEditReceipt): boolean {
  if (!sameStoredLevelBase(before, after)) return false;
  const earlier: readonly StoredStructure[] = before.structureState?.structures ?? [];
  const later: readonly StoredStructure[] = after.structureState?.structures ?? [];
  const previous = earlier.at(-1);
  if ((receipt.type === 'build-structure' || receipt.type === 'undo-structure') &&
      !record(receipt, ['type', 'revision', 'structureId'])) return false;
  if (receipt.type === 'build-structure') {
    const added = later.at(-1);
    return !!added && receipt.structureId === added.id && added.id === `structure-${after.revision}` &&
      added.houseUndoDepth === before.undo.length && later.length === earlier.length + 1 &&
      same(earlier, later.slice(0, -1)) && sameLegacy(before, after);
  }
  if (receipt.type === 'undo-structure') {
    return !!previous && receipt.structureId === previous.id && previous.houseUndoDepth === before.undo.length &&
      same(earlier.slice(0, -1), later) && sameLegacy(before, after);
  }
  if (receipt.structureId !== undefined) return false;
  if (earlier.length === 0 && later.length === 0) return true;
  if (!previous || !same(earlier, later)) return false;

  const depthBefore = before.undo.length;
  const depthAfter = after.undo.length;
  if (receipt.type === 'undo') {
    return previous.houseUndoDepth < depthBefore && depthAfter === depthBefore - 1 &&
      same(before.undo.slice(0, -1), after.undo);
  }
  if (depthAfter === depthBefore) return same(before.undo, after.undo);
  return depthAfter === depthBefore + 1 && same(before.undo, after.undo.slice(0, -1));
}
