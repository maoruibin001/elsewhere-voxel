import type { FireWeatherArchive } from './services/fire-weather.ts';

export interface FireWeatherBoundaryRestore {
  readonly sequence: number;
  readonly kind: 'checkpoint-restore' | 'undo-restore';
  readonly requestId: string;
  readonly txId?: string;
  readonly worldRevision: number;
  readonly admitTick: number;
  /** Null explicitly indicates the solver is closed at this replacement boundary. */
  readonly archive: FireWeatherArchive | null;
}

export interface FireWeatherSurfaceBindingEntry {
  readonly kind: 'fire-source' | 'rain-band';
  readonly sourceId: string;
  readonly instanceId: number;
  readonly partId: number;
  readonly semanticId: number;
}

export interface FireWeatherPrepareFrameReceipt {
  readonly frameId: number;
  readonly simTick: number;
  readonly worldRevision: number;
  readonly bindingCount: number;
  /** Non-sampled prepare draws record false so 30 fps capture verification excludes them. */
  readonly sampled: boolean;
}

/**
 * Sparse fire-weather replay companion (`I-04`).
 * Binds candidate, fixed SDK, slot, writer session, authoritative world log SHA-256,
 * seed, and 60 Hz window, preserving exact `firstTick - 1` solver ages and restores.
 */
export interface FireWeatherReplayCompanion {
  readonly schemaVersion: 1;
  readonly candidateId: string;
  readonly engineSha: string;
  readonly worldId: string;
  readonly slot: string;
  readonly sessionEpoch: number;
  readonly worldLogSha256: string;
  readonly seed: number;
  readonly firstTick: number;
  readonly lastTick: number;
  /** Exact FireWeatherArchive at `firstTick - 1`, or null when no solver was active. */
  readonly initialArchive: FireWeatherArchive | null;
  readonly restores: readonly FireWeatherBoundaryRestore[];
  readonly surfaceRoster: readonly FireWeatherSurfaceBindingEntry[];
  readonly prepareReceipts: readonly FireWeatherPrepareFrameReceipt[];
  /** Verified water companion digest when wet-field interaction is present; null for dry-field episodes. */
  readonly waterCompanionSha256: string | null;
}

export type FireWeatherCompanionValidation =
  | { readonly ok: true; readonly companion: FireWeatherReplayCompanion }
  | {
      readonly ok: false;
      readonly code:
        | 'INVALID_SCHEMA'
        | 'SLOT_MISMATCH'
        | 'WORLD_LOG_MISMATCH'
        | 'TICK_WINDOW_INVALID'
        | 'STALE_RESTORE'
        | 'UNKNOWN_SURFACE_BINDING'
        | 'PREPARE_RECEIPT_GAP'
        | 'MISSING_WATER_COMPANION';
      readonly message: string;
    };
