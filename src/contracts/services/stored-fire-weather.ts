import { defineService } from '../kernel.ts';
import type { FireSource, FireTerrainSeed, FireWeatherChange, FireWeatherConfig, WeatherState } from './fire-weather.ts';
import type { BrowserWorldState, CheckpointPlan, WorldStoreFailure } from './world.ts';

export interface StoredFireSource {
  readonly source: FireSource;
  /** Revision of the latest explicit set. A repeated same-ID set restarts the source age. */
  readonly generation: number;
}

export interface StoredFireWeatherSnapshot {
  readonly weather: WeatherState;
  /** Stable source ID order. Terrain and elapsed solver ages are derived separately. */
  readonly sources: readonly StoredFireSource[];
}

export interface StoredFireWeatherEdit {
  readonly revision: number;
  readonly houseUndoDepth: number;
  readonly before: StoredFireWeatherSnapshot | null;
}

export interface StoredFireWeatherState extends StoredFireWeatherSnapshot {
  readonly schemaVersion: 1;
  readonly edits: readonly StoredFireWeatherEdit[];
}

export type StoredFireSourceChange =
  | { readonly kind: 'set'; readonly source: FireSource }
  | { readonly kind: 'remove'; readonly id: string };

export interface StoredFireWeatherEditRequest {
  readonly expectedRevision: number;
  /** Merges explicitly supplied weather fields with the latest confirmed values. */
  readonly weather?: Partial<WeatherState>;
  /** Actual stable source IDs and positions resolved by the host. */
  readonly sources?: readonly StoredFireSourceChange[];
}

export type FireWeatherTerrainReader = (source: FireSource) => FireTerrainSeed | null;

export interface StoredFireWeatherService {
  /** Prepares one durable transaction. An unchanged weather-only request returns NO_CHANGE. */
  planEdit(state: BrowserWorldState, request: StoredFireWeatherEditRequest): CheckpointPlan;
  /** Returns null when another domain's edit has undo priority or this domain has no edit. */
  planUndo(state: BrowserWorldState): CheckpointPlan | null;
  /** Cold session seed for an initial or restored world, with terrain sampled from that same visible world. */
  projectConfig(state: BrowserWorldState, readTerrain: FireWeatherTerrainReader, readWaterSurface: FireWeatherConfig['readWaterSurface']):
    { readonly ok: true; readonly config: FireWeatherConfig } | WorldStoreFailure;
  /** Cold one-transaction delta for the running field. Dirty IDs resample surviving terrain without changing age. */
  projectDelta(before: BrowserWorldState, after: BrowserWorldState, fieldRevision: number,
    readTerrain: FireWeatherTerrainReader, dirtySourceIds?: readonly string[]):
      { readonly ok: true; readonly change: FireWeatherChange } | WorldStoreFailure;
}

export const StoredFireWeatherService = defineService<StoredFireWeatherService>('stored-fire-weather@1');
