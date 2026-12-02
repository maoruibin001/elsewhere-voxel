import type { ModuleDef } from '../contracts/kernel.ts';
import { LggCompiler, RecipeRegistry, type LggCompileResult } from '../contracts/services/content.ts';
import type { GridLggJob } from './internal/grid-lgg-worker.ts';
import { createRecipeLibrary } from './internal/recipe-library.ts';

export const module: ModuleDef = {
  id: 'content',
  provides: [RecipeRegistry, LggCompiler],
  capabilities: ['TX-05', 'BL-03'],
  deterministic: true,

  install(ctx) {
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
