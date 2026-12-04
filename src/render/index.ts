import type { ModuleDef } from '../contracts/kernel.ts';
import { EnvironmentRenderService } from '../contracts/services/environment.ts';
import { FireWeatherRenderService } from '../contracts/services/fire-weather-render.ts';
import { SceneReviewService } from '../contracts/services/scene-review.ts';
import { SurfaceRenderService } from '../contracts/services/surface-render.ts';
import { WaterSurfaceRenderService } from '../contracts/services/water-surface-render.ts';
import {
  ChunkSurfaceAdmissionService, ChunkSurfaceService, ConstructionCaptureGeometryService, ConstructionPreviewRenderService,
} from '../contracts/services/render.ts';
import { createChunkSurfaceAdmission } from './internal/chunk-surface-admission.ts';
import { createChunkSurfaceService } from './internal/chunk-surface-service.ts';
import { createConstructionCaptureGeometry } from './internal/construction-capture-geometry.ts';
import { createSceneReviewService } from './internal/scene-review.ts';
import { createConstructionPreviewRenderer } from './internal/construction-preview.ts';
import { environmentRender } from './internal/environment-render.ts';
import { fireWeatherRender } from './internal/fire-weather-render.ts';
import { surfaceRender } from './internal/surface-render.ts';
import { waterSurfaceRender } from './internal/water-surface-render.ts';

export const module: ModuleDef = {
  id: 'render',
  capabilities: ['FX-05', 'QS-06'],
  provides: [ChunkSurfaceService, ChunkSurfaceAdmissionService, ConstructionPreviewRenderService, ConstructionCaptureGeometryService,
    SceneReviewService, EnvironmentRenderService, WaterSurfaceRenderService, SurfaceRenderService, FireWeatherRenderService],
  install(ctx) {
    ctx.provide(ChunkSurfaceService, createChunkSurfaceService(ctx.workers));
    ctx.provide(ChunkSurfaceAdmissionService, { create: createChunkSurfaceAdmission });
    ctx.provide(ConstructionPreviewRenderService, { create: createConstructionPreviewRenderer });
    ctx.provide(ConstructionCaptureGeometryService, { create: createConstructionCaptureGeometry });
    ctx.provide(SceneReviewService, createSceneReviewService());
    ctx.provide(EnvironmentRenderService, environmentRender);
    ctx.provide(FireWeatherRenderService, fireWeatherRender);
    ctx.provide(WaterSurfaceRenderService, waterSurfaceRender);
    ctx.provide(SurfaceRenderService, surfaceRender);
  },
};
