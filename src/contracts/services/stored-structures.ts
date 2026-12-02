import type { WorldPatch } from '../command.ts';
import { defineService } from '../kernel.ts';
import type { BrowserWorldState, CheckpointPlan, WorldStoreFailure } from './world.ts';

export type StructureLayerPreparation =
  | { readonly ok: true; readonly patch: WorldPatch | null }
  | WorldStoreFailure;

export interface StoredStructureService {
  /**
   * Prepares a version-locked durable placement from compiled solid world-cell boxes.
   * The caller submits the returned state through the existing authoritative store.
   */
  planAdd(state: BrowserWorldState, patch: WorldPatch): CheckpointPlan;
  /** Null delegates undo to the legacy house planner. Undo of a checkpoint restore has priority. */
  planUndo(state: BrowserWorldState): CheckpointPlan | null;
  /**
   * Rebuilds this snapshot's entire structure layer against an empty chunk publisher
   * at baseRevision. The host stages renderer/collider changes and removals separately.
   * Returns null for an empty layer.
   */
  projectPatch(state: BrowserWorldState, baseRevision: number): StructureLayerPreparation;
}

export const StoredStructureService = defineService<StoredStructureService>('stored-structures@1');
