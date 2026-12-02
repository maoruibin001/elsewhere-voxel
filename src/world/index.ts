import type { ModuleDef } from '../contracts/kernel.ts';
import { ChunkPatchService } from '../contracts/services/chunk-patch.ts';
import { StoredStructureService } from '../contracts/services/stored-structures.ts';
import { WorldEntityViewPublisher, WorldEntityViewService } from '../contracts/services/world-entities.ts';
import { createChunkPatchPublisher } from './internal/chunk-patch.ts';
import { storedStructures } from './internal/stored-structures.ts';
import { createWorldEntityView } from './internal/world-entity-view.ts';

export const module: ModuleDef = {
  id: 'world',
  deterministic: true,
  provides: [ChunkPatchService, StoredStructureService, WorldEntityViewService, WorldEntityViewPublisher],
  install(ctx) {
    ctx.provide(ChunkPatchService, { create: createChunkPatchPublisher });
    ctx.provide(StoredStructureService, storedStructures);
    const { reader, publisher } = createWorldEntityView();
    ctx.provide(WorldEntityViewService, reader);
    ctx.provide(WorldEntityViewPublisher, publisher);
    return () => publisher.clear();
  },
};
