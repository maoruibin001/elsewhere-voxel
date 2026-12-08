import { validateAutonomousMotionIntent } from '../contracts/autonomous-motion.ts';
import type {
  BrowserWorldState, StoredCellFill, StoredEditReceipt, StoredLevelBase, StoredStructure, StoredStructureEditUndo,
  StoredStructureFill, StoredStructureMutation, StoredStructureScaleFactor, StoredStructureState,
} from '../contracts/services/world.ts';
import type { ChunkKey, JsonValue, Vec3 } from '../contracts/world.ts';
import { canonicalJson } from './replay.ts';
import { matchesStoredStructureTransform, sameStructureGeometry, sameStructurePose, structureCellLimit as coordinateLimit } from './structure-pose.ts';
import { matchesStoredStructureScale, normalizeStructureScale } from './structure-scale.ts';

export const storedStructureLimit = 32;
const editLimit = 64;
const historyBoxLimit = 4096;
const boxLimit = 256;
const chunkLimit = 256;
const cellWriteLimit = 1_048_576;
const chunkEdge = 32;
const structureIdPattern = /^structure-([1-9][0-9]*)(?:-([2-9]|[1-9][0-9]+))?$/;
const levelIdPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export const structureMutationReceipts = Object.freeze({
  pose: 'edit-structure-pose', delete: 'delete-structure', rename: 'rename-structure', scale: 'scale-structure',
  motion: 'edit-structure-motion', patch: 'patch-structure',
} as const);
const mutationReceiptTypes = new Set<string>(Object.values(structureMutationReceipts));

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

export function isStructurePivot(value: unknown): value is Vec3 {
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
        !record(op.aabb, ['min', 'max']) || !isStructurePivot(op.aabb.min) || !isStructurePivot(op.aabb.max)) invalid();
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

export function structureCreationRevision(id: StoredStructure['id']): number {
  const match = structureIdPattern.exec(id);
  return match ? Number(match[1]) : Number.NaN;
}

function structureCreationSubIndex(id: StoredStructure['id']): number {
  const match = structureIdPattern.exec(id);
  return match?.[2] ? Number(match[2]) : 1;
}

function compareStructureIds(left: StoredStructure['id'], right: StoredStructure['id']): number {
  const revDiff = structureCreationRevision(left) - structureCreationRevision(right);
  return revDiff !== 0 ? revDiff : structureCreationSubIndex(left) - structureCreationSubIndex(right);
}

export function isStoredStructureName(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 160 && value.trim() === value &&
    !/[\u0000-\u001f\u007f\u2028\u2029]/u.test(value) && Array.from(value).length <= 80;
}

export function defaultStoredStructureName(id: StoredStructure['id']): string {
  return `结构 ${structureCreationRevision(id)}`;
}

function matchesStoredStructureRename(before: StoredStructure, after: StoredStructure): boolean {
  const fallback = defaultStoredStructureName(before.id);
  return (before.name ?? fallback) !== (after.name ?? fallback) && sameStructureGeometry(before, after) &&
    sameStructurePose(before, after);
}

function inspectStoredFactor(value: unknown): StoredStructureScaleFactor {
  if (!record(value, ['numerator', 'denominator'])) invalid();
  const factor = normalizeStructureScale(value);
  if (!factor || factor.numerator === factor.denominator || factor.numerator !== value.numerator ||
      factor.denominator !== value.denominator) invalid();
  return factor;
}

function matchesStoredStructureMotion(before: StoredStructure, after: StoredStructure): boolean {
  if (before.name !== after.name || !sameStructurePose(before, after)) return false;
  if (JSON.stringify(before.motionIntent ?? null) === JSON.stringify(after.motionIntent ?? null)) return false;
  const { motionIntent: _b, ...beforeRest } = before;
  const { motionIntent: _a, ...afterRest } = after;
  return sameStructureGeometry(beforeRest, afterRest);
}

function matchesStoredStructurePatch(before: StoredStructure, after: StoredStructure): boolean {
  return before.id === after.id && before.houseUndoDepth === after.houseUndoDepth && !sameStoredStructure(before, after);
}

function matchesMutation(mutation: StoredStructureMutation, before: StoredStructure, after: StoredStructure | undefined): boolean {
  if (mutation.kind === 'delete') return after === undefined;
  if (!after) return false;
  switch (mutation.kind) {
    case 'rename': return matchesStoredStructureRename(before, after);
    case 'pose': return matchesStoredStructureTransform(before, after);
    case 'scale': return matchesStoredStructureScale(before, after, mutation.factor);
    case 'motion': return matchesStoredStructureMotion(before, after);
    case 'patch': return matchesStoredStructurePatch(before, after);
  }
}

function inspectStructure(value: unknown, revision: number, undoDepth: number, usage: Usage): StoredStructure {
  const keys = ['id', 'houseUndoDepth', 'ops'];
  const withPose = !!value && typeof value === 'object' && Object.hasOwn(value, 'pose');
  const withName = !!value && typeof value === 'object' && Object.hasOwn(value, 'name');
  const withMobility = !!value && typeof value === 'object' && Object.hasOwn(value, 'mobility');
  const withMassKg = !!value && typeof value === 'object' && Object.hasOwn(value, 'massKg');
  const withMotionIntent = !!value && typeof value === 'object' && Object.hasOwn(value, 'motionIntent');
  if (withPose) keys.push('pose');
  if (withName) keys.push('name');
  if (withMobility) keys.push('mobility');
  if (withMassKg) keys.push('massKg');
  if (withMotionIntent) keys.push('motionIntent');
  if (!record(value, keys) || typeof value.id !== 'string' || !isStructureRevision(value.houseUndoDepth) ||
      value.houseUndoDepth > undoDepth) invalid();
  const id = structureIdPattern.exec(value.id);
  const created = id && Number(id[1]);
  if (!isStructureRevision(created) || created > revision || value.houseUndoDepth >= created) invalid();
  if (withName && !isStoredStructureName(value.name)) invalid();
  if (withPose && (!record(value.pose, ['pivotCells', 'yawQuarter']) || !isStructurePivot(value.pose.pivotCells) ||
      !isStructureRevision(value.pose.yawQuarter) || value.pose.yawQuarter > 3)) invalid();
  if (withMobility && value.mobility !== 'static' && value.mobility !== 'pushable' && value.mobility !== 'flying') invalid();
  if (withMassKg && (typeof value.massKg !== 'number' || !Number.isFinite(value.massKg) || value.massKg <= 0 || value.massKg > 500)) invalid();
  if (withMotionIntent && !validateAutonomousMotionIntent(value.motionIntent).ok) invalid();
  measureBoxes(value.ops, usage);
  return value as unknown as StoredStructure;
}

export function inspectStoredStructure(value: unknown, revision: number, undoDepth: number): StoredStructure {
  return inspectStructure(value, revision, undoDepth, { boxes: 0, cellWrites: 0, chunks: new Set() });
}

function inspectEdits(edits: unknown, structures: readonly StoredStructure[], revision: number, undoDepth: number) {
  if (!Array.isArray(edits) || edits.length === 0) invalid();
  if (edits.length > editLimit) overBudget();
  if (!list(edits)) invalid();
  const roster = new Map(structures.map(entry => [entry.id, entry]));
  const creationRevisions = new Set(structures.map(entry => structureCreationRevision(entry.id)));
  let newerRevision = revision + 1;
  let newerDepth = undoDepth;
  let boxes = 0;
  for (let index = edits.length - 1; index >= 0; index--) {
    const edit = edits[index];
    const keys = ['kind', 'revision', 'houseUndoDepth', 'before'];
    const withFactor = !!edit && typeof edit === 'object' && Object.hasOwn(edit, 'factor');
    if (withFactor) keys.push('factor');
    if (!record(edit, keys) || !isStructureRevision(edit.revision) ||
        edit.revision <= 1 || edit.revision >= newerRevision || creationRevisions.has(edit.revision) ||
        !isStructureRevision(edit.houseUndoDepth) || edit.houseUndoDepth > newerDepth || edit.houseUndoDepth >= edit.revision) invalid();
    const kind = edit.kind;
    if ((kind === 'scale') !== withFactor ||
        (kind !== 'scale' && kind !== 'pose' && kind !== 'delete' && kind !== 'rename' && kind !== 'motion' && kind !== 'patch')) invalid();
    const mutation: StoredStructureMutation = kind === 'scale' ? { kind, factor: inspectStoredFactor(edit.factor) } : { kind };
    const previous = inspectStoredStructure(edit.before, edit.revision - 1, edit.houseUndoDepth);
    boxes += previous.ops.length;
    if (boxes > historyBoxLimit) overBudget();
    if (!matchesMutation(mutation, previous, roster.get(previous.id))) invalid();
    roster.set(previous.id, previous);
    creationRevisions.add(structureCreationRevision(previous.id));
    newerRevision = edit.revision;
    newerDepth = edit.houseUndoDepth;
  }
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
  const keys = ['schemaVersion', 'structures'];
  if (structureState && typeof structureState === 'object' && Object.hasOwn(structureState, 'edits')) keys.push('edits');
  if (!isStructureRevision(revision) || !Array.isArray(undo) ||
      !record(structureState, keys) || structureState.schemaVersion !== 1 ||
      !Array.isArray(structureState.structures) || (keys.length === 2 && structureState.structures.length === 0)) invalid();
  if (structureState.structures.length > storedStructureLimit) overBudget();
  if (!list(structureState.structures)) invalid();

  let lastRevision = 0;
  let lastSubIndex = 0;
  let lastDepth = 0;
  const structures: StoredStructure[] = [];
  for (const entry of structureState.structures) {
    const structure = inspectStructure(entry, revision, undo.length, usage);
    const created = structureCreationRevision(structure.id);
    const subIndex = structureCreationSubIndex(structure.id);
    if (created < lastRevision || (created === lastRevision && subIndex <= lastSubIndex) || structure.houseUndoDepth < lastDepth) invalid();
    structures.push(structure);
    ops.push(...structure.ops);
    lastRevision = created;
    lastSubIndex = subIndex;
    lastDepth = structure.houseUndoDepth;
  }
  if (keys.length === 3) inspectEdits(structureState.edits, structures, revision, undo.length);
  return { ops, touchedChunks: [...usage.chunks].sort() };
}

export function inspectStaticStructureLayer(value: unknown): {
  readonly ops: readonly StoredCellFill[];
  readonly touchedChunks: readonly ChunkKey[];
} {
  inspectStoredStructureLayer(value);
  const state = value as BrowserWorldState;
  const usage: Usage = { boxes: 0, cellWrites: 0, chunks: new Set() };
  const ops: StoredCellFill[] = [];
  if (state.levelBase) {
    measureBoxes(state.levelBase.ops, usage, true);
    ops.push(...state.levelBase.ops);
  }
  for (const entry of state.structureState?.structures ?? []) {
    if (entry.mobility === 'pushable' || entry.mobility === 'flying' || (entry.motionIntent && entry.motionIntent.kind !== 'static')) continue;
    const solidOps = entry.ops.filter(op => op.materialId !== 'water');
    if (solidOps.length === 0) continue;
    measureBoxes(solidOps, usage);
    ops.push(...solidOps);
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

export function sameStoredStructure(left: StoredStructure, right: StoredStructure): boolean {
  return left === right || canonicalJson(left as unknown as JsonValue) === canonicalJson(right as unknown as JsonValue);
}

function sameLegacy(before: BrowserWorldState, after: BrowserWorldState): boolean {
  return before.lastHouseId === after.lastHouseId && same(before.houses, after.houses) && same(before.undo, after.undo);
}

function latestStructureAction(state: BrowserWorldState) {
  const creation = state.structureState?.structures.at(-1);
  const edit = state.structureState?.edits?.at(-1);
  if (edit && (!creation || edit.revision > structureCreationRevision(creation.id))) {
    return { source: 'edit', entry: edit } as const;
  }
  return creation && { source: 'create', entry: creation } as const;
}

export function latestStoredStructureRevision(state: BrowserWorldState): number {
  const latest = latestStructureAction(state);
  if (!latest) return 0;
  return latest.source === 'edit' ? latest.entry.revision : structureCreationRevision(latest.entry.id);
}

export function withStoredStructureLayer(state: BrowserWorldState, revision: number, structures: readonly StoredStructure[],
  edits: readonly StoredStructureEditUndo[]): BrowserWorldState {
  const { structureState: _removed, ...world } = state;
  if (structures.length === 0 && edits.length === 0) return { ...world, revision };
  const layer: StoredStructureState = edits.length
    ? { schemaVersion: 1, structures, edits }
    : { schemaVersion: 1, structures };
  return { ...state, revision, structureState: layer };
}

export function undoStoredStructure(state: BrowserWorldState) {
  const latest = latestStructureAction(state);
  if (!latest || latest.entry.houseUndoDepth !== state.undo.length) return null;
  if (Math.max(state.environmentState?.edits.at(-1)?.revision ?? 0, state.waterState?.edits.at(-1)?.revision ?? 0,
    state.surfaceState?.edits.at(-1)?.revision ?? 0, state.fireWeatherState?.edits.at(-1)?.revision ?? 0) >
      latestStoredStructureRevision(state)) return null;
  const revision = state.revision + 1;
  const structures = state.structureState!.structures;
  const edits = state.structureState!.edits ?? [];
  if (latest.source === 'create') {
    return {
      nextState: withStoredStructureLayer(state, revision, structures.slice(0, -1), edits),
      receipt: { type: 'undo-structure', revision, structureId: latest.entry.id },
    };
  }
  const { kind, before } = latest.entry;
  const restored = kind === 'delete'
    ? [...structures, before].sort((left, right) => compareStructureIds(left.id, right.id))
    : structures.map(structure => structure.id === before.id ? before : structure);
  return {
    nextState: withStoredStructureLayer(state, revision, restored, edits.slice(0, -1)),
    receipt: { type: 'undo-structure-edit', revision, structureId: before.id },
  };
}

function validStructureEdit(before: BrowserWorldState, after: BrowserWorldState, receipt: StoredEditReceipt): boolean {
  const earlier = before.structureState?.structures ?? [];
  const later = after.structureState?.structures ?? [];
  const history = before.structureState?.edits ?? [];
  const nextHistory = after.structureState?.edits ?? [];
  const inverse = nextHistory.at(-1);
  const index = earlier.findIndex(structure => structure.id === receipt.structureId);
  const current = earlier[index];
  const edited = later[index];
  if (!current || !inverse || inverse.revision !== after.revision || inverse.houseUndoDepth !== before.undo.length ||
      !sameStoredStructure(current, inverse.before) || !same(history, nextHistory.slice(0, -1)) || !sameLegacy(before, after)) return false;
  if (receipt.type !== structureMutationReceipts[inverse.kind] ||
      !matchesMutation(inverse, current, inverse.kind === 'delete' ? undefined : edited)) return false;
  const afterWithoutTarget = inverse.kind === 'delete' ? later : [...later.slice(0, index), ...later.slice(index + 1)];
  return same([...earlier.slice(0, index), ...earlier.slice(index + 1)], afterWithoutTarget);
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
  const previous = latestStructureAction(before);
  const sameEdits = same(before.structureState?.edits, after.structureState?.edits);
  const mutation = receipt.type !== undefined && mutationReceiptTypes.has(receipt.type);
  if ((mutation || receipt.type === 'build-structure' || receipt.type === 'undo-structure' || receipt.type === 'undo-structure-edit') &&
      !record(receipt, ['type', 'revision', 'structureId'])) return false;
  if (mutation) {
    return validStructureEdit(before, after, receipt);
  }
  if (receipt.type === 'build-structure') {
    const added = later.at(-1);
    return !!added && receipt.structureId === added.id && added.id === `structure-${after.revision}` &&
      added.houseUndoDepth === before.undo.length && later.length === earlier.length + 1 &&
      (!added.pose || (isStructureRevision(added.pose.yawQuarter) && added.pose.yawQuarter <= 3)) &&
      sameEdits && same(earlier, later.slice(0, -1)) && sameLegacy(before, after);
  }
  if (receipt.type === 'undo-structure' || receipt.type === 'undo-structure-edit') {
    const expected = undoStoredStructure(before);
    return !!expected && receipt.type === expected.receipt.type && receipt.structureId === expected.receipt.structureId &&
      same(expected.nextState.structureState, after.structureState) && sameLegacy(before, after);
  }
  if (receipt.structureId !== undefined || !sameEdits || !same(earlier, later)) return false;
  if (receipt.type === 'undo' && before.environmentState?.edits.at(-1)?.houseUndoDepth === before.undo.length) return false;
  if (!previous) return true;

  const depthBefore = before.undo.length;
  const depthAfter = after.undo.length;
  if (receipt.type === 'undo') {
    return previous.entry.houseUndoDepth < depthBefore && depthAfter === depthBefore - 1 &&
      same(before.undo.slice(0, -1), after.undo);
  }
  if (depthAfter === depthBefore) return same(before.undo, after.undo);
  return depthAfter === depthBefore + 1 && same(before.undo, after.undo.slice(0, -1));
}
