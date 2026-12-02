import type { ModuleDef } from './src/contracts/kernel.ts';
import { PresenterService, type ConstructionHandle } from './src/contracts/services/presenter.ts';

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

  return { module, waitForAdmission };
}
