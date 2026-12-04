import { defineService } from '../kernel.ts';
import type { Vec3 } from '../world.ts';
import type { StoredWaterEditRequest, StoredWaterRegion } from './stored-water.ts';
import type { WaterTerrainChange } from './water-world.ts';
import type { BrowserWorldState } from './world.ts';

export interface WaterAuthoringContext {
  readonly state: BrowserWorldState;
  readonly worldSeed: number;
  readonly playerFeetMeters: Vec3;
  /** Retain an active field with residual water even when its last authored edit has been undone. */
  readonly activeRegion?: StoredWaterRegion;
  /** Resolved host selections eligible for an explicit source edit. */
  readonly authorizedSourceIds?: readonly string[];
}

type WaterAuthoringRate = { readonly depthMeters?: number; readonly inletMetersPerSecond?: number };

export type WaterSourceIntent =
  | ({ readonly kind: 'place-here'; readonly requestId: string } & WaterAuthoringRate)
  | ({ readonly kind: 'update'; readonly sourceId: string; readonly moveHere?: true } & WaterAuthoringRate)
  | { readonly kind: 'remove'; readonly sourceId: string };

export type WaterAuthoringFailure = { readonly ok: false; readonly code: 'INVALID_CONTEXT' | 'REGION_MISMATCH' |
  'INVALID_REQUEST' | 'OUTSIDE_REGION' | 'NO_TERRAIN' | 'BLOCKED' | 'UNSAFE_HEIGHT' | 'NOT_AUTHORIZED' |
  'TARGET_GONE' | 'SOURCE_EXISTS' | 'INVALID_AMOUNT' | 'NO_CHANGE' | 'INVALID_TERRAIN'; readonly message: string };

export type WaterAuthoringPlan = { readonly ok: true; readonly request: StoredWaterEditRequest; readonly sourceId?: string } | WaterAuthoringFailure;

export interface WaterAuthoringService {
  resolveRegion(context: WaterAuthoringContext): { readonly ok: true; readonly region: StoredWaterRegion } | WaterAuthoringFailure;
  planSource(intent: WaterSourceIntent, context: WaterAuthoringContext,
    readColumn: (cellX: number, cellZ: number) => WaterTerrainChange | null): WaterAuthoringPlan;
  /** Inputs are the host-verified projection of actual terrain edits, never direct model terrain coordinates. */
  planTerrain(context: WaterAuthoringContext, changed: readonly WaterTerrainChange[]): WaterAuthoringPlan;
}

export const WaterAuthoringService = defineService<WaterAuthoringService>('water-authoring@1');
