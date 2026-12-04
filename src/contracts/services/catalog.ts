import type { ErrorCode, WorldPatch } from '../command.ts';
import { defineRegistry, defineService } from '../kernel.ts';
import type { LggCompiledModuleRange } from './content.ts';
import type { Aabb, JsonObject, MaterialId, PartId, Pose, SemanticClass, Vec3 } from '../world.ts';

export interface FullMaterialSpec {
  readonly id: MaterialId;
  readonly label: string;
  readonly baseColor: string;
  readonly roughness: number;
  readonly metallic: number;
  readonly semanticClass: SemanticClass;
  readonly densityKgPerM3: number;
  readonly flammable?: boolean;
}

export const Materials = defineRegistry<MaterialId, FullMaterialSpec>('materials@1');

export type StructuredLggNode =
  | {
      readonly kind: 'leaf';
      readonly id: string;
      readonly boundsCells: Aabb;
      readonly materialId: MaterialId;
      readonly cutoutCells?: Aabb;
      readonly semanticRole?: string;
    }
  | {
      readonly kind: 'group';
      readonly id: string;
      readonly offsetCells?: readonly [number, number, number];
      readonly children: readonly StructuredLggNode[];
    }
  | {
      readonly kind: 'define';
      readonly templateId: string;
      readonly body: StructuredLggNode;
    }
  | {
      readonly kind: 'use';
      readonly id: string;
      readonly templateId: string;
      readonly offsetCells?: readonly [number, number, number];
      readonly materialOverride?: MaterialId;
    }
  | {
      readonly kind: 'repeat';
      readonly id: string;
      readonly count: number;
      readonly stepCells?: readonly [number, number, number];
      readonly spanCells?: readonly [number, number, number];
      readonly body: StructuredLggNode;
    };

export interface CompiledLggMember {
  readonly memberPath: string;
  readonly moduleId: string;
  readonly boundsCells: Aabb;
  readonly materialId: MaterialId;
  readonly semanticRole: string;
}

export type StructuredLggCompileResult =
  | {
      readonly ok: true;
      readonly patch: WorldPatch;
      readonly moduleRanges: readonly LggCompiledModuleRange[];
      readonly members: readonly CompiledLggMember[];
    }
  | {
      readonly ok: false;
      readonly code: Extract<ErrorCode, 'INVALID_INPUT' | 'RESOURCE_LIMIT'>;
      readonly path: string;
      readonly message: string;
    };

/** Full LGG structural compiler (`BL-03`): leaf, group, define/use, repeat(count, step/span). */
export interface StructuredLggCompilerService {
  compileTree(
    planId: string,
    boundsCells: Aabb,
    modules: readonly { readonly moduleId: string; readonly boundsCells: Aabb; readonly dependsOn: readonly string[]; readonly root: StructuredLggNode }[],
    context: { readonly worldRevision: number; readonly allowedMaterials: ReadonlySet<MaterialId> },
  ): StructuredLggCompileResult;
}

export const StructuredLggCompilerService = defineService<StructuredLggCompilerService>('structured-lgg-compiler@1');

export interface TownRecipeDefinition {
  readonly recipeId: string;
  readonly category: 'architecture' | 'courtyard' | 'infrastructure' | 'prop' | 'physics';
  readonly title: string;
  readonly aliases: readonly string[];
  readonly defaultParams: JsonObject;
  readonly footprintCells: readonly [number, number, number];
  readonly requiresSupport: boolean;
}

export const Recipes = defineRegistry<string, TownRecipeDefinition>('recipes@1');

export interface RecipePlacementOptions {
  readonly recipeOrAlias: string;
  readonly params?: JsonObject;
  readonly originCells: readonly [number, number, number];
  readonly yawQuarter?: 0 | 1 | 2 | 3;
  readonly arrayCount?: number;
  readonly arrayStepCells?: readonly [number, number, number];
  readonly worldRevision: number;
  /** Returns true when ground or structure support exists across the footprint base. */
  readonly hasSupport?: (baseBoundsCells: Aabb) => boolean;
}

export type RecipePlacementResult =
  | {
      readonly ok: true;
      readonly recipeId: string;
      readonly patch: WorldPatch;
      readonly boundsCells: Aabb;
      readonly parts: readonly { readonly partId: PartId; readonly boundsCells: Aabb; readonly materialId: MaterialId }[];
      readonly doorwayCells?: Aabb;
    }
  | {
      readonly ok: false;
      readonly code: 'UNKNOWN_RECIPE' | 'INVALID_PARAMS' | 'UNSUPPORTED_PLACEMENT' | 'RESOURCE_LIMIT';
      readonly message: string;
    };

/** Full original recipe catalog & deterministic placement (`BL-05`). */
export interface FullRecipeCatalogService {
  listRecipes(): readonly TownRecipeDefinition[];
  resolveAlias(query: string): TownRecipeDefinition | null;
  compilePlacement(options: RecipePlacementOptions): RecipePlacementResult;
}

export const FullRecipeCatalogService = defineService<FullRecipeCatalogService>('full-recipe-catalog@1');

export interface AssetLibraryItem {
  readonly assetId: string;
  readonly title: string;
  readonly category: 'fountain' | 'pavilion' | 'lighting' | 'foliage' | 'mechanism' | 'fixture';
  readonly aliases: readonly string[];
  readonly boundsCells: Aabb;
  readonly mountSockets: readonly { readonly socketId: string; readonly localOffsetMeters: Vec3 }[];
}

export interface MountedAssetRecord {
  readonly instanceId: string;
  readonly assetId: string;
  readonly pose: Pose;
  readonly worldRevision: number;
  readonly attachedTo?: { readonly instanceId: string; readonly socketId: string };
}

/** Curated asset library (`BL-07`): browse, place with support check, socket mount, detach, and restore. */
export interface AssetLibraryService {
  listAssets(category?: AssetLibraryItem['category']): readonly AssetLibraryItem[];
  findAsset(idOrAlias: string): AssetLibraryItem | null;
  placeAsset(request: {
    readonly instanceId: string;
    readonly assetId: string;
    readonly pose: Pose;
    readonly worldRevision: number;
    readonly hasSupport: boolean;
    readonly attachTo?: { readonly instanceId: string; readonly socketId: string };
  }): { readonly ok: true; readonly record: MountedAssetRecord; readonly patch: WorldPatch } |
      { readonly ok: false; readonly code: 'NOT_FOUND' | 'UNSUPPORTED_SURFACE' | 'INVALID_SOCKET'; readonly message: string };
  exportSnapshot(): readonly MountedAssetRecord[];
  restoreSnapshot(records: readonly MountedAssetRecord[]): void;
}

export const AssetLibraryService = defineService<AssetLibraryService>('asset-library@1');
