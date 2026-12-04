import type { ModuleDef } from '../contracts/kernel.ts';
import { EntityTagChangeStreamService } from '../contracts/services/change-stream.ts';
import { EntityQueryService } from '../contracts/services/entity-query.ts';
import { WorldEntityViewService } from '../contracts/services/world-entities.ts';
import { createEntityTagChangeStreamService } from './internal/change-stream.ts';
import { connectQueryPanel } from './internal/panel.ts';
import { createEntitySearch } from './internal/search.ts';

export const module: ModuleDef = {
  id: 'query',
  requires: [WorldEntityViewService],
  provides: [EntityQueryService, EntityTagChangeStreamService],
  capabilities: ['QS-02', 'QS-04'],
  deterministic: false,
  install(ctx) {
    const search = createEntitySearch(ctx.use(WorldEntityViewService));
    ctx.provide(EntityQueryService, { ...search, mount: host => connectQueryPanel(search, host) });
    ctx.provide(EntityTagChangeStreamService, createEntityTagChangeStreamService());
  },
};
