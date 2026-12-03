import type { ModuleDef } from '../contracts/kernel.ts';
import { LggCompiler, RecipeRegistry, type LggCompileResult } from '../contracts/services/content.ts';
import { MaterialRegistry, SurfacePresets } from '../contracts/services/material.ts';
import type { GridLggJob } from './internal/grid-lgg-worker.ts';
import { createRecipeLibrary } from './internal/recipe-library.ts';
import { createMaterialRegistry } from './internal/material-registry.ts';
import { surfacePresets } from './internal/surface-presets.ts';

export const module: ModuleDef = {
  id: 'content',
  provides: [RecipeRegistry, LggCompiler, MaterialRegistry],
  capabilities: ['TX-05', 'BL-03', 'BL-10'],
  deterministic: true,

  install(ctx) {
    for (const preset of surfacePresets) ctx.extend(SurfacePresets, preset.id + '@' + preset.revision, preset);
    const catalog = ctx.registry(SurfacePresets);
    ctx.provide(MaterialRegistry, createMaterialRegistry(() => catalog.list()));
    ctx.provide(RecipeRegistry, createRecipeLibrary());
    ctx.provide(LggCompiler, {
      async compile(plan, modules, { worldRevision, allowedMaterials }) {
        // A pooled job may wait before dispatch. Snapshot the request at admission.
        const payload: GridLggJob = structuredClone([plan, modules, { worldRevision, allowedMaterials: new Set(allowedMaterials) }]);
        const script = new URL('/src/content/internal/grid-lgg-worker.js', import.meta.url);
        return ctx.workers.submit<GridLggJob, LggCompileResult>({ script, payload });
      },
    });
  },
};
