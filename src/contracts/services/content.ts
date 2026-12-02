import { defineService } from '../kernel.ts';

export interface HouseAppearance {
  readonly floors: 1 | 2;
  readonly doorColor: string;
}

export interface HouseRecipeRef {
  readonly name: string;
  readonly revision: number;
}

export interface HouseRecipe extends HouseRecipeRef {
  readonly schemaVersion: 1;
  readonly appearance: HouseAppearance;
  readonly parent?: HouseRecipeRef;
}

export type HouseRecipeWrite =
  | { readonly ok: true; readonly recipe: HouseRecipe }
  | {
      readonly ok: false;
      readonly reason: 'INVALID_NAME' | 'INVALID_APPEARANCE' | 'INVALID_REVISION' | 'NOT_FOUND' | 'CONFLICT';
      readonly message: string;
    };

export interface RecipeRegistry {
  list(): Promise<readonly HouseRecipe[]>;
  read(ref: HouseRecipeRef): Promise<HouseRecipe | null>;
  save(name: string, appearance: HouseAppearance, expectedRevision: number): Promise<HouseRecipeWrite>;
  copy(source: HouseRecipeRef, name: string): Promise<HouseRecipeWrite>;
}

export const RecipeRegistry = defineService<RecipeRegistry>('recipe-registry@1');
