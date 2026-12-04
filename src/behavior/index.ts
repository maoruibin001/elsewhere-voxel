import type { ModuleDef } from '../contracts/kernel.ts';
import { BehaviorKinds, BehaviorService } from '../contracts/services/behavior.ts';
import { createBehaviorRuntime } from './internal/runtime.ts';

export const module: ModuleDef = {
  id: 'behavior',
  capabilities: ['PL-03', 'PH-05', 'BE-01', 'BE-02', 'BE-03', 'BE-04', 'BE-05', 'BL-11'],
  deterministic: true,
  provides: [BehaviorService],
  install(ctx) {
    for (const kind of ['orbit', 'follow-articulated', 'proximity-threshold', 'script-rule']) {
      ctx.extend(BehaviorKinds, kind, { kind, validate: (def) => def.kind === kind });
    }
    const runtime = createBehaviorRuntime();
    ctx.provide(BehaviorService, runtime.service);
    return ctx.schedule({
      id: 'behavior.fixed-step',
      phase: 'behavior',
      order: 10,
      budgetMs: 2,
      run(step) {
        runtime.step(step.simTick);
      },
    });
  },
};
