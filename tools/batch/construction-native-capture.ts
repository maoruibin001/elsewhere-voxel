import type { ConstructionPresentationRow, ConstructionPresentationTrace } from '../../src/contracts/construction-presentation.ts';
import type { Aabb } from '../../src/contracts/world.ts';
import type { RawEntityBinding } from '../../src/capture/raw-episode-format.ts';
import type { describeStableSurfaceBindings } from '../../src/capture/raw-episode.ts';
import { createConstructionPresentationReplay, type PresentationRenderer } from './construction-presentation-replay.ts';

interface NativeConstructionLease {
  setModuleBoxes(moduleId: string, occupiedLocalCells: readonly Aabb[]): void;
  sync(): boolean;
  bindings(): readonly { readonly visualEntity: number; readonly moduleId: string; readonly boxIndex: number }[];
  close(): void;
}

/** The tool loads the public renderer from the frozen stage, including stages before the C service was available. */
export interface NativeConstructionRenderer extends PresentationRenderer<NativeConstructionLease> {
  dispose(): void;
}

const text = new TextEncoder();
async function nameDigest(name: string): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', text.encode(JSON.stringify(name)));
  return Array.from(new Uint8Array(hash), value => value.toString(16).padStart(2, '0')).join('');
}

/** Pre-register all original boxed parts without using SDK entity handles as stable IDs. */
export async function createNativeConstructionCapture(trace: ConstructionPresentationTrace, renderer: NativeConstructionRenderer,
  describe: typeof describeStableSurfaceBindings) {
  type Names = Parameters<typeof describeStableSurfaceBindings>[0][number];
  const names: Names[] = [];
  const roots = new Map<string, Map<string, readonly number[]>>();
  for (const run of trace.presentations) {
    if (!run.geometry) continue;
    const instance = `prairie/construction/request-${await nameDigest(run.requestId)}`;
    const modules = new Map<string, readonly number[]>();
    for (const module of run.geometry.modules) {
      const prefix = `${instance}/module-${await nameDigest(module.moduleId)}`;
      const indices = module.occupiedLocalCells.map((_, boxIndex) => {
        const index = names.length;
        names.push({ entityKey: index, instance, part: `${prefix}/box-${boxIndex}`, semantic: 'structure/construction' });
        return index;
      });
      modules.set(module.moduleId, indices);
    }
    roots.set(run.requestId, modules);
  }
  const { idMap, entries } = describe(names);
  const replay = createConstructionPresentationReplay(trace, renderer);

  function readBindings(base: readonly RawEntityBinding[] = []): readonly RawEntityBinding[] {
    const active = replay.activeLease();
    if (!active) return base;
    const visible = active.lease.bindings();
    if (!visible.length) return base;
    const handles = new Set(base.map(binding => binding.entityKey));
    const parts = new Set<number>();
    const modules = roots.get(active.requestId);
    const bindings = visible.map(({ visualEntity, moduleId, boxIndex }): RawEntityBinding => {
      const index = modules?.get(moduleId)?.[boxIndex];
      if (!Number.isInteger(visualEntity) || visualEntity < 0 || visualEntity > 0xffffffff || handles.has(visualEntity) ||
          !Number.isSafeInteger(boxIndex) || boxIndex < 0 || index === undefined || parts.has(index)) {
        throw new Error('Native construction returned an unknown or duplicate active surface binding');
      }
      handles.add(visualEntity);
      parts.add(index);
      return { entityKey: visualEntity, ids: entries[index].ids };
    });
    return [...base, ...bindings];
  }

  return {
    idMap,
    beforeWorldAdmission: replay.beforeWorldAdmission,
    renderAt(simTick: number): ConstructionPresentationRow | undefined { return replay.renderAt(simTick); },
    readBindings,
    /** Warm the native mesh/material on actual boxed inputs while every entity is hidden. */
    async warmHidden<T>(warmup: () => Promise<T>): Promise<T> {
      const run = trace.presentations.find(value => value.geometry?.modules.some(module => module.occupiedLocalCells.length));
      if (!run?.geometry) return warmup();
      const lease = renderer.open({ planId: run.planId, bounds: run.bounds, phase: 'preview', tick: trace.initialTick,
        modules: run.modules.map(module => ({ ...module, startTick: null, finishTick: null, progress: 0 })),
      }, run.anchorMeters);
      try {
        for (const { moduleId, occupiedLocalCells } of run.geometry.modules) lease.setModuleBoxes(moduleId, occupiedLocalCells);
        lease.sync();
        if (lease.bindings().length) throw new Error('Construction warmup unexpectedly exposed native geometry');
        return await warmup();
      } finally { lease.close(); }
    },
    close(): void {
      try { replay.close(); } finally { renderer.dispose(); }
    },
  };
}
