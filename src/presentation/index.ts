import type { ModuleDef } from '../contracts/kernel.ts';
import { PresenterService, type ConstructionHandle } from '../contracts/services/presenter.ts';
import { createConstructionTimeline, type ConstructionTimeline } from './internal/construction-timeline.ts';

const capacity = 16;

interface Presentation {
  readonly timeline: ConstructionTimeline;
  readonly handle: ConstructionHandle;
  close(): void;
}

function createPresentation(timeline: ConstructionTimeline): Presentation {
  let closed = false;
  const handle: ConstructionHandle = Object.freeze({
    planId: timeline.planId,
    bounds: timeline.bounds,
    modules: timeline.modules,
    get phase() { return timeline.phase; },
    get tick() { return timeline.tick; },
    get skipped() { return timeline.skipped; },
    get admissionStarted() { return timeline.admissionStarted; },
    markReady(moduleId: string) { return !closed && timeline.markReady(moduleId); },
    requestSkip() { return !closed && timeline.requestSkip(); },
    requestCancel() { return !closed && timeline.requestCancel(); },
    beginAdmission() { return !closed && timeline.beginAdmission(); },
  });
  return { timeline, handle, close() { closed = true; } };
}

export const module: ModuleDef = {
  id: 'presentation',
  capabilities: ['BL-01', 'BL-04'],
  provides: [PresenterService],
  deterministic: true,
  install(ctx) {
    const active = new Array<Presentation | null>(capacity).fill(null);
    let growthTick = 0;
    let disposed = false;
    ctx.provide(PresenterService, {
      open(plan, timing) {
        if (disposed) throw new Error('Construction presenter is disposed');
        if (timing.firstTick !== growthTick + 1) throw new RangeError('Construction must start at the next growth tick');
        let slot = -1;
        for (let index = 0; index < active.length; index++) {
          const current = active[index];
          if (current?.handle.planId === plan.planId) throw new Error('Construction plan is already open: ' + plan.planId);
          if (current === null && slot === -1) slot = index;
        }
        if (slot === -1) throw new RangeError('Construction presenter capacity exceeded');
        const presentation = createPresentation(createConstructionTimeline(plan, timing));
        active[slot] = presentation;
        return presentation.handle;
      },
      close(handle) {
        for (let index = 0; index < active.length; index++) {
          const current = active[index];
          if (current?.handle !== handle) continue;
          current.close();
          active[index] = null;
          return true;
        }
        return false;
      },
    });
    const unschedule = ctx.schedule({
      id: 'presentation.construction-growth', phase: 'growth', budgetMs: 1,
      run(step) {
        growthTick = step.simTick;
        for (let index = 0; index < active.length; index++) active[index]?.timeline.advance(growthTick);
      },
    });
    return () => {
      disposed = true;
      for (const current of active) current?.close();
      active.fill(null);
      unschedule();
    };
  },
};
