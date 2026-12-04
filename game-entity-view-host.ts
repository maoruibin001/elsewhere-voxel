import type { ModuleDef } from './src/contracts/kernel.ts';
import { WorldEntityViewPublisher, type PreparedWorldEntityView, type WorldEntityViewSource } from './src/contracts/services/world-entities.ts';

interface Publication {
  readonly prepared: PreparedWorldEntityView;
  current(): boolean;
  published(): void;
}

export function createPrairieEntityViewHost() {
  let publisher: WorldEntityViewPublisher | undefined;
  let pending: Publication | undefined;
  const module: ModuleDef = {
    id: 'prairie-entity-view-host',
    requires: [WorldEntityViewPublisher],
    install(ctx) {
      const service = ctx.use(WorldEntityViewPublisher);
      publisher = service;
      ctx.schedule({ id: 'prairie-entity-view-host.admit', phase: 'admit', run({ simTick }) {
        if (!pending) return;
        const ready = pending;
        pending = undefined;
        if (!ready.current() || !service.publish(ready.prepared, simTick)) return;
        queueMicrotask(() => { if (ready.current()) ready.published(); });
      } });
      return () => {
        publisher = undefined;
        pending = undefined;
        service.clear();
      };
    },
  };

  function publishAfterPrepare(source: WorldEntityViewSource, current: Publication['current'], published: Publication['published']) {
    const result = publisher?.prepare(source);
    if (result?.ok) pending = { prepared: result.prepared, current, published };
    return result;
  }

  return { module, publishAfterPrepare };
}
