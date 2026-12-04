import { defineService } from '../kernel.ts';
import type { Ref } from '../world.ts';
import type { MaterialRegistry, SurfaceAppearance, SurfaceEditPlan, SurfaceSelection } from './material.ts';
import type { BrowserWorldState, CheckpointPlan, WorldStoreFailure } from './world.ts';

export interface StoredSurfaceOverride {
  readonly ref: Ref;
  readonly appearance: SurfaceAppearance;
}

export interface StoredSurfaceEdit {
  readonly revision: number;
  readonly houseUndoDepth: number;
  readonly changes: readonly StoredSurfaceOverride[];
}

export interface StoredSurfaceState {
  readonly schemaVersion: 1;
  readonly edits: readonly StoredSurfaceEdit[];
}

export interface StoredSurfaceProjection {
  readonly worldId: string;
  readonly worldRevision: number;
  readonly entries: readonly StoredSurfaceOverride[];
  read(ref: Ref): SurfaceAppearance | null;
}

export interface StoredSurfaceService {
  /** Cold, detached plan from the host's current authorized selection and exact catalog versions. */
  planEdit(state: BrowserWorldState, plan: SurfaceEditPlan, selection: SurfaceSelection,
    catalog: Pick<MaterialRegistry, 'read'>): CheckpointPlan;
  /** Null when there is no eligible surface edit or another world edit has undo priority. */
  planUndo(state: BrowserWorldState): CheckpointPlan | null;
  /** Projects overrides onto current host-bound targets. Removed objects or parts stay dormant until their Ref is live again. */
  project(state: BrowserWorldState, worldId: string, liveRefs: readonly Ref[]):
    { readonly ok: true; readonly projection: StoredSurfaceProjection } | WorldStoreFailure;
}

export const StoredSurfaceService = defineService<StoredSurfaceService>('stored-surface@1');
