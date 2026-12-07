// @deterministic
import {
  defaultBirdFlightIntent, defaultPonyTrotIntent, defaultPonyWalkIntent, type AutonomousMotionIntent,
} from '../../../contracts/autonomous-motion.ts';
import type {
  StoredStructureEditCandidate, StructureEditDestination, StructureEditRequest,
} from '../../../contracts/services/stored-structures.ts';
import type {
  BrowserWorldState, StoredStructure, StoredStructureFill, StoredStructurePose, WorldStoreFailure,
} from '../../../contracts/services/world.ts';
import type { Aabb, Vec3 } from '../../../contracts/world.ts';
import { inspectStoredStructureLayer, isStructureRevision, StructureDataError } from '../../../kernel/index.ts';

const axes = [0, 1, 2] as const;
const cellMeters = 0.25;
const cellLimit = 32_768;
const selectionLimit = 32;

type StructureEditResult = StoredStructureEditCandidate |
  (WorldStoreFailure & { readonly candidates?: readonly StoredStructure['id'][] });

function failure(reason: string, message: string): WorldStoreFailure {
  return { ok: false, reason, message };
}

function finiteVector(value: unknown): value is Vec3 {
  return Array.isArray(value) && value.length === 3 && axes.every(axis => Number.isFinite(value[axis]));
}

function immutableVector(x: number, y: number, z: number): Vec3 {
  return Object.freeze([x || 0, y || 0, z || 0] as const);
}

function immutableBox(min: Vec3, max: Vec3): Aabb {
  return Object.freeze({ min: immutableVector(...min), max: immutableVector(...max) });
}

function immutableStructure(
  source: StoredStructure,
  ops: StoredStructureFill[],
  pose?: StoredStructurePose,
  motionOverride?: AutonomousMotionIntent | null,
): StoredStructure {
  const nextMotion = motionOverride === undefined ? source.motionIntent : (motionOverride ?? undefined);
  return Object.freeze({
    id: source.id,
    houseUndoDepth: source.houseUndoDepth,
    ops: Object.freeze(ops),
    ...(source.name !== undefined ? { name: source.name } : {}),
    ...(source.mobility !== undefined ? { mobility: source.mobility } : {}),
    ...(source.massKg !== undefined ? { massKg: source.massKg } : {}),
    ...(nextMotion !== undefined ? { motionIntent: Object.freeze({ ...nextMotion }) } : {}),
    ...(pose ? {
      pose: Object.freeze({ pivotCells: immutableVector(...pose.pivotCells), yawQuarter: pose.yawQuarter }),
    } : {}),
  });
}

function copyStructure(source: StoredStructure): StoredStructure {
  return immutableStructure(source,
    source.ops.map(op => Object.freeze({ ...op, aabb: immutableBox(op.aabb.min, op.aabb.max) })), source.pose);
}

function resolveMotionIntent(motion: Extract<StructureEditRequest, { kind: 'motion' }>['motion']): AutonomousMotionIntent | null | undefined {
  switch (motion) {
    case 'static': return null;
    case 'walk': return defaultPonyWalkIntent;
    case 'trot': return defaultPonyTrotIntent;
    case 'orbit': return defaultBirdFlightIntent;
    case 'figure8': return { ...defaultBirdFlightIntent, pattern: 'figure8' };
    default: return undefined;
  }
}

function prepareMotion(
  request: Extract<StructureEditRequest, { kind: 'motion' }>,
  before: StoredStructure,
): StructureEditResult {
  if (before.mobility === 'flying') {
    return failure('INVALID_INPUT', '飞行中的飞机暂不支持切换自主运动模式。');
  }
  const nextIntent = resolveMotionIntent(request.motion);
  if (nextIntent === undefined) {
    return failure('INVALID_INPUT', '不支持这个运动模式。');
  }
  const currentKey = JSON.stringify(before.motionIntent ?? null);
  const nextKey = JSON.stringify(nextIntent ?? null);
  if (currentKey === nextKey) {
    return failure('NO_CHANGE', nextIntent ? '这个对象已经在按这种模式运动了。' : '这个对象目前本来就是静止的。');
  }
  const after = immutableStructure(before, [...before.ops], before.pose, nextIntent);
  return Object.freeze({ ok: true, kind: 'motion', expectedRevision: request.expectedRevision, before, after });
}

function resolveDestination(destination: StructureEditDestination): Vec3 | WorldStoreFailure {
  let metres: Vec3;
  if (destination.kind === 'view-side') {
    const { side, anchorMeters, distanceMeters, viewRightXZ } = destination;
    if ((side !== 'left' && side !== 'right') || !finiteVector(anchorMeters) ||
        !Number.isFinite(distanceMeters) || distanceMeters <= 0 || !Array.isArray(viewRightXZ) ||
        viewRightXZ.length !== 2 || !viewRightXZ.every(Number.isFinite)) {
      return failure('INVALID_INPUT', '无法确认这个相对落点。');
    }
    const magnitude = Math.hypot(...viewRightXZ);
    if (!Number.isFinite(magnitude) || magnitude < 1e-6) return failure('INVALID_INPUT', '无法确认当时的视角方向。');
    const direction = side === 'left' ? -1 : 1;
    metres = [anchorMeters[0] + direction * (viewRightXZ[0] / magnitude) * distanceMeters,
      anchorMeters[1], anchorMeters[2] + direction * (viewRightXZ[1] / magnitude) * distanceMeters];
  } else if (destination.kind === 'absolute') {
    metres = destination.positionMeters;
  } else {
    return failure('INVALID_INPUT', '无法确认这个落点。');
  }
  if (!finiteVector(metres)) return failure('INVALID_INPUT', '无法确认这个落点。');
  const cells = immutableVector(Math.round(metres[0] / cellMeters), Math.round(metres[1] / cellMeters),
    Math.round(metres[2] / cellMeters));
  return cells.every(cell => Math.abs(cell) <= cellLimit) ? cells : failure('RESOURCE_LIMIT', '落点超出世界格范围。');
}

function transformedCorner(corner: Vec3, source: Vec3, dest: Vec3, turns: -1 | 0 | 1): Vec3 {
  const x = corner[0] - source[0];
  const z = corner[2] - source[2];
  const rotatedX = turns === 0 ? x : turns * z;
  const rotatedZ = turns === 0 ? z : -turns * x;
  return [dest[0] + rotatedX, dest[1] + (corner[1] - source[1]), dest[2] + rotatedZ];
}

function transformedBox(box: Aabb, source: Vec3, dest: Vec3, turns: -1 | 0 | 1): Aabb {
  const a = transformedCorner(box.min, source, dest, turns);
  const b = transformedCorner(box.max, source, dest, turns);
  // A quarter turn permutes axes. Opposite boundary corners still enclose the exact half-open box.
  return immutableBox([Math.min(a[0], b[0]), a[1], Math.min(a[2], b[2])],
    [Math.max(a[0], b[0]), b[1], Math.max(a[2], b[2])]);
}

function overlapsPlayer(box: Aabb, player: Aabb): boolean {
  return axes.every(axis => box.min[axis] * cellMeters < player.max[axis] && box.max[axis] * cellMeters > player.min[axis]);
}

function preparePose(request: Extract<StructureEditRequest, { kind: 'pose' }>, before: StoredStructure,
  pivotCells: Vec3 | undefined): StructureEditResult {
  const { quarterTurns, destination, playerBoundsMeters, expectedRevision } = request;
  if (!finiteVector(pivotCells) || !pivotCells.every(cell => Number.isInteger(cell) && Math.abs(cell) <= cellLimit) ||
      (quarterTurns !== -1 && quarterTurns !== 0 && quarterTurns !== 1)) {
    return failure('INVALID_INPUT', '结构需要有效的格点锚点和九十度旋转。');
  }
  if (!playerBoundsMeters || !finiteVector(playerBoundsMeters.min) || !finiteVector(playerBoundsMeters.max) ||
      !axes.every(axis => playerBoundsMeters.min[axis] < playerBoundsMeters.max[axis])) {
    return failure('INVALID_INPUT', '无法确认玩家的安全空间。');
  }
  const pivotBeforeCells = immutableVector(...pivotCells);
  const target = destination ? resolveDestination(destination) : pivotBeforeCells;
  if ('ok' in target) return target;
  if (quarterTurns === 0 && axes.every(axis => target[axis] === pivotBeforeCells[axis])) {
    return failure('INVALID_INPUT', '位置和朝向没有变化。');
  }
  const ops: StoredStructureFill[] = [];
  for (const op of before.ops) {
    const aabb = transformedBox(op.aabb, pivotBeforeCells, target, quarterTurns);
    if (!axes.every(axis => Math.abs(aabb.min[axis]) <= cellLimit && Math.abs(aabb.max[axis]) <= cellLimit)) {
      return failure('RESOURCE_LIMIT', '结构超出可编辑的世界格范围。');
    }
    if (overlapsPlayer(aabb, playerBoundsMeters)) {
      return failure('UNSAFE_PLAYER_POSITION', '请先离开结构将占用的空间。');
    }
    ops.push(Object.freeze({ ...op, aabb }));
  }
  return Object.freeze({ ok: true, kind: 'pose', expectedRevision, before, after: immutableStructure(before, ops),
    quarterTurns, pivotBeforeCells, pivotAfterCells: target });
}

/** Computes a version-locked, detached candidate. The host owns clearance rechecks, custody and commit. */
export function prepareStructureEdit(state: BrowserWorldState, request: StructureEditRequest,
  readPivot: (id: StoredStructure['id']) => Vec3 | undefined): StructureEditResult {
  const { expectedRevision, selection } = request;
  if ((request.kind !== 'delete' && request.kind !== 'pose' && request.kind !== 'motion') || state?.schemaVersion !== 1 ||
      !isStructureRevision(state.revision) || !isStructureRevision(expectedRevision) ||
      !Array.isArray(state.undo) || state.undo.length > state.revision || !Array.isArray(state.houses)) {
    return failure('INVALID_INPUT', '缺少有效的世界快照或编辑版本。');
  }
  if (expectedRevision !== state.revision) return failure('CONFLICT', '世界已有新修改，请重新选择。');
  if (state.revision === Number.MAX_SAFE_INTEGER) return failure('REVISION_EXHAUSTED', '该世界无法再生成新的编辑版本。');
  const candidateIds = selection?.kind === 'exact' ? [selection.id] : selection?.kind === 'matches' ? selection.ids : undefined;
  if (!Array.isArray(candidateIds)) return failure('INVALID_INPUT', '需要有效的结构选择。');
  if (candidateIds.length > selectionLimit) return failure('RESOURCE_LIMIT', '结构选择超出数量上限。');
  if (candidateIds.some(id => typeof id !== 'string' || id.length === 0 || id.length > 32)) {
    return failure('INVALID_INPUT', '需要有效的结构选择。');
  }
  try {
    inspectStoredStructureLayer(state);
    const structures = state.structureState?.structures ?? [];
    const ids = new Set(candidateIds);
    const matches = structures.filter(structure => ids.has(structure.id));
    if (matches.length !== ids.size) return failure('TARGET_GONE', '该结构已经不存在，请重新选择。');
    if (matches.length !== 1) return { ok: false, reason: 'AMBIGUOUS_TARGET', message: '你想编辑哪一个结构？',
      candidates: Object.freeze(matches.map(match => match.id)) };

    const before = copyStructure(matches[0]!);
    const result = request.kind === 'delete'
      ? Object.freeze({ ok: true, kind: 'delete', expectedRevision, before, after: null } as const)
      : request.kind === 'motion'
        ? prepareMotion(request, before)
        : preparePose(request, before, readPivot(before.id));
    if (!result.ok) return result;
    const { after } = result;
    const updated = after ? structures.map(structure => structure.id === before.id ? after : structure) :
      structures.filter(structure => structure.id !== before.id);
    if (updated.length) {
      inspectStoredStructureLayer({ ...state, structureState: { schemaVersion: 1, structures: updated } });
    }
    return result;
  } catch (error) {
    if (!(error instanceof StructureDataError)) throw error;
    return failure(error.reason, error.message);
  }
}
