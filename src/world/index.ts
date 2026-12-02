import type { ModuleDef } from '../contracts/kernel.ts';
import { ChunkPatchService } from '../contracts/services/chunk-patch.ts';
import { StoredStructureService } from '../contracts/services/stored-structures.ts';
import { createChunkPatchPublisher } from './internal/chunk-patch.ts';
import { storedStructures } from './internal/stored-structures.ts';

export const module: ModuleDef = {
  id: 'world',
  deterministic: true,
  provides: [ChunkPatchService, StoredStructureService],
  install(ctx) {
    ctx.provide(ChunkPatchService, { create: createChunkPatchPublisher });
    ctx.provide(StoredStructureService, storedStructures);
  },
};
