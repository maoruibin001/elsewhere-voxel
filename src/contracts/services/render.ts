import type { AssetRegistry } from '@forgeax/engine/assets-runtime';
import type { World } from '@forgeax/engine/ecs';
import type { Renderer } from '@forgeax/engine/render';
import type { AssetHandle, MeshAsset } from '@forgeax/engine/types';
import { defineService } from '../kernel.ts';
import type { Aabb, ChunkKey, MaterialId, Ref, Vec3 } from '../world.ts';
import type { ChunkPatchSnapshot } from './chunk-patch.ts';
import type { ConstructionHandle } from './presenter.ts';

export const maxChunkSurfaceKeys = 1_792;

/** Owner within the snapshot's world. The host supplies worldId when it binds a draw. */
export type ChunkSurfaceRef = Pick<Ref, 'entityId' | 'partId'>;

export interface ChunkSurfaceOwners {
  readonly owners: readonly ChunkSurfaceRef[];
  /** 32³ X-fastest labels. Zero means unnamed; other values index owners[label - 1]. Air uses zero. */
  readonly labels: Uint16Array<ArrayBuffer>;
}

export interface ChunkSurfaceOptions {
  /** Owner labels from the same snapshot and key. Return undefined where ownership is unavailable. */
  readOwners(key: ChunkKey): ChunkSurfaceOwners | undefined;
  /** A root includes its actual parts. Hidden or unknown targets require no independent slot. */
  readonly independentTargets: readonly ChunkSurfaceRef[];
}

export interface ChunkSurfaceDrawBinding {
  /** Draw index in the prepared native mesh, after occluded faces are removed. */
  readonly drawItemIndex: number;
  /** Index into the mesh material slots and the artifact's materialIds. */
  readonly slot: number;
  readonly ref: ChunkSurfaceRef;
  /** True for a dedicated editable slot. Shared base slots are suitable for capture bindings. */
  readonly independent: boolean;
}

export interface ChunkSurfaceArtifact {
  readonly key: ChunkKey;
  readonly worldRevision: number;
  /** World-space translation for the mesh and collision boxes, in metres. */
  readonly originMeters: Vec3;
  /** Metres per local grid cell on each axis. */
  readonly voxelSize: Vec3;
  /** Packed local half-open boxes: minX, minY, minZ, maxX, maxY, maxZ. */
  readonly collisionRegions: Int32Array<ArrayBuffer>;
  /** Base material IDs in mesh slot order. Multiple independent slots can use the same base material. */
  readonly materialIds: readonly MaterialId[];
  /** CPU asset for admission. Ownership-aware meshes use unique native slot names and source keys for slot identity. */
  readonly mesh: MeshAsset | null;
  /** Actual emitted draws with known owners. Omitted by an ordinary preparation without ownership. */
  readonly drawBindings?: readonly ChunkSurfaceDrawBinding[];
}

export interface ChunkSurfaceService {
  /**
   * Cold preparation from one immutable snapshot, with the mesh and collision
   * derived from that version and results in requested key order. A missing chunk
   * yields an artifact with no mesh and no boxes. Duplicate keys and batches above
   * maxChunkSurfaceKeys are rejected. Owner labels affect visible draw and slot
   * grouping. Collision and occlusion continue to use the snapshot's occupancy.
   */
  prepare(snapshot: ChunkPatchSnapshot, keys: readonly ChunkKey[], options?: ChunkSurfaceOptions): Promise<readonly ChunkSurfaceArtifact[]>;
}

export const ChunkSurfaceService = defineService<ChunkSurfaceService>('chunk-surface@1');

/** Capabilities borrowed from one active fixed-SDK scene. */
export interface ChunkSurfaceAdmissionHost {
  readonly world: World;
  readonly renderer: Pick<Renderer,
    | 'prepareDynamicGeometryCandidates'
    | 'prepareDynamicGeometryPipelines'
    | 'acceptDynamicGeometryCandidates'
    | 'cancelDynamicGeometry'
    | 'retireDynamicGeometry'
    | 'retireSupersededDynamicGeometry'
    | 'dynamicGeometryReceipt'>;
  readonly assets: Pick<AssetRegistry, 'create' | 'release'>;
  resolveMaterial(id: MaterialId): AssetHandle<'material'>;
  /** Resolves after normal fixed-step SDK sync has created all the requested native bodies. */
  waitForPhysicsBodies(entities: readonly number[]): Promise<void>;
}

export interface ChunkSurfaceAdmissionReceipt {
  readonly key: ChunkKey;
  readonly sourceKey: string;
  /** Native publication's body entity in the borrowed scene. */
  readonly entity: number;
  /** Visible entity for capture bindings. Absent for removal or a fully occluded mesh. */
  readonly visualEntity?: number;
  /** SDK FixedTime tick, separate from the kernel's logical simTick. */
  readonly fixedStep: number;
  readonly candidateId: string;
}

export type ChunkSurfaceAdmissionState =
  | { readonly status: 'prepared' | 'queued' | 'cancelled'; readonly revision: number }
  | {
      readonly status: 'native-ready';
      readonly revision: number;
      /** Actual native publications, including clears of previously occupied chunks. */
      readonly chunks: readonly ChunkSurfaceAdmissionReceipt[];
    }
  | {
      readonly status: 'rejected';
      readonly revision: number;
      readonly error: Error;
      readonly recovery: 'old-state-retained' | 'rebuild-required';
    };

export interface StagedChunkSurfaceAdmission {
  /** Call once from the host's synchronous fixed admit phase. */
  enqueue(): void;
  /** Native readiness requires matching SDK publication receipts. The renderer observes frames separately. */
  inspect(): ChunkSurfaceAdmissionState;
  /** Discards staged resources before enqueue, while the old surfaces remain active. */
  cancel(): void;
  /** Releases superseded resources once native-ready and once the host's durable commit has succeeded. */
  finalize(): void;
}

export interface ChunkSurfaceAdmission {
  /**
   * Prepares one nonempty unique-key roster at a single revision, keeping the live
   * surfaces until paired admission. Failures release provisional resources.
   * A missing mesh and empty collision list clear a previously installed chunk.
   */
  stage(artifacts: readonly ChunkSurfaceArtifact[]): Promise<StagedChunkSurfaceAdmission>;
  /** Releases the session's resources when the host is replacing or closing its scene. */
  dispose(): void;
}

export interface ChunkSurfaceAdmissionService {
  create(host: ChunkSurfaceAdmissionHost): ChunkSurfaceAdmission;
}

export const ChunkSurfaceAdmissionService = defineService<ChunkSurfaceAdmissionService>('chunk-surface-admission@1');

export interface ConstructionPreviewHost {
  readonly world: World;
  readonly assets: Pick<AssetRegistry, 'create' | 'release'>;
}

export interface ConstructionPreviewLease {
  /** Supplies same-compile solid boxes in anchor-relative, half-open quarter-metre cells. */
  setModuleBoxes(moduleId: string, occupiedLocalCells: readonly Aabb[]): void;
  /** Reflects the live presenter view at render preparation. True means the contribution changed. */
  sync(): boolean;
  close(): void;
}

export interface ConstructionPreviewRenderer {
  /**
   * Opens one visual preview using the snapped world anchor in metres and the
   * presenter's anchor-relative integer bounds. Close the active lease before opening another.
   */
  open(view: Pick<ConstructionHandle, 'planId' | 'bounds' | 'modules' | 'phase' | 'tick'>,
    anchorMeters: Vec3): ConstructionPreviewLease;
  dispose(): void;
}

export interface ConstructionPreviewRenderService {
  create(host: ConstructionPreviewHost): ConstructionPreviewRenderer;
}

export const ConstructionPreviewRenderService =
  defineService<ConstructionPreviewRenderService>('construction-preview-render@1');

export interface ConstructionCaptureBinding {
  readonly visualEntity: number;
  readonly moduleId: string;
  /** Index in the original same-compile module box sequence. */
  readonly boxIndex: number;
}

export interface ConstructionCaptureGeometryLease extends ConstructionPreviewLease {
  /** Current visible boxes in module declaration order, then in original box order. */
  bindings(): readonly ConstructionCaptureBinding[];
}

export interface ConstructionCaptureGeometryRenderer {
  /** Opens a render-only, native geometry lease. Each module supplies its boxes once. */
  open(...args: Parameters<ConstructionPreviewRenderer['open']>): ConstructionCaptureGeometryLease;
  dispose(): void;
}

export interface ConstructionCaptureGeometryService {
  create(host: ConstructionPreviewHost): ConstructionCaptureGeometryRenderer;
}

export const ConstructionCaptureGeometryService =
  defineService<ConstructionCaptureGeometryService>('construction-capture-geometry@1');
