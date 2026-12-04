import type { ModuleDef } from './src/contracts/kernel.ts';
import { PresenterService, type ConstructionHandle } from './src/contracts/services/presenter.ts';
import type { ConstructionCaptureBinding } from './src/contracts/services/render.ts';
import type { Aabb } from './src/contracts/world.ts';
import type { describeStableSurfaceBindings, RawEntityBinding } from './src/capture/raw-episode.ts';

interface ConstructionPreparation {
  readonly readyAfterTick: number;
  readonly moduleIds: readonly string[];
}

export function createPrairieConstructionClock() {
  let waiting: { handle: ConstructionHandle; preparation?: ConstructionPreparation; resolve(admit: boolean): void } | undefined;
  let disposed = false;

  function settle(admit: boolean) {
    const current = waiting;
    waiting = undefined;
    current?.resolve(admit);
  }

  const module: ModuleDef = {
    id: 'prairie-construction-host',
    requires: [PresenterService],
    install(ctx) {
      ctx.schedule({ id: 'prairie-construction-host.admit', phase: 'admit', run({ simTick }) {
        if (!waiting) return;
        const { handle, preparation } = waiting;
        if (handle.phase === 'cancelled') {
          settle(false);
          return;
        }
        if (preparation && simTick >= preparation.readyAfterTick) {
          for (const moduleId of preparation.moduleIds) handle.markReady(moduleId);
          waiting.preparation = undefined;
        }
        if (handle.beginAdmission()) settle(true);
      } });
      return () => {
        disposed = true;
        settle(false);
      };
    },
  };

  function waitForAdmission(handle: ConstructionHandle, preparation?: ConstructionPreparation): Promise<boolean> {
    if (disposed) return Promise.resolve(false);
    if (waiting) throw new Error('Only one construction can await admission');
    return new Promise(resolve => { waiting = { handle, preparation, resolve }; });
  }

  return { module, waitForAdmission, trackVisibleConstructionParts, finishConstructionPresentation };
}

interface ConstructionBoxes {
  readonly moduleId: string;
  readonly occupiedLocalCells: readonly Aabb[];
}

/** Mirrors the preview's clipped-solid threshold in local cells. The outline alone is not construction. */
export function trackVisibleConstructionParts(handle: Pick<ConstructionHandle, 'modules'>, geometry: readonly ConstructionBoxes[]) {
  const rows = handle.modules.map(module => {
    const boxes = geometry.find(part => part.moduleId === module.moduleId)?.occupiedLocalCells ?? [];
    let firstSolidY = Infinity;
    for (const box of boxes) firstSolidY = Math.min(firstSolidY, box.min[1]);
    return { module, firstSolidY };
  });
  return () => rows.some(({ module, firstSolidY }) => {
    if (module.progress <= 0) return false;
    const top = module.bounds.min[1] + (module.bounds.max[1] - module.bounds.min[1]) * module.progress;
    return top > firstSolidY;
  });
}

/** Keep lease ownership through the actual frame. No timer drives construction admission. */
export async function finishConstructionPresentation(
  construction: {
    readonly handle: Pick<ConstructionHandle, 'skipped'>;
    readonly paint?: Promise<void>;
    readonly firstVisiblePartsFrameId?: number;
    readonly error?: unknown;
  },
  draw: () => void,
  isActive: () => boolean,
): Promise<void> {
  if (construction.handle.skipped || construction.firstVisiblePartsFrameId !== undefined) return;
  if (construction.paint) await construction.paint;
  if (!isActive()) return;
  if (construction.error) throw construction.error;
  if (construction.firstVisiblePartsFrameId === undefined) {
    draw();
    if (construction.paint) await construction.paint;
  }
  if (!isActive()) return;
  if (construction.error) throw construction.error;
  if (construction.firstVisiblePartsFrameId === undefined) throw new Error('施工构件未出现在绘制回执。');
}

export async function bindPrairieConstructionParts(requestId: string, modules: readonly ConstructionBoxes[],
  describe: typeof describeStableSurfaceBindings) {
  const text = new TextEncoder();
  async function digest(value: string): Promise<string> {
    const hash = await crypto.subtle.digest('SHA-256', text.encode(JSON.stringify(value)));
    return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
  }
  const instance = `prairie/construction/request-${await digest(requestId)}`;
  const moduleDigests = await Promise.all(modules.map(({ moduleId }) => digest(moduleId)));
  type Name = Parameters<typeof describeStableSurfaceBindings>[0][number];
  const names: Name[] = [];
  const boxes = new Map<string, readonly number[]>();
  for (const [index, { moduleId, occupiedLocalCells }] of modules.entries()) {
    if (boxes.has(moduleId)) throw new Error('Construction capture contains duplicate module IDs');
    const prefix = `${instance}/module-${moduleDigests[index]}`;
    boxes.set(moduleId, occupiedLocalCells.map((_, boxIndex) => {
      const entityKey = names.length;
      names.push({ entityKey, instance, part: `${prefix}/box-${boxIndex}`, semantic: 'structure/construction' });
      return entityKey;
    }));
  }
  const { idMap, entries } = describe(names);
  return {
    combine(base: ReturnType<typeof describeStableSurfaceBindings>) {
      const merged = { instance: { ...base.idMap.instance }, part: { ...base.idMap.part }, semantic: { ...base.idMap.semantic } };
      for (const kind of ['instance', 'part', 'semantic'] as const) {
        for (const [id, name] of Object.entries(idMap[kind])) {
          const previous = merged[kind][Number(id)];
          if (previous !== undefined && previous !== name) throw new Error('Construction capture surface ID collides with the world');
          merged[kind][Number(id)] = name;
        }
      }
      return merged;
    },
    read(base: readonly RawEntityBinding[], visible: readonly ConstructionCaptureBinding[]): readonly RawEntityBinding[] {
      const handles = new Set(base.map(binding => binding.entityKey));
      const parts = new Set<number>();
      const joined = [...base];
      for (const { visualEntity, moduleId, boxIndex } of visible) {
        const index = boxes.get(moduleId)?.[boxIndex];
        if (!Number.isInteger(visualEntity) || visualEntity < 0 || visualEntity > 0xffffffff ||
            handles.has(visualEntity) || !Number.isSafeInteger(boxIndex) || boxIndex < 0 || index === undefined || parts.has(index)) {
          throw new Error('Construction capture returned an unknown or duplicate visible part');
        }
        handles.add(visualEntity);
        parts.add(index);
        joined.push({ entityKey: visualEntity, ids: entries[index].ids });
      }
      return joined;
    },
  };
}
