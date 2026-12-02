import type { ModuleDef } from '../contracts/kernel.ts';
import { ChunkPatchService } from '../contracts/services/chunk-patch.ts';
import { createChunkPatchPublisher } from './internal/chunk-patch.ts';

export const module: ModuleDef = {
  id: 'world',
  deterministic: true,
  provides: [ChunkPatchService],
  install(ctx) {
    ctx.provide(ChunkPatchService, { create: createChunkPatchPublisher });
  },
};
