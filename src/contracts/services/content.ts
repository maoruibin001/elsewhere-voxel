import type { ErrorCode, LggModule, LggPlan, WorldPatch } from '../command.ts';
import { defineService } from '../kernel.ts';
import type { Aabb, MaterialId } from '../world.ts';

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

/**
 * All plan, coarse-module and cutout bounds are XYZ world cell coordinates at 0.25 m
 * per cell for this explicitly selected format. Each axis uses an inclusive min and
 * exclusive max, both integers in [-32768, 32768]. Openings preserve existing cells.
 */
export type GridBoxLggDescription = {
  readonly kind: 'grid-box-v1';
  readonly materialId: MaterialId;
  /** Optional positive box inside the coarse module. It may touch a boundary and must leave some solid. */
  readonly cutout?: Readonly<Pick<Aabb, 'min' | 'max'>>;
};

export type GridBoxLggModule = Omit<LggModule, 'description'> & { readonly description: GridBoxLggDescription };

export interface LggCompileContext {
  /** Host-observed revision captured with the active material catalog. */
  readonly worldRevision: number;
  readonly allowedMaterials: ReadonlySet<MaterialId>;
}

export interface LggCompiledModuleRange {
  readonly moduleId: string;
  /** Index of the first op emitted by this module. */
  readonly firstOp: number;
  /** Positive number of consecutive ops emitted by this module. */
  readonly opCount: number;
}

export type LggCompileResult =
  | {
      readonly ok: true;
      readonly patch: WorldPatch;
      /** Same-compile module ownership, in emission order, covering every op exactly once. */
      readonly moduleRanges?: readonly LggCompiledModuleRange[];
    }
  | { readonly ok: false; readonly code: Extract<ErrorCode, 'INVALID_INPUT' | 'RESOURCE_LIMIT'>;
    readonly path: string; readonly message: string };

export interface LggCompiler {
  /**
   * Validates a grid-box-v1 plan and produces compressed solid fills without publishing
   * a world edit. Unknown descriptions fail with INVALID_INPUT. Callers with metre-space
   * plans must explicitly convert them before choosing this format.
   * The compile limits are 64 modules, 256 fill boxes, 256 touched chunks and
   * 1,048,576 written cells. World admission may impose tighter limits.
   */
  compile(plan: LggPlan, modules: readonly LggModule[], context: LggCompileContext): Promise<LggCompileResult>;
}

export const LggCompiler = defineService<LggCompiler>('lgg-compiler@1');
