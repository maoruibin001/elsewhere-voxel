import type { ModuleDef } from './src/contracts/kernel.ts';
import { PresenterService, type ConstructionHandle } from './src/contracts/services/presenter.ts';

export function createPrairieConstructionClock() {
  let waiting: { handle: ConstructionHandle; resolve(admit: boolean): void } | undefined;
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
      ctx.schedule({ id: 'prairie-construction-host.admit', phase: 'admit', run() {
        if (!waiting) return;
        const { handle } = waiting;
        if (handle.phase === 'cancelled') settle(false);
        else if (handle.beginAdmission()) settle(true);
      } });
      return () => {
        disposed = true;
        settle(false);
      };
    },
  };

  function waitForAdmission(handle: ConstructionHandle): Promise<boolean> {
    if (disposed) return Promise.resolve(false);
    if (waiting) throw new Error('Only one construction can await admission');
    return new Promise(resolve => { waiting = { handle, resolve }; });
  }

  return { module, waitForAdmission };
}
