import type { WorldPatch } from '../../../contracts/command.ts';
import type { LevelCatalogEntry, LevelPreparationContext, LevelRef, LevelService } from '../../../contracts/services/levels.ts';
import type { StoredWorldHead } from '../../../contracts/services/world.ts';

const slotPattern = /^[A-Za-z0-9][A-Za-z0-9_-]{0,47}$/;

function targetFor(level: LevelCatalogEntry, slotId: string) {
  const legacy = level.id === 'prairie' && level.revision === 1 && slotId === 'default';
  const storageSlot = legacy ? 'prairie' : `level:${level.id}@${level.revision}:${slotId}`;
  return Object.freeze({ level, slotId, storageSlot });
}

type Selection = LevelRef & { readonly slotId: string };
type SlotHead = Pick<StoredWorldHead, 'slot' | 'worldRevision'>;
type Target = ReturnType<typeof targetFor>;
type Candidate = Readonly<{ target: Target; initialTerrain: WorldPatch | null }>;

function rejected(code: 'SAME_SESSION' | 'STALE_CANDIDATE' | 'INVALID_HEAD' | 'INVALID_INPUT' |
  'ALREADY_QUEUED' | 'CANCELLED' | 'PUBLISH_REJECTED' | 'SESSION_CLOSED', path: string, message: string) {
  return { ok: false as const, code, path, message };
}

function accepted(admittedTick: number, previous: Target | null, active: Target, worldRevision: number) {
  return { ok: true as const, admittedTick, previous, active, worldRevision };
}

function validSlotId(value: unknown): value is string {
  return typeof value === 'string' && slotPattern.test(value);
}

function validHead(head: SlotHead, target: Target) {
  return head?.slot === target.storageSlot && Number.isSafeInteger(head.worldRevision) && head.worldRevision >= 0;
}

type Result = ReturnType<typeof accepted> | ReturnType<typeof rejected>;
type Publication = {
  readonly worldRevision: number;
  readonly publish: (simTick: number) => boolean;
  readonly settle: (result: Result) => void;
};

function createSession(levels: Pick<LevelService, 'get' | 'prepare'>, release: () => void,
  initial?: { readonly selection: Selection; readonly head: SlotHead }) {
  let active: Target | null = null;
  let pending: { readonly candidate: Candidate; publication?: Publication } | undefined;
  let closed = false;
  let publishing = false;

  if (initial !== undefined) {
    const { selection, head } = initial;
    if (!validSlotId(selection?.slotId)) throw new RangeError('初始关卡的存档槽短名无效。');
    const result = levels.get(selection.id, selection.revision);
    if (!result.ok) throw new Error(result.message);
    active = targetFor(result.level, selection.slotId);
    if (!validHead(head, active)) throw new RangeError('初始关卡的存档头与所选槽不一致。');
  }

  function discard(reason: ReturnType<typeof rejected>) {
    const previous = pending;
    pending = undefined;
    previous?.publication?.settle(reason);
  }

  const session = {
    active: () => active,

    prepare(selection: Selection, context: Omit<LevelPreparationContext, 'worldRevision'>) {
      if (closed) return rejected('SESSION_CLOSED', 'session', '关卡会话已经关闭。');
      if (publishing) return rejected('ALREADY_QUEUED', 'candidate', '正在切换关卡，请等待当前发布结束。');
      if (!validSlotId(selection?.slotId)) return rejected('INVALID_INPUT', 'slotId', '存档槽短名无效。');
      const prepared = levels.prepare(selection.id, selection.revision, { ...context, worldRevision: 0 });
      if (!prepared.ok) return prepared;
      const target = targetFor(prepared.level, selection.slotId);
      if (target.storageSlot === active?.storageSlot) {
        discard(rejected('CANCELLED', 'candidate', '已重新选择活动存档槽。'));
        return rejected('SAME_SESSION', 'slotId', '当前已经打开这个存档槽。');
      }
      discard(rejected('CANCELLED', 'candidate', '已改为切换另一关卡或存档槽。'));
      const candidate: Candidate = Object.freeze({ target, initialTerrain: prepared.patch });
      pending = { candidate };
      return { ok: true as const, candidate };
    },

    queue(candidate: Candidate, head: SlotHead, publish: (simTick: number) => boolean): Promise<Result> {
      if (closed) return Promise.resolve(rejected('SESSION_CLOSED', 'session', '关卡会话已经关闭。'));
      const entry = pending;
      if (!entry || entry.candidate !== candidate) {
        return Promise.resolve(rejected('STALE_CANDIDATE', 'candidate', '选择已过期，请重新准备关卡。'));
      }
      if (entry.publication) return Promise.resolve(rejected('ALREADY_QUEUED', 'candidate', '该关卡已进入切换队列。'));
      if (!validHead(head, candidate.target) || typeof publish !== 'function') {
        return Promise.resolve(rejected('INVALID_HEAD', 'head', '候选场景与存档头不匹配。'));
      }
      const worldRevision = head.worldRevision;
      return new Promise<Result>(settle => { entry.publication = { worldRevision, publish, settle }; });
    },

    cancel(candidate: Candidate): boolean {
      if (!pending || pending.candidate !== candidate) return false;
      discard(rejected('CANCELLED', 'candidate', '已取消关卡切换。'));
      return true;
    },

    close() {
      if (closed || publishing) return;
      closed = true;
      discard(rejected('SESSION_CLOSED', 'session', '关卡会话已经关闭。'));
      active = null;
      release();
    },
  };

  function admit(simTick: number) {
    const entry = pending;
    const publication = entry?.publication;
    if (!entry || !publication) return;
    pending = undefined;
    publishing = true;
    let ready = false;
    try { ready = publication.publish(simTick) === true; }
    catch { /* The host preserves its old scene when an already prepared swap fails. */ }
    finally { publishing = false; }
    if (!ready) {
      publication.settle(rejected('PUBLISH_REJECTED', 'publication', '关卡切换失败，已保留当前场景。'));
      return;
    }
    const previous = active;
    active = entry.candidate.target;
    publication.settle(accepted(simTick, previous, active, publication.worldRevision));
  }

  return { session, admit };
}

export function createLevelSessions(levels: Pick<LevelService, 'get' | 'prepare'>) {
  let current: ReturnType<typeof createSession> | undefined;
  let disposed = false;
  return {
    createSession(initial?: Parameters<typeof createSession>[2]) {
      if (disposed || current) throw new Error('现有内核无法再打开一个关卡会话。');
      current = createSession(levels, () => { current = undefined; }, initial);
      return current.session;
    },
    admit(simTick: number) { current?.admit(simTick); },
    dispose() {
      disposed = true;
      current?.session.close();
    },
  };
}
