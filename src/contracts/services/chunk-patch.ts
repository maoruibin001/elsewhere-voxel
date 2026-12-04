import type { ChunkDiff, ErrorCode, WorldPatch } from '../command.ts';
import { defineService } from '../kernel.ts';
import type { ChunkKey, ChunkRecord, MaterialId } from '../world.ts';

export interface ChunkPatchInitialState {
  readonly worldRevision: number;
  readonly chunks?: readonly ChunkRecord[];
  readonly allowedMaterials: ReadonlySet<MaterialId>;
}

export interface ChunkPatchSnapshot {
  readonly worldRevision: number;
  /** Canonical key order. Enumerate only outside the fixed-step publication path. */
  chunkKeys(): readonly ChunkKey[];
  /** The caller receives its own cell buffer. */
  readChunk(key: ChunkKey): ChunkRecord | undefined;
}

declare const preparedChunkPatch: unique symbol;

/** The originating publisher accepts this handle once. It cannot be transferred between publishers. */
export interface PreparedChunkPatch {
  readonly [preparedChunkPatch]: true;
  readonly baseRevision: number;
  readonly nextRevision: number;
}

export interface ChunkPatchFailure {
  readonly ok: false;
  readonly code: Extract<ErrorCode, 'INVALID_INPUT' | 'RESOURCE_LIMIT' | 'CONFLICT' | 'PUBLISH_REJECTED'>;
  readonly message: string;
}

export type ChunkPatchPreparation =
  | { readonly ok: true; readonly prepared: PreparedChunkPatch }
  | ChunkPatchFailure;

export type ChunkPatchInspection =
  | {
      readonly ok: true;
      readonly snapshot: ChunkPatchSnapshot;
      /** Canonical key order. Includes removed chunks and excludes net no-ops. */
      readonly changedChunkKeys: readonly ChunkKey[];
    }
  | ChunkPatchFailure;

export type ChunkPatchCancellation = { readonly ok: true } | ChunkPatchFailure;

export type ChunkPatchPublication =
  | { readonly ok: true; readonly snapshot: ChunkPatchSnapshot; readonly chunkDiffs: readonly ChunkDiff[] }
  | ChunkPatchFailure;

export interface ChunkPatchPublisher {
  snapshot(): ChunkPatchSnapshot;
  /**
   * Cold path. Requires the observed world revision and the exact touched chunk roster.
   * Applies half-open integer fillBox operations in order, including null for air.
   * Bounds are [-32768, 32768], with up to 256 boxes, 256 chunks, and 1,048,576 cell
   * writes per patch. Overlaps count toward the write limit.
   */
  prepare(patch: WorldPatch): ChunkPatchPreparation;
  /**
   * Cold readback of a live candidate from this publisher at the current base revision.
   * A caller may prepare meshes or collision without consuming the handle.
   */
  inspectPrepared(prepared: PreparedChunkPatch): ChunkPatchInspection;
  /** Discards a live handle before publication. The published snapshot is unaffected. */
  cancel(prepared: PreparedChunkPatch): ChunkPatchCancellation;
  /**
   * Call once at the fixed-step publication boundary after any external admission.
   * Advances the world revision on success. Only changed chunks get the new revision.
   * Each diff palette decodes its own payload. Diff buffers are independent of the authoritative buffers.
   */
  publish(prepared: PreparedChunkPatch): ChunkPatchPublication;
}

export interface ChunkPatchService {
  create(initial: ChunkPatchInitialState): ChunkPatchPublisher;
}

export const ChunkPatchService = defineService<ChunkPatchService>('chunk-patch@1');
