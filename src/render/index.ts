import type { ModuleDef } from '../contracts/kernel.ts';
import { ChunkSurfaceAdmissionService, ChunkSurfaceService } from '../contracts/services/render.ts';
import { createChunkSurfaceAdmission } from './internal/chunk-surface-admission.ts';
import { createChunkSurfaceService } from './internal/chunk-surface-service.ts';

export const module: ModuleDef = {
  id: 'render',
  provides: [ChunkSurfaceService, ChunkSurfaceAdmissionService],
  install(ctx) {
    ctx.provide(ChunkSurfaceService, createChunkSurfaceService(ctx.workers));
    ctx.provide(ChunkSurfaceAdmissionService, { create: createChunkSurfaceAdmission });
  },
};
