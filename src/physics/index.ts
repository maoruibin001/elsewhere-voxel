import type { ModuleDef } from '../contracts/kernel.ts';
import { BodyKinds, PhysicsService } from '../contracts/services/physics.ts';
import { createPhysicsEngine } from './internal/engine.ts';

export const module: ModuleDef = {
  id: 'physics',
  capabilities: ['PH-01', 'PH-02', 'PH-03', 'PH-04', 'QS-05'],
  deterministic: true,
  provides: [PhysicsService],
  install(ctx) {
    const engine = createPhysicsEngine();
    ctx.extend(BodyKinds, 'box', {
      kind: 'box',
      computeMassKg(shapes) {
        let total = 0;
        for (const s of shapes) {
          const vol = (s.localBoundsMeters.max[0] - s.localBoundsMeters.min[0]) *
            (s.localBoundsMeters.max[1] - s.localBoundsMeters.min[1]) *
            (s.localBoundsMeters.max[2] - s.localBoundsMeters.min[2]);
          total += Math.max(0, vol) * s.densityKgPerM3;
        }
        return total;
      },
    });
    ctx.provide(PhysicsService, engine.service);
    return ctx.schedule({
      id: 'physics.rigid-step',
      phase: 'physics',
      order: 10,
      budgetMs: 3,
      run(step) {
        engine.step(step.simTick);
      },
    });
  },
};
