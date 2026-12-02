import type { ModuleDef } from '../contracts/kernel.ts';
import { RecipeRegistry } from '../contracts/services/content.ts';
import { createRecipeLibrary } from './internal/recipe-library.ts';

export const module: ModuleDef = {
  id: 'content',
  provides: [RecipeRegistry],
  capabilities: ['TX-05'],
  deterministic: true,

  install(ctx) {
    ctx.provide(RecipeRegistry, createRecipeLibrary());
  },
};
