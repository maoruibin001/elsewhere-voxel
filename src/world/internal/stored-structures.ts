import type { WorldPatch } from '../../contracts/command.ts';
import type { StoredStructureService } from '../../contracts/services/stored-structures.ts';
import type {
  BrowserWorldState, CheckpointPlan, StoredStructure, StoredStructureEditUndo, StoredStructureMutation, WorldStoreFailure,
} from '../../contracts/services/world.ts';
import type { ChunkKey } from '../../contracts/world.ts';
import {
  defaultStoredStructureName, inspectStaticStructureLayer, inspectStoredLevelBase, inspectStoredStructure,
  inspectStoredStructureLayer, isStoredStructureName,
  isStructurePivot, isStructureRevision,
  measureStructureBoxes, normalizeStructureScale, resolveStoredStructurePose, samePivot, sameStoredStructure, sameStructureGeometry,
  scaleStoredStructure, StructureDataError, structureMutationReceipts, transformStoredStructure, undoStoredStructure, withStoredStructureLayer,
} from '../../kernel/index.ts';
import { compileModelStructure } from './model-structure-placement.ts';
import { prepareStructureLayer } from './prepare-structure-layer.ts';
import { intersectsPlayer, validPlayerBounds } from './structure-clearance.ts';
import { applyUnifiedStructurePatch } from './structure-patch.ts';

function failure(reason: string, message: string): WorldStoreFailure {
  return { ok: false, reason, message };
}

function failed(error: unknown): WorldStoreFailure {
  if (!(error instanceof StructureDataError)) throw error;
  return failure(error.reason, error.message);
}

function exhausted() {
  return failure('REVISION_EXHAUSTED', '该世界无法再生成新的编辑版本。');
}

function validateBase(state: BrowserWorldState) {
  if (state?.schemaVersion !== 1 || !isStructureRevision(state.revision) ||
      !Array.isArray(state.houses) || !Array.isArray(state.undo) || state.undo.length > state.revision) {
    throw new StructureDataError('INVALID_INPUT', '缺少有效的世界快照。');
  }
  return inspectStoredStructureLayer(state);
}

function hasPatchScope(patch: WorldPatch): boolean {
  return !!patch?.dependencies && isStructureRevision(patch.dependencies.worldRevision) &&
    Reflect.ownKeys(patch.dependencies).length === 1 && Object.hasOwn(patch.dependencies, 'worldRevision') &&
    Array.isArray(patch.touchedChunks) && Array.isArray(patch.touchedEntities) && patch.touchedEntities.length === 0;
}

function matchesRoster(patch: WorldPatch, expected: readonly ChunkKey[]): boolean {
  if (patch.touchedChunks.length !== expected.length) return false;
  const roster = new Set(patch.touchedChunks);
  return roster.size === expected.length && expected.every(key => roster.has(key));
}

function planStructureMutation(state: BrowserWorldState, index: number, change: StoredStructureMutation,
  after: StoredStructure | null): CheckpointPlan {
  const layer = state.structureState!;
  const structures = [...layer.structures];
  const before = structures[index]!;
  if (after) structures[index] = after;
  else structures.splice(index, 1);
  const revision = state.revision + 1;
  const inverse: StoredStructureEditUndo = { ...change, revision, houseUndoDepth: state.undo.length, before };
  const nextState = withStoredStructureLayer(state, revision, structures, [...(layer.edits ?? []), inverse]);
  inspectStoredStructureLayer(nextState);
  return { ok: true, nextState: structuredClone(nextState),
    receipt: { type: structureMutationReceipts[change.kind], revision, structureId: before.id } };
}

/** Older geometry clients can omit a display label. The durable record retains it across the geometry edit. */
function withAuthoritativeName(record: StoredStructure, before: StoredStructure): StoredStructure {
  return record.name === undefined && before.name !== undefined ? { ...record, name: before.name } : record;
}

export const storedStructures: StoredStructureService = {
  prepareLevelInitialState(initial, level, patch) {
    try {
      validateBase(initial);
      if (initial.revision !== 0 || initial.houses.length || initial.undo.length || initial.lastHouseId !== null ||
          Object.hasOwn(initial, 'levelBase') || Object.hasOwn(initial, 'structureState') || level?.schemaVersion !== 1) {
        return failure('INVALID_INPUT', '关卡底图需要空的版本 0 世界和有效关卡。');
      }
      if (patch !== null && (!hasPatchScope(patch) || patch.dependencies.worldRevision !== 0 || !patch.ops?.length)) {
        return failure('INVALID_INPUT', '关卡底图需要版本 0 的纯区块 patch，空地形请提供 null。');
      }
      const { base, touchedChunks } = inspectStoredLevelBase({
        schemaVersion: 1, id: level.id, revision: level.revision, spawn: level.spawn, ops: patch?.ops ?? [],
      });
      if (patch && !matchesRoster(patch, touchedChunks)) {
        return failure('INVALID_INPUT', '关卡底图 patch 的区块范围与格点盒不一致。');
      }
      return { ok: true, state: {
        schemaVersion: 1, revision: 0, houses: [], lastHouseId: null, undo: [], levelBase: structuredClone(base),
      } };
    } catch (error) { return failed(error); }
  },

  planAdd(state, patch) {
    try {
      validateBase(state);
      if (state.revision >= Number.MAX_SAFE_INTEGER) return exhausted();
      if (!hasPatchScope(patch)) {
        return failure('INVALID_INPUT', '结构 patch 需要世界版本和区块范围。');
      }
      if (patch.dependencies.worldRevision !== state.revision) {
        return failure('CONFLICT', '世界已有新修改，请重新确认结构。');
      }
      const { ops, touchedChunks } = measureStructureBoxes(patch.ops);
      if (!matchesRoster(patch, touchedChunks)) {
        return failure('INVALID_INPUT', '结构 patch 的区块范围与格点盒不一致。');
      }

      const revision = state.revision + 1;
      const entry: StoredStructure = {
        id: `structure-${revision}`, houseUndoDepth: state.undo.length, ops: structuredClone(ops),
      };
      const nextState = withStoredStructureLayer(state, revision, [...(state.structureState?.structures ?? []), entry],
        state.structureState?.edits ?? []);
      inspectStoredStructureLayer(nextState);
      return { ok: true, nextState, receipt: { type: 'build-structure', revision, structureId: entry.id } };
    } catch (error) { return failed(error); }
  },

  readPose(state, id) {
    try {
      validateBase(state);
      const structure = state.structureState?.structures.find(entry => entry.id === id);
      return structure ? structuredClone(resolveStoredStructurePose(structure)) : null;
    } catch (error) {
      if (!(error instanceof StructureDataError)) throw error;
      return null;
    }
  },

  planEdit(state, candidate) {
    try {
      validateBase(state);
      if (candidate?.ok !== true || !isStructureRevision(candidate.expectedRevision) ||
          (candidate.kind !== 'pose' && candidate.kind !== 'delete' && candidate.kind !== 'motion')) {
        return failure('INVALID_INPUT', '缺少有效的结构编辑候选。');
      }
      if (candidate.expectedRevision !== state.revision) return failure('CONFLICT', '世界已有新修改，请重新选择。');
      if (state.revision >= Number.MAX_SAFE_INTEGER) return exhausted();
      const previous = inspectStoredStructure(candidate.before, state.revision, state.undo.length);
      const structures = state.structureState?.structures ?? [];
      const index = structures.findIndex(entry => entry.id === previous.id);
      const before = structures[index];
      if (!before) return failure('TARGET_GONE', '该结构已经不存在，请重新选择。');
      if (!sameStoredStructure(before, withAuthoritativeName(previous, before))) {
        return failure('CONFLICT', '结构已变化，请重新选择。');
      }
      if (candidate.kind === 'delete') {
        if (candidate.after !== null) return failure('INVALID_INPUT', '删除候选不应携带替换结构。');
        return planStructureMutation(state, index, { kind: 'delete' }, null);
      }
      if (candidate.kind === 'motion') {
        if (before.mobility === 'flying') return failure('INVALID_INPUT', '飞行中的飞机暂不支持切换自主运动模式。');
        const inspectedAfter = inspectStoredStructure(candidate.after, state.revision, state.undo.length);
        const { motionIntent: _prevMotion, ...baseRecord } = before;
        const proposed: StoredStructure = inspectedAfter.motionIntent && inspectedAfter.motionIntent.kind !== 'static'
          ? { ...baseRecord, motionIntent: structuredClone(inspectedAfter.motionIntent) }
          : baseRecord;
        if (JSON.stringify(before.motionIntent ?? null) === JSON.stringify(proposed.motionIntent ?? null)) {
          return failure('NO_CHANGE', '对象的运动状态没有变化。');
        }
        return planStructureMutation(state, index, { kind: 'motion' }, proposed);
      }
      if (before.mobility === 'flying') return failure('INVALID_INPUT', '飞行中的飞机暂不支持移动航线。');
      const { pivotBeforeCells, pivotAfterCells, quarterTurns } = candidate;
      if (!isStructurePivot(pivotBeforeCells) || !isStructurePivot(pivotAfterCells) ||
          (quarterTurns !== -1 && quarterTurns !== 0 && quarterTurns !== 1) ||
          (quarterTurns === 0 && samePivot(pivotBeforeCells, pivotAfterCells))) {
        return failure('INVALID_INPUT', '结构需要有效的新格点位置或九十度旋转。');
      }
      if (!samePivot(resolveStoredStructurePose(before).pivotCells, pivotBeforeCells)) {
        return failure('CONFLICT', '结构的编辑基准已变化，请重新选择。');
      }
      const after = withAuthoritativeName(inspectStoredStructure(candidate.after, state.revision, state.undo.length), before);
      const proposed = transformStoredStructure(before, pivotAfterCells, quarterTurns);
      if (after.name !== before.name || (after.pose ? !sameStoredStructure(proposed, after) : !sameStructureGeometry(proposed, after))) {
        return failure('INVALID_INPUT', '编辑候选与原结构的旋转和移动结果不一致。');
      }
      return planStructureMutation(state, index, { kind: 'pose' }, proposed);
    } catch (error) { return failed(error); }
  },

  planRename(state, request) {
    try {
      validateBase(state);
      if (!request || !isStructureRevision(request.expectedRevision) ||
          typeof request.structureId !== 'string' || !/^structure-[1-9][0-9]*(?:-(?:[2-9]|[1-9][0-9]+))?$/.test(request.structureId) ||
          !isStoredStructureName(request.name)) return failure('INVALID_INPUT', '请选择结构并输入 1 到 80 个字符的名称。');
      if (request.expectedRevision !== state.revision) return failure('CONFLICT', '世界已有新修改，请重新选择。');
      if (state.revision >= Number.MAX_SAFE_INTEGER) return exhausted();
      const structures = state.structureState?.structures ?? [];
      const index = structures.findIndex(entry => entry.id === request.structureId);
      const before = structures[index];
      if (!before) return failure('TARGET_GONE', '该结构已经不存在，请重新选择。');
      const fallback = defaultStoredStructureName(before.id);
      if (request.name === (before.name ?? fallback)) return failure('NO_CHANGE', '结构当前已使用这个名称。');
      const { name: _removed, ...record } = before;
      const after = request.name === fallback ? record : { ...record, name: request.name };
      return planStructureMutation(state, index, { kind: 'rename' }, after);
    } catch (error) { return failed(error); }
  },

  planScale(state, request) {
    try {
      validateBase(state);
      const factor = normalizeStructureScale(request?.factor);
      if (!request || !isStructureRevision(request.expectedRevision) || typeof request.structureId !== 'string' ||
          !/^structure-[1-9][0-9]*(?:-(?:[2-9]|[1-9][0-9]+))?$/.test(request.structureId) || !factor) {
        return failure('INVALID_INPUT', '请选择结构并输入有效的正比例。');
      }
      if (request.expectedRevision !== state.revision) return failure('CONFLICT', '世界已有新修改，请重新选择。');
      if (state.revision >= Number.MAX_SAFE_INTEGER) return exhausted();
      const structures = state.structureState?.structures ?? [];
      const index = structures.findIndex(entry => entry.id === request.structureId);
      const before = structures[index];
      if (!before) return failure('TARGET_GONE', '该结构已经不存在，请重新选择。');
      if (before.mobility === 'flying') return failure('INVALID_INPUT', '飞行中的飞机暂不支持缩放航线。');
      if (factor.numerator === factor.denominator) return failure('NO_CHANGE', '结构当前已使用这个尺寸。');
      if (!validPlayerBounds(request.playerBoundsMeters)) return failure('INVALID_INPUT', '无法确认玩家的安全空间。');
      const scaled = scaleStoredStructure(before, factor);
      if (!scaled.ok) return scaled;
      if (intersectsPlayer(scaled.structure.ops, request.playerBoundsMeters)) {
        return failure('UNSAFE_PLAYER_POSITION', '请先离开缩放后的结构将占用的空间。');
      }
      return planStructureMutation(state, index, { kind: 'scale', factor }, scaled.structure);
    } catch (error) { return failed(error); }
  },

  planPatch(state, request) {
    try {
      validateBase(state);
      if (!request || !isStructureRevision(request.expectedRevision) || typeof request.structureId !== 'string' ||
          !/^structure-[1-9][0-9]*(?:-(?:[2-9]|[1-9][0-9]+))?$/.test(request.structureId)) {
        return failure('INVALID_INPUT', '请选择需要修改的对象。');
      }
      if (request.expectedRevision !== state.revision) return failure('CONFLICT', '世界已有新修改，请重新选择。');
      if (state.revision >= Number.MAX_SAFE_INTEGER) return exhausted();
      const structures = state.structureState?.structures ?? [];
      const index = structures.findIndex(entry => entry.id === request.structureId);
      const before = structures[index];
      if (!before) return failure('TARGET_GONE', '该结构已经不存在，请重新选择。');
      const patched = applyUnifiedStructurePatch(before, request);
      if (!patched.ok) return patched;
      return planStructureMutation(state, index, { kind: 'patch' }, patched.after);
    } catch (error) { return failed(error); }
  },

  planUndo(state) {
    try {
      validateBase(state);
      const undo = undoStoredStructure(state);
      if (!undo) return null;
      if (state.revision >= Number.MAX_SAFE_INTEGER) return exhausted();
      const { nextState, receipt } = undo;
      inspectStoredStructureLayer(nextState);
      return { ok: true, nextState: structuredClone(nextState), receipt };
    } catch (error) { return failed(error); }
  },

  async placeModelStructure(state, result, anchor, context) {
    try {
      validateBase(state);
      if (state.revision >= Number.MAX_SAFE_INTEGER) return exhausted();
      const base = structuredClone(state);
      const compiled = await compileModelStructure(base.revision, result, anchor, context);
      if (!compiled.ok) return compiled;
      const prepared = storedStructures.planAdd(base, compiled.patch);
      if (!prepared.ok) return prepared;
      const { structureState } = prepared.nextState;
      const newest = structureState!.structures.at(-1)!;
      const cleanTitle = typeof result.plan.title === 'string' && isStoredStructureName(result.plan.title.trim())
        ? result.plan.title.trim() : undefined;
      const isPushable = result.plan.mobility === 'pushable';
      const cellCount = newest.ops.reduce((sum, op) =>
        sum + (op.aabb.max[0] - op.aabb.min[0]) * (op.aabb.max[1] - op.aabb.min[1]) * (op.aabb.max[2] - op.aabb.min[2]), 0);
      const defaultMass = Math.min(180, Math.max(8, Math.round(cellCount * 0.55)));
      const massKg = isPushable
        ? (typeof result.plan.massKg === 'number' && Number.isFinite(result.plan.massKg) && result.plan.massKg > 0 && result.plan.massKg <= 500
            ? Math.round(result.plan.massKg * 10) / 10 : defaultMass)
        : undefined;
      const record: StoredStructure = {
        ...newest,
        ...(cleanTitle ? { name: cleanTitle } : {}),
        pose: { pivotCells: compiled.pivotCells, yawQuarter: compiled.yawQuarter },
        ...(isPushable ? { mobility: 'pushable', massKg } : {}),
        ...(result.plan.mobility === 'flying' ? { mobility: 'flying' } : {}),
        ...(result.plan.motionIntent && result.plan.motionIntent.kind !== 'static' ? { motionIntent: result.plan.motionIntent } : {}),
      };
      const nextState = withStoredStructureLayer(prepared.nextState, prepared.nextState.revision,
        [...structureState!.structures.slice(0, -1), record], structureState!.edits ?? []);
      return { ...prepared, nextState, ...(compiled.preview ? { preview: compiled.preview } : {}) };
    } catch (error) {
      if (error instanceof DOMException && error.name === 'DataCloneError') {
        return failure('INVALID_INPUT', '结构放置快照无法复制。');
      }
      return failed(error);
    }
  },

  prepareLayer(state, before) {
    try {
      validateBase(state);
      if (before !== undefined) validateBase(before);
      const layer = { worldRevision: state?.revision, ...inspectStaticStructureLayer(state) };
      const previous = before === undefined ? undefined : { worldRevision: before?.revision, ...inspectStaticStructureLayer(before) };
      return prepareStructureLayer(layer, previous);
    } catch (error) { return failed(error); }
  },

  projectPatch(state, baseRevision) {
    try {
      if (!isStructureRevision(baseRevision) || baseRevision >= Number.MAX_SAFE_INTEGER) {
        return failure('INVALID_INPUT', '缺少有效的结构层基础版本。');
      }
      const { ops, touchedChunks } = validateBase(state);
      const patch: WorldPatch | null = ops.length === 0 ? null : {
        ops: structuredClone(ops), touchedChunks, touchedEntities: [], dependencies: { worldRevision: baseRevision },
      };
      return { ok: true, patch };
    } catch (error) { return failed(error); }
  },
};
