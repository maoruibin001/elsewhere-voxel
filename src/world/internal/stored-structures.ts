import type { WorldPatch } from '../../contracts/command.ts';
import type { StoredStructureService } from '../../contracts/services/stored-structures.ts';
import type { BrowserWorldState, CheckpointPlan, StoredStructure, WorldStoreFailure } from '../../contracts/services/world.ts';
import {
  inspectStoredStructureLayer, isStructureRevision, measureStructureBoxes, StructureDataError,
} from '../../kernel/index.ts';
import { compileModelStructure } from './model-structure-placement.ts';
import { prepareStructureLayer } from './prepare-structure-layer.ts';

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

export const storedStructures: StoredStructureService = {
  planAdd(state, patch) {
    try {
      validateBase(state);
      if (state.revision >= Number.MAX_SAFE_INTEGER) return exhausted();
      if (!patch?.dependencies || !isStructureRevision(patch.dependencies.worldRevision) ||
          Reflect.ownKeys(patch.dependencies).length !== 1 || !Object.hasOwn(patch.dependencies, 'worldRevision') ||
          !Array.isArray(patch.touchedChunks) || !Array.isArray(patch.touchedEntities) || patch.touchedEntities.length !== 0) {
        return failure('INVALID_INPUT', '结构 patch 需要世界版本和区块范围。');
      }
      if (patch.dependencies.worldRevision !== state.revision) {
        return failure('CONFLICT', '世界已有新修改，请重新确认结构。');
      }
      const { ops, touchedChunks } = measureStructureBoxes(patch.ops);
      if (patch.touchedChunks.length !== touchedChunks.length ||
          new Set(patch.touchedChunks).size !== touchedChunks.length ||
          !touchedChunks.every(key => patch.touchedChunks.includes(key))) {
        return failure('INVALID_INPUT', '结构 patch 的区块范围与格点盒不一致。');
      }

      const revision = state.revision + 1;
      const entry: StoredStructure = {
        id: `structure-${revision}`, houseUndoDepth: state.undo.length, ops: structuredClone(ops),
      };
      const nextState: BrowserWorldState = {
        ...state, revision,
        structureState: {
          schemaVersion: 1, structures: [...(state.structureState?.structures ?? []), entry],
        },
      };
      inspectStoredStructureLayer(nextState);
      return { ok: true, nextState, receipt: { type: 'build-structure', revision, structureId: entry.id } };
    } catch (error) { return failed(error); }
  },

  planUndo(state): CheckpointPlan | null {
    try {
      validateBase(state);
      const structures = state.structureState?.structures;
      if (!structures) return null;
      const newest = structures.at(-1);
      if (!newest || newest.houseUndoDepth !== state.undo.length) return null;
      if (state.revision >= Number.MAX_SAFE_INTEGER) return exhausted();

      const revision = state.revision + 1;
      const remaining = structures.slice(0, -1);
      const { structureState: _removed, ...legacy } = state;
      const nextState: BrowserWorldState = remaining.length
        ? { ...state, revision, structureState: { schemaVersion: 1, structures: remaining } }
        : { ...legacy, revision };
      return { ok: true, nextState, receipt: { type: 'undo-structure', revision, structureId: newest.id } };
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
      return prepared.ok && compiled.preview ? { ...prepared, preview: compiled.preview } : prepared;
    } catch (error) {
      if (error instanceof DOMException && error.name === 'DataCloneError') {
        return failure('INVALID_INPUT', '结构放置快照无法复制。');
      }
      return failed(error);
    }
  },

  prepareLayer(state, before) {
    try {
      const layer = { worldRevision: state?.revision, ...validateBase(state) };
      const previous = before === undefined ? undefined : { worldRevision: before?.revision, ...validateBase(before) };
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
