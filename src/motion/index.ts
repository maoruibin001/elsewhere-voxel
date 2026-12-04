import { AutonomousMotionService } from '../contracts/autonomous-motion.ts';
import type { ModuleDef } from '../contracts/kernel.ts';
import { createAutonomousMotionEngine } from './internal/engine.ts';

export const module: ModuleDef = {
  id: 'motion',
  deterministic: true,
  provides: [AutonomousMotionService],
  install(ctx) {
    const engine = createAutonomousMotionEngine();
    ctx.provide(AutonomousMotionService, engine.service);
    return ctx.schedule({
      id: 'motion.fixed-step',
      phase: 'physics-pre',
      order: 20,
      budgetMs: 2,
      run(step) {
        engine.step(step.simTick);
      },
    });
  },
};
