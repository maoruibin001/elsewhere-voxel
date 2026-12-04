import type { LggPlan, WorldPatch } from '../command.ts';
import { defineService } from '../kernel.ts';
import type { Aabb, ChunkKey, MaterialId, Vec3 } from '../world.ts';
import type { ChunkPatchSnapshot } from './chunk-patch.ts';
import type { LggCompiler } from './content.ts';
import type { LevelCatalogEntry } from './levels.ts';
import type { ModelStructureResult } from './planner.ts';
import type {
  BrowserWorldState, CheckpointPlan, StoredStructure, StoredStructurePose, StoredStructureScaleFactor, WorldStoreFailure,
} from './world.ts';

export type StructureLayerPreparation =
  | { readonly ok: true; readonly patch: WorldPatch | null }
  | WorldStoreFailure;

/** Fixed, authored aircraft route. Distances are world metres, duration is fixed ticks. */
export const aircraftAltitudeMeters = 5;
export const aircraftOrbitRadiusMeters = 3;
export const aircraftOrbitPeriodTicks = 360;

/** A conservative envelope for all rotations and positions around the authored circular route. */
export function aircraftCorridorBounds(initialBounds: Aabb): Aabb {
  const centerX = (initialBounds.min[0] + initialBounds.max[0]) / 2 - aircraftOrbitRadiusMeters;
  const centerZ = (initialBounds.min[2] + initialBounds.max[2]) / 2;
  const clearance = aircraftOrbitRadiusMeters + Math.hypot(
    (initialBounds.max[0] - initialBounds.min[0]) / 2,
    (initialBounds.max[2] - initialBounds.min[2]) / 2,
  );
  return { min: [centerX - clearance, initialBounds.min[1], centerZ - clearance],
    max: [centerX + clearance, initialBounds.max[1], centerZ + clearance] };
}

export interface ModelStructureAnchor {
  /** World-space position in metres. The prairie anchors omitted y at ground height. */
  readonly x: number;
  readonly y?: number;
  readonly z: number;
}

export interface ModelStructurePlacementContext {
  readonly compiler: LggCompiler;
  readonly allowedMaterials: ReadonlySet<MaterialId>;
  /** Conservative bounds of the player's live collider, in world-space metres. */
  readonly playerBoundsMeters: Aabb;
  /** Quarter-turn yaw around +Y so the front (+Z) of the creation faces the player. */
  readonly yawQuarter?: 0 | 1 | 2 | 3;
  /** Forward look unit vector [fx, fz] for candidate spot search when primary anchor is blocked. */
  readonly lookForwardXZ?: readonly [number, number];
  /** Player origin [x, y, z] in metres for candidate spot search. */
  readonly playerOriginMeters?: Vec3;
  /** World-space AABBs of existing obstacles (houses, trees, structures, dynamic props) to avoid. */
  readonly obstaclesMeters?: readonly Aabb[];
  /** Valid world horizontal/vertical bounds in metres. */
  readonly worldBoundsMeters?: Aabb;
  /** Optional ground height query in metres; returns null when out of bounds or unsupported. */
  readonly sampleGroundHeight?: (xMeters: number, zMeters: number) => number | null;
}

export interface ModelStructurePreviewModule {
  readonly moduleId: string;
  /** Disjoint solid boxes in anchor-relative, half-open quarter-metre cells. */
  readonly occupiedLocalCells: readonly Aabb[];
}

export interface ModelStructurePreview {
  /** One canonical snapped anchor in metres for the placement and preview. */
  readonly anchorMeters: Vec3;
  /** Presentation plan with anchor-relative integer bounds. */
  readonly plan: LggPlan;
  /** Frozen boxes from the same compiled patch, listed in plan declaration order. */
  readonly modules: readonly ModelStructurePreviewModule[];
  /** Module IDs whose interpenetrating solid bounds were deterministically trimmed/carved in the same request. */
  readonly reconciledModuleIds?: readonly string[];
}

export type ModelStructurePlacementPlan =
  | (Extract<CheckpointPlan, { ok: true }> & {
      /** Available when the compiler supplies same-compile module ownership. */
      readonly preview?: ModelStructurePreview;
    })
  | WorldStoreFailure;

export type StoredStructureEditCandidate = {
  readonly ok: true;
  readonly expectedRevision: number;
  readonly before: StoredStructure;
} & (
  | { readonly kind: 'delete'; readonly after: null }
  | {
      readonly kind: 'pose';
      readonly after: StoredStructure;
      readonly quarterTurns: -1 | 0 | 1;
      readonly pivotBeforeCells: Vec3;
      readonly pivotAfterCells: Vec3;
    }
);

export interface StoredStructureRename {
  readonly expectedRevision: number;
  readonly structureId: StoredStructure['id'];
  /** A trimmed display name, 1–80 Unicode code points. */
  readonly name: string;
}

export interface StoredStructureScale {
  readonly expectedRevision: number;
  readonly structureId: StoredStructure['id'];
  readonly factor: StoredStructureScaleFactor;
  /** Actual live player capsule bounds, in metres, captured for the plan. */
  readonly playerBoundsMeters: Aabb;
}

export type StructureEditSelection = { readonly kind: 'exact'; readonly id: string }
  | { readonly kind: 'matches'; readonly ids: readonly string[] };

export type StructureEditDestination = { readonly kind: 'absolute'; readonly positionMeters: Vec3 } | {
  readonly kind: 'view-side';
  readonly anchorMeters: Vec3;
  readonly side: 'left' | 'right';
  readonly distanceMeters: number;
  /** Captured horizontal camera-right vector, in X/Z order. */
  readonly viewRightXZ: readonly [number, number];
};

export type StructureEditRequest = {
  readonly expectedRevision: number;
  readonly selection: StructureEditSelection;
} & ({ readonly kind: 'delete' } | {
  readonly kind: 'pose';
  readonly quarterTurns: -1 | 0 | 1;
  readonly destination?: StructureEditDestination;
  readonly playerBoundsMeters: Aabb;
});

export type StructureEditPreparation = Extract<CheckpointPlan, { ok: true }> |
  (WorldStoreFailure & { readonly candidates?: readonly StoredStructure['id'][] });

export interface StructureEditService {
  /** Binds a trusted selection, prepares a durable plan and leaves confirmation and fixed admission to the host. */
  prepare(state: BrowserWorldState, request: StructureEditRequest): StructureEditPreparation;
}

export const StructureEditService = defineService<StructureEditService>('structure-edit@1');

export type PreparedStructureLayer =
  | {
      readonly ok: true;
      /** Null when the effective structure layer has no changes. Clearing produces a real empty snapshot. */
      readonly snapshot: ChunkPatchSnapshot | null;
      /** Cells or materials changed, including removed chunks. Canonical key order. */
      readonly changedChunkKeys: readonly ChunkKey[];
      /** Changed keys and their occupied before/after face neighbours. Canonical key order. */
      readonly surfaceKeys: readonly ChunkKey[];
    }
  | WorldStoreFailure;

export interface StoredStructureService {
  /** Prepares terrain and spawn for a fresh empty revision-zero snapshot. The legacy default slot may omit this base. */
  prepareLevelInitialState(initial: BrowserWorldState, level: LevelCatalogEntry, patch: WorldPatch | null):
    { readonly ok: true; readonly state: BrowserWorldState } | WorldStoreFailure;
  /**
   * Prepares a version-locked durable placement from compiled solid world-cell boxes.
   * The caller submits the returned state through the existing authoritative store.
   */
  planAdd(state: BrowserWorldState, patch: WorldPatch): CheckpointPlan;
  /** Reads the stored pose, or a deterministic fallback for an older record. */
  readPose?(state: BrowserWorldState, structureId: StoredStructure['id']): StoredStructurePose | null;
  /** Validates a version-bound candidate from a trusted selection. The host verifies live clearance before committing. */
  planEdit?(state: BrowserWorldState, candidate: StoredStructureEditCandidate): CheckpointPlan;
  /** Prepares a metadata-only, version-bound rename of a trusted structure ID. */
  planRename?(state: BrowserWorldState, request: StoredStructureRename): CheckpointPlan;
  /** Uniform scaling about the saved pivot. Every new face must land on an integer world cell. */
  planScale?(state: BrowserWorldState, request: StoredStructureScale): CheckpointPlan;
  /** Null delegates undo to the legacy house planner. Undo of a checkpoint restore has priority. */
  planUndo(state: BrowserWorldState): CheckpointPlan | null;
  /**
   * Rebuilds this snapshot's level terrain followed by player structures against an empty chunk publisher
   * at baseRevision. The host stages renderer/collider changes and removals separately.
   * Returns null for an empty layer.
   */
  projectPatch(state: BrowserWorldState, baseRevision: number): StructureLayerPreparation;
  /** Translates anchor-relative quarter-metre cells once, compiles, and checks player clearance. */
  placeModelStructure(state: BrowserWorldState, result: ModelStructureResult, anchor: ModelStructureAnchor,
    context: ModelStructurePlacementContext): Promise<ModelStructurePlacementPlan>;
  /** Prepares a detached candidate. Without before, compares to an empty layer for scene startup. */
  prepareLayer(state: BrowserWorldState, before?: BrowserWorldState): PreparedStructureLayer;
}

export const StoredStructureService = defineService<StoredStructureService>('stored-structures@1');
