import type { AssetRegistry } from '@forgeax/engine/assets-runtime';
import type { World } from '@forgeax/engine/ecs';
import type { Renderer } from '@forgeax/engine/render';
import type { AssetHandle, MeshAsset } from '@forgeax/engine/types';
import { defineService } from '../kernel.ts';
import type { ChunkKey, MaterialId, Vec3 } from '../world.ts';
import type { ChunkPatchSnapshot } from './chunk-patch.ts';

export const maxChunkSurfaceKeys = 1_792;

export interface ChunkSurfaceArtifact {
  readonly key: ChunkKey;
  readonly worldRevision: number;
  /** World-space translation for the mesh and collision boxes, in metres. */
  readonly originMeters: Vec3;
  /** Metres per local grid cell on each axis. */
  readonly voxelSize: Vec3;
  /** Packed local half-open boxes: minX, minY, minZ, maxX, maxY, maxZ. */
  readonly collisionRegions: Int32Array<ArrayBuffer>;
  /** Matches the material-slot order of the mesh. */
  readonly materialIds: readonly MaterialId[];
  /** CPU asset for admission. Missing or fully occluded chunks may have no mesh. */
  readonly mesh: MeshAsset | null;
}

export interface ChunkSurfaceService {
  /**
   * Cold preparation from one immutable snapshot, with the mesh and collision
   * derived from that version and results in requested key order. A missing chunk
   * yields an artifact with no mesh and no boxes. Duplicate keys and batches above
   * maxChunkSurfaceKeys are rejected. The host admits the resulting artifacts.
   */
  prepare(snapshot: ChunkPatchSnapshot, keys: readonly ChunkKey[]): Promise<readonly ChunkSurfaceArtifact[]>;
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
