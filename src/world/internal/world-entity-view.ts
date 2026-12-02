import type {
  PreparedWorldEntityView, WorldEntitySnapshot, WorldEntityViewPublisher, WorldEntityViewService, WorldEntityViewSource,
} from '../../contracts/services/world-entities.ts';
import { isStructureRevision, StructureDataError } from '../../kernel/index.ts';
import { EntityViewError, projectWorldEntityRows } from './world-entity-rows.ts';

interface PreparedEntry {
  readonly baseViewRevision: number;
  readonly state: WorldEntitySnapshot;
  stamp(tick: number): void;
}

function admissible(previous: WorldEntitySnapshot | null, source: WorldEntityViewSource): boolean {
  if (!previous) return true;
  if (source.simTick < previous.simTick) return false;
  if (previous.worldId !== source.worldId) return true;
  return source.sessionEpoch > previous.sessionEpoch ||
    (source.sessionEpoch === previous.sessionEpoch && source.worldRevision >= previous.worldRevision);
}

export function createWorldEntityView(): { readonly reader: WorldEntityViewService; readonly publisher: WorldEntityViewPublisher } {
  const candidates = new WeakMap<PreparedWorldEntityView, PreparedEntry>();
  let current: WorldEntitySnapshot | null = null;
  let viewRevision = 0;
  let lastAdmittedTick = 0;

  return {
    reader: { read: () => current },
    publisher: {
      prepare(source) {
        if (!source || typeof source.worldId !== 'string' || source.worldId.length === 0 || source.worldId.length > 128 ||
            source.worldId !== source.worldId.trim() || /[\u0000-\u001f\u007f]/u.test(source.worldId) ||
            !isStructureRevision(source.sessionEpoch) || source.sessionEpoch === 0 || !isStructureRevision(source.simTick) ||
            !isStructureRevision(source.worldRevision) || source.state?.revision !== source.worldRevision) {
          return { ok: false, reason: 'INVALID_INPUT', message: '缺少一致的关卡会话、世界版本或固定步观测。' };
        }
        if (!admissible(current, source)) return { ok: false, reason: 'CONFLICT', message: '实体视图来源已过期。' };
        if (viewRevision >= Number.MAX_SAFE_INTEGER) {
          return { ok: false, reason: 'RESOURCE_LIMIT', message: '当前内核无法再发布新的实体视图。' };
        }
        try {
          const { worldId, sessionEpoch, worldRevision, simTick } = source;
          const projected = projectWorldEntityRows(source);
          let admittedTick = 0;
          const state = Object.freeze({ worldId, sessionEpoch, worldRevision, simTick, viewRevision: viewRevision + 1,
            get admittedTick() { return admittedTick; }, ...projected });
          const handle = Object.freeze({}) as PreparedWorldEntityView;
          candidates.set(handle, { baseViewRevision: viewRevision, state, stamp(tick) { admittedTick = tick; } });
          return { ok: true, prepared: handle };
        } catch (error) {
          if (!(error instanceof StructureDataError || error instanceof EntityViewError)) throw error;
          return { ok: false, reason: error.reason, message: error.message };
        }
      },

      /** @hot */
      publish(prepared, admittedTick) {
        const candidate = candidates.get(prepared);
        if (!candidate || candidate.baseViewRevision !== viewRevision || !isStructureRevision(admittedTick) ||
            admittedTick < candidate.state.simTick || admittedTick < lastAdmittedTick) return false;
        const { state } = candidate;
        candidate.stamp(admittedTick);
        lastAdmittedTick = admittedTick;
        viewRevision = state.viewRevision;
        current = state;
        candidates.delete(prepared);
        return true;
      },

      clear() {
        viewRevision++;
        current = null;
      },
    },
  };
}
