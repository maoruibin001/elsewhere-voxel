import { defineService } from '../kernel.ts';
import type { Vec3 } from '../world.ts';
import type { WaterRegionConfig, WaterSample, WaterStepAccounting } from './field.ts';

export interface WaterSourceSeed {
  readonly id: string;
  readonly cellX: number;
  readonly cellZ: number;
  readonly targetDepthUnits: number;
  readonly maxUnitsPerTick: number;
}

export interface WaterWorldConfig extends WaterRegionConfig {
  /** Absolute cell coordinates are obtained by flooring horizontal metres / metersPerCell. */
  readonly metersPerCell: number;
  readonly seed: number;
  readonly sources?: readonly WaterSourceSeed[];
}

export interface WaterTerrainChange {
  readonly cellX: number;
  readonly cellZ: number;
  readonly floorUnits: number;
  readonly blocked: boolean;
}

export type WaterSourceChange = { readonly kind: 'set'; readonly source: WaterSourceSeed } |
  { readonly kind: 'remove'; readonly id: string };

export interface WaterWorldChange {
  /** Last prepared region revision. The next confirmed world revision may skip unrelated edits. */
  readonly expectedRevision: number;
  readonly worldRevision: number;
  readonly terrain?: readonly WaterTerrainChange[];
  readonly sources?: readonly WaterSourceChange[];
}

export interface WaterPreparedChange { readonly worldRevision: number }

export type WaterWorldFailure = { readonly ok: false; readonly reason: 'invalid' | 'stale' | 'busy' | 'missing-source' | 'closed' };
export type WaterWorldResult = { readonly ok: true } | WaterWorldFailure;

export const waterDownhillPlusX = 1;
export const waterDownhillMinusX = 2;
export const waterDownhillPlusZ = 4;
export const waterDownhillMinusZ = 8;

export interface WaterColumnSample extends WaterSample {
  blocked: boolean;
  floorMeters: number;
  surfaceMeters: number;
  /** Local simulation tick when this column first became wet. A previously dry column returns -1. */
  firstWetTick: number;
  /** Bitmask of cardinal edges that carried real downhill water transfer on the last completed sim tick. */
  downhillFlowMask?: number;
}

export interface WaterImmersionSample extends WaterColumnSample {
  immersionMeters: number;
  immersionRatio: number;
  speedScale: number;
  contact: 'dry' | 'shallow' | 'submerged';
}

/** Versioned retained solver state. Arrays use X-fastest columns and ordered frontier edges. */
export interface WaterWorldArchive {
  readonly schemaVersion: 1;
  readonly regionId: string;
  readonly worldRevision: number;
  readonly seed: number;
  readonly localTick: number;
  readonly originCellX: number;
  readonly originCellZ: number;
  readonly width: number;
  readonly height: number;
  readonly metersPerCell: number;
  readonly metersPerHeightUnit: number;
  readonly edgesPerTick: number;
  readonly unitsPerEdge: number;
  readonly sources: readonly WaterSourceSeed[];
  readonly floor: readonly number[];
  readonly barriers: readonly number[];
  readonly depth: readonly number[];
  readonly firstWetTicks: readonly number[];
  readonly pendingEdges: readonly number[];
}

export interface WaterWorldSession {
  /** Cold detached preparation. Duplicate terrain columns or source IDs in one batch fail. */
  prepare(change: WaterWorldChange): { readonly ok: true; readonly prepared: WaterPreparedChange } | WaterWorldFailure;
  /** Called in fixed admit for the confirmed world revision. The next sim step applies the batch. */
  publish(prepared: WaterPreparedChange, admittedTick: number): WaterWorldResult;
  /** Reads completed state, with no writes for missing or invalid coordinates. */
  sampleColumn(cellX: number, cellZ: number, target: WaterColumnSample): boolean;
  sampleImmersion(feetMeters: Vec3, bodyHeightMeters: number, target: WaterImmersionSample): boolean;
  /** Drains dirty local column indices into a reused caller buffer, with one designated consumer. */
  takeChangedColumns(target: Uint32Array): number;
  account(): (WaterStepAccounting & { readonly worldRevision: number }) | null;
  /** Cold detached data. Returns null while a confirmed batch still awaits its first sim tick. */
  exportState(): WaterWorldArchive | null;
  close(): void;
}

export interface WaterWorldService {
  /** Activates a scoped region. Only one region may be open per game module runtime. */
  open(config: WaterWorldConfig, archive?: WaterWorldArchive): WaterWorldSession;
}

export const WaterWorldService = defineService<WaterWorldService>('water-world@1');
