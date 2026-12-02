import type { PlayerInputEpisodeMetadata, TickHash } from './replay.ts';
import type { ModelRoute } from './services/planner.ts';
import type { PlayerInputLog } from './services/player-input.ts';
import type { JsonValue } from './world.ts';

export interface WorldEditEpisodeMetadata extends PlayerInputEpisodeMetadata {
  readonly projection: 'authoritative-world';
  readonly initialRevision: number;
}

/** Optional proof from the round that produced this edit. Replay does not call the model. */
export interface EditPlanningProvenance {
  readonly route: ModelRoute;
  readonly input?: string;
  /** Include only when the product has captured and is permitted to retain the original model output. */
  readonly rawOutput?: string;
}

export interface WorldEditRecord<Payload = JsonValue> {
  /** A durable edit advances the revision. Saving a checkpoint changes the checkpoint projection only. */
  readonly kind: 'commit' | 'checkpoint';
  readonly requestId: string;
  /** The next logical tick after durable publication. Apply before consuming its input. */
  readonly admittedTick: number;
  readonly baseRevision: number;
  readonly worldRevision: number;
  /** JSON snapshot or durable effect, interpreted by the caller's versioned projection adapter. */
  readonly payload: Payload;
  readonly planning?: EditPlanningProvenance;
}

export interface WorldEditTransaction<Payload = JsonValue> extends WorldEditRecord<Payload> {
  /** Zero-based recording order across the episode, including commits sharing a tick. */
  readonly sequence: number;
}

export interface WorldEditEpisode<Snapshot = JsonValue, Payload = JsonValue> {
  readonly kind: 'world-edit-episode';
  readonly schemaVersion: 1;
  readonly metadata: WorldEditEpisodeMetadata;
  readonly initialState: Snapshot;
  readonly playerInput: PlayerInputLog;
  readonly transactions: readonly WorldEditTransaction<Payload>[];
  /** Initial boundary firstTick - 1, followed by one row per logical tick through endTick. */
  readonly hashes: readonly TickHash[];
}

export interface WorldEditProjection {
  readonly worldRevision: number;
  readonly state: JsonValue;
  /** The episode seed is used if there is no advancing RNG in this projection. */
  readonly randomState?: number;
}

export interface WorldEditProjectionInterval {
  readonly fromTick: number;
  /** The observed projection is immutable until its result has been hashed. */
  readonly projection: WorldEditProjection;
}
