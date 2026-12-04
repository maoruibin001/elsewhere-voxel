import { defineService } from '../kernel.ts';
import type { Vec3 } from '../world.ts';

export interface WeatherState {
  /** Rain intensity in [0, 1]. Rain at or above 0.65 suppresses burning cells. */
  readonly rainRate: number;
  /** Wind speed in [0, 50]. Yaw is in [-360, 360], with 0° toward +X and 90° toward +Z. */
  readonly windSpeedMetersPerSecond: number;
  readonly windYawDegrees: number;
}

export interface FireSource {
  readonly id: string;
  readonly originMeters: Vec3;
  /** Radius in [1, 100] metres. */
  readonly radiusMeters: number;
  /** Depth in [0.05, 15] metres. */
  readonly depthMeters: number;
  /** Propagation speed in [0.05, 50] metres per second. */
  readonly speedMetersPerSecond: number;
}

export interface FireTerrainSeed {
  /** 25×25 X-fastest samples, 312 at the origin and spacing radiusMeters / 12. */
  readonly groundMeters: Float64Array;
  /** 1 indicates a terrain sample, 0 means absent. Runtime preparation copies both arrays. */
  readonly present: Uint8Array;
}

export type FireSourceChange =
  | { readonly kind: 'set'; readonly source: FireSource; readonly terrain: FireTerrainSeed }
  | { readonly kind: 'remove'; readonly id: string }
  | { readonly kind: 'terrain'; readonly id: string; readonly terrain: FireTerrainSeed };

export interface FireWeatherChange {
  readonly expectedRevision: number;
  /** A confirmed world revision. An empty batch synchronizes an unrelated world publication. */
  readonly worldRevision: number;
  readonly weather?: Partial<WeatherState>;
  /** Set starts a new source age. Terrain retains age. Missing removal or terrain targets fail. */
  readonly sources?: readonly FireSourceChange[];
}

export interface FireWeatherConfig {
  readonly worldRevision: number;
  readonly weather?: Partial<WeatherState>;
  /** At most 32 unique sources. Seeds are derived from the admitted terrain. */
  readonly sources?: readonly { readonly source: FireSource; readonly terrain: FireTerrainSeed }[];
  /** World-space surface height from this tick's solved water field. Return -Infinity for a dry column. */
  readonly readWaterSurface: (xMeters: number, zMeters: number) => number;
}

/** Runtime ages at a completed step, restored with the matching durable source list, weather and water state. */
export interface FireWeatherArchive {
  readonly schemaVersion: 1;
  readonly worldRevision: number;
  readonly localTick: number;
  readonly ages: readonly { readonly id: string; readonly ageTicks: number }[];
}

export interface FireWeatherReadback {
  /** Solver-local tick. The kernel's fixed admit tick is supplied separately to publish. */
  readonly simTick: number;
  readonly worldRevision: number;
  readonly weather: WeatherState;
  readonly sources: readonly {
    readonly id: string;
    readonly ageTicks: number;
    readonly burningCells: number;
    readonly waterCoveredCells: number;
    readonly seedHasTerrain: boolean;
  }[];
}

export interface FireSourceSample {
  simTick: number;
  worldRevision: number;
  xMeters: number;
  zMeters: number;
  groundMeters: number;
  present: boolean;
  burning: boolean;
  waterCovered: boolean;
}

export interface FireWeatherPointSample {
  simTick: number;
  worldRevision: number;
  rainRate: number;
  windSpeedMetersPerSecond: number;
  windYawDegrees: number;
  waterDepthMeters: number;
  burning: boolean;
}

/** An opaque candidate scoped to its preparing session. */
export interface FireWeatherPreparedChange { readonly worldRevision: number }

export type FireWeatherFailure = {
  readonly ok: false;
  readonly reason: 'invalid' | 'stale' | 'busy' | 'missing-source' | 'closed';
};

export interface FireWeatherSession {
  /** Cold validation and detached terrain preparation. Repeated source IDs in one batch fail. */
  prepare(change: FireWeatherChange): { readonly ok: true; readonly prepared: FireWeatherPreparedChange } | FireWeatherFailure;
  /** Queues only the confirmed projection during fixed admit. The next fixed sim step solves after water. */
  publish(prepared: FireWeatherPreparedChange, simTick: number): { readonly ok: true } | FireWeatherFailure;
  /** Cold detached summary, in source ID order. */
  read(): FireWeatherReadback | null;
  /** Source-local integer cell coordinates from 0 to 24. A rejection leaves the target untouched. */
  sampleSource(id: string, cellX: number, cellZ: number, out: FireSourceSample): boolean;
  /** World-space point, with water depth measured above its supplied Y. A rejection leaves the target untouched. */
  sampleAt(xMeters: number, yMeters: number, zMeters: number, out: FireWeatherPointSample): boolean;
  /** Returns null while a confirmed change awaits its first sim step or after close. */
  exportState(): FireWeatherArchive | null;
  close(): void;
}

export interface FireWeatherService {
  /** Opens the active slot's runtime session. Close it before replacing the scene or opening another session. */
  open(config: FireWeatherConfig, archive?: FireWeatherArchive): FireWeatherSession;
}

export const FireWeatherService = defineService<FireWeatherService>('fire-weather@1');
