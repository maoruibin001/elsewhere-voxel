import { defineService } from '../kernel.ts';
import type { WaterSourceChange, WaterSourceSeed, WaterTerrainChange, WaterWorldArchive, WaterWorldChange, WaterWorldConfig } from './water-world.ts';
import type { BrowserWorldState, CheckpointPlan, WorldStoreFailure } from './world.ts';

export type StoredWaterRegion = Pick<WaterWorldConfig, 'regionId' | 'seed' | 'originCellX' | 'originCellZ' |
  'width' | 'height' | 'metersPerCell' | 'metersPerHeightUnit'>;

/** Clears an authored projection override, supplying the real underlying cell on admission. */
export type StoredWaterTerrainEdit = WaterTerrainChange | { readonly cellX: number; readonly cellZ: number; readonly clear: true };

export interface StoredWaterEdit {
  readonly revision: number;
  readonly houseUndoDepth: number;
  /** Ordered changes are retained so undo can reconstruct the previous roster exactly. */
  readonly terrain: readonly StoredWaterTerrainEdit[];
  readonly sources: readonly WaterSourceChange[];
}

export interface StoredWaterState {
  readonly schemaVersion: 1;
  readonly region: StoredWaterRegion;
  readonly sources: readonly WaterSourceSeed[];
  readonly terrain: readonly WaterTerrainChange[];
  readonly edits: readonly StoredWaterEdit[];
}

export interface StoredWaterEditRequest {
  readonly expectedRevision: number;
  readonly region: StoredWaterRegion;
  readonly sources?: readonly WaterSourceChange[];
  readonly terrain?: readonly StoredWaterTerrainEdit[];
}

/** Retained solver endpoints stored separately from the authoritative edit episode and its per-tick hashes. */
export interface StoredWaterEpisodeCompanion {
  readonly schemaVersion: 1;
  readonly episodeId: string;
  readonly candidateId: string;
  readonly firstTick: number;
  readonly endTick: number;
  readonly initial: WaterWorldArchive | null;
  readonly final: WaterWorldArchive | null;
}

export interface StoredWaterService {
  planEdit(state: BrowserWorldState, request: StoredWaterEditRequest): CheckpointPlan;
  /** Returns null while another world edit has undo priority. Residual water remains in the solver. */
  planUndo(state: BrowserWorldState): CheckpointPlan | null;
  /** Cold region delta for one normal commit or undo. The base reader resolves removed overrides. */
  projectDelta(before: BrowserWorldState, after: BrowserWorldState, fieldRevision: number,
    readBaseColumn: (cellX: number, cellZ: number) => WaterTerrainChange | null):
    { readonly ok: true; readonly change: WaterWorldChange | null } | WorldStoreFailure;
}

export const StoredWaterService = defineService<StoredWaterService>('stored-water@1');
