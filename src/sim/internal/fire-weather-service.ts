import type { ModuleContext } from '../../contracts/kernel.ts';
import { FireWeatherService } from '../../contracts/services/fire-weather.ts';
import { createFireWeatherField } from './fire-weather.ts';

const fireStepBudgetMs = 5;

export function installFireWeatherService(ctx: ModuleContext) {
  let active: ReturnType<typeof createFireWeatherField> | undefined;
  let admittedTick = -1;
  let disposed = false;

  ctx.provide(FireWeatherService, {
    open(config, archive) {
      if (disposed || active) throw new Error('Fire/weather session is closed or already open');
      const field = createFireWeatherField(config, archive, () => admittedTick, () => { active = undefined; });
      active = field;
      const { step: _step, ...session } = field;
      return session;
    },
  });
  // Both legacy and current water fields step at order 0; fire sees their completed columns.
  ctx.schedule({ id: 'sim.fire-weather', phase: 'sim', order: 1, budgetMs: fireStepBudgetMs, /** @hot */
    run() { active?.step(); },
  });
  ctx.schedule({ id: 'sim.fire-weather-admit', phase: 'admit', order: Number.MIN_SAFE_INTEGER, /** @hot */
    run(step) { admittedTick = step.simTick; },
  });
  ctx.schedule({ id: 'sim.fire-weather-admit-close', phase: 'post', order: Number.MIN_SAFE_INTEGER, /** @hot */
    run() { admittedTick = -1; },
  });
  return () => { disposed = true; active?.close(); };
}
