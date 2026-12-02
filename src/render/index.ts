import type { ModuleDef } from '../contracts/kernel.ts';
import {
  ChunkSurfaceAdmissionService, ChunkSurfaceService, ConstructionCaptureGeometryService, ConstructionPreviewRenderService,
} from '../contracts/services/render.ts';
import { createChunkSurfaceAdmission } from './internal/chunk-surface-admission.ts';
import { createChunkSurfaceService } from './internal/chunk-surface-service.ts';
import { createConstructionCaptureGeometry } from './internal/construction-capture-geometry.ts';
import { createConstructionPreviewRenderer } from './internal/construction-preview.ts';

export const module: ModuleDef = {
  id: 'render',
  provides: [ChunkSurfaceService, ChunkSurfaceAdmissionService, ConstructionPreviewRenderService, ConstructionCaptureGeometryService],
  install(ctx) {
    ctx.provide(ChunkSurfaceService, createChunkSurfaceService(ctx.workers));
    ctx.provide(ChunkSurfaceAdmissionService, { create: createChunkSurfaceAdmission });
    ctx.provide(ConstructionPreviewRenderService, { create: createConstructionPreviewRenderer });
    ctx.provide(ConstructionCaptureGeometryService, { create: createConstructionCaptureGeometry });
  },
};
