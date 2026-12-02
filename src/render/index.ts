import type { ModuleDef } from '../contracts/kernel.ts';
import { ChunkSurfaceService } from '../contracts/services/render.ts';
import { createChunkSurfaceService } from './internal/chunk-surface-service.ts';

export const module: ModuleDef = {
  id: 'render',
  provides: [ChunkSurfaceService],
  install(ctx) {
    ctx.provide(ChunkSurfaceService, createChunkSurfaceService(ctx.workers));
  },
};
