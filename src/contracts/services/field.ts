import { defineRegistry, defineService } from '../kernel.ts';

export interface WaterFieldOptions {
  /** X and Z column counts. Supports up to 100,000 columns in total. */
  readonly width: number;
  readonly height: number;
  /** X-fastest column order. Heights and depth use the same integer unit. Seeds are copied. */
  readonly floor: Int32Array;
  readonly depth?: Uint16Array;
  /** Closed columns use 1, open columns use 0. Region edges are closed. */
  readonly barriers?: Uint8Array;
  /** Logical tick before the next step, default 0. */
  readonly initialTick?: number;
  /** From 1 to 16,384, with a default of 8,192. */
  readonly edgesPerTick?: number;
  /** Maximum height units moved per edge, default 32. */
  readonly unitsPerEdge?: number;
}

export interface WaterRegionConfig extends WaterFieldOptions {
  readonly regionId: string;
  readonly originCellX: number;
  readonly originCellZ: number;
  /** Positive scale for height and depth. A valid maximum depth must convert to finite metres. */
  readonly metersPerHeightUnit: number;
  /** Nonnegative world revision of the caller-supplied terrain seed. */
  readonly worldRevision: number;
}

export type WaterStepAccounting = {
  readonly simTick: number;
  /** After-step sum of height units across equal-area columns. */
  readonly totalUnits: number;
  readonly addedUnits: number;
  readonly drainedUnits: number;
  readonly unfulfilledAddUnits: number;
  readonly unfulfilledDrainUnits: number;
  /** Internal transport. This amount has no effect on totalUnits. */
  readonly transferredUnits: number;
  readonly edgesProcessed: number;
  readonly pendingEdges: number;
};

export interface WaterFieldRuntime {
  /** Advances an isolated solver to the next consecutive logical tick. */
  step(simTick: number): void;
  depthAt(localX: number, localZ: number): number;
  account(): WaterStepAccounting;
}

export interface WaterFieldKind {
  readonly kind: 'water';
  /** Creates an isolated, bounded solver from explicit terrain and water seeds. */
  create(options: WaterFieldOptions): WaterFieldRuntime;
}

/** Modules add new field kinds through declaration merging and registration. */
export interface FieldKindMap {
  water: WaterFieldKind;
}

export const FieldKinds = defineRegistry<string, FieldKindMap[keyof FieldKindMap]>('field-kinds@1');

export interface WaterSample {
  simTick: number;
  /** Revision of the configured terrain seed. */
  worldRevision: number;
  depthUnits: number;
  depthMeters: number;
  wet: boolean;
}

export interface FieldService {
  /**
   * Configures one bounded water region before the first sim step. The supplied
   * seeds begin at the given integer world-cell origin. The solver advances in
   * sim before admit each tick. A rejected config keeps the prior region.
   */
  configureWater(region: WaterRegionConfig): void;
  /**
   * Fills a reused target for the given absolute world cell. A valid dry cell
   * returns true with depth zero. A missing region or cell returns false and leaves it intact.
   */
  readWater(regionId: string, cellX: number, cellZ: number, target: WaterSample): boolean;
  /** Cold readback of the last completed field step, or null for a missing region. */
  waterAccount(regionId: string): (WaterStepAccounting & { readonly worldRevision: number }) | null;
}

export const FieldService = defineService<FieldService>('field@1');
