import type { ModuleDef } from '../contracts/kernel.ts';
import {
  AssetLibraryService, FullRecipeCatalogService, Materials, Recipes, StructuredLggCompilerService,
} from '../contracts/services/catalog.ts';
import { LggCompiler, RecipeRegistry, type LggCompileResult } from '../contracts/services/content.ts';
import { MaterialRegistry, SurfacePresets } from '../contracts/services/material.ts';
import { createAssetLibraryService } from './internal/asset-library.ts';
import { fullMaterialCatalog } from './internal/full-materials.ts';
import { fullRecipeCatalog, townRecipes } from './internal/full-recipes.ts';
import type { GridLggJob } from './internal/grid-lgg-worker.ts';
import { createMaterialRegistry } from './internal/material-registry.ts';
import { createRecipeLibrary } from './internal/recipe-library.ts';
import { structuredLggCompiler } from './internal/structured-lgg.ts';
import { surfacePresets } from './internal/surface-presets.ts';

export const module: ModuleDef = {
  id: 'content',
  provides: [
    RecipeRegistry, LggCompiler, MaterialRegistry,
    StructuredLggCompilerService, FullRecipeCatalogService, AssetLibraryService,
  ],
  capabilities: ['BL-03', 'BL-05', 'BL-06', 'BL-07', 'BL-09', 'BL-10', 'TX-05'],
  deterministic: true,

  install(ctx) {
    for (const preset of surfacePresets) ctx.extend(SurfacePresets, preset.id + '@' + preset.revision, preset);
    for (const mat of fullMaterialCatalog) ctx.extend(Materials, mat.id, mat);
    for (const rec of townRecipes) ctx.extend(Recipes, rec.recipeId, rec);

    const catalog = ctx.registry(SurfacePresets);
    ctx.provide(MaterialRegistry, createMaterialRegistry(() => catalog.list()));
    ctx.provide(RecipeRegistry, createRecipeLibrary());
    ctx.provide(StructuredLggCompilerService, structuredLggCompiler);
    ctx.provide(FullRecipeCatalogService, fullRecipeCatalog);
    ctx.provide(AssetLibraryService, createAssetLibraryService());
    ctx.provide(LggCompiler, {
      async compile(plan, modules, { worldRevision, allowedMaterials }) {
        const payload: GridLggJob = structuredClone([plan, modules, { worldRevision, allowedMaterials: new Set(allowedMaterials) }]);
        const script = new URL('/src/content/internal/grid-lgg-worker.js', import.meta.url);
        return ctx.workers.submit<GridLggJob, LggCompileResult>({ script, payload });
      },
    });
  },
};
