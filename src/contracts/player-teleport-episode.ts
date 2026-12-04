import type { PlayerInputEpisodeMetadata } from './replay.ts';
import type { EditPlanningProvenance } from './world-edit-episode.ts';
import type { Quaternion, Ref, Vec3 } from './world.ts';

export interface PlayerTeleportEpisodeMetadata extends PlayerInputEpisodeMetadata {
  readonly tickRateHz: 60;
  readonly worldId: string;
  /** Epoch of the original writer, independent of the offline replay session. */
  readonly sessionEpoch: number;
  readonly sdkSha256: string;
  readonly sourceWorldSha256: string;
  readonly sourcePoseSha256: string;
}

/** Exact source from the same successfully accepted request, retained under the episode's internal-data policy. */
export type PlayerTeleportPlanningProvenance = Required<EditPlanningProvenance>;

/** Synchronous native readback of one successful teleport in fixed admit. */
export interface PlayerTeleportReplayEvent {
  readonly simTick: number;
  readonly requestId: string;
  /** The active durable world revision after this tick's world publications. */
  readonly worldRevision: number;
  readonly target: Ref;
  readonly centerMeters: Vec3;
  readonly landedFeetMeters: Vec3;
  readonly rotation: Quaternion;
  readonly grounded: boolean;
  /** Omit for non-model diagnostics. Replay consumes the native event and never runs its planner. */
  readonly planning?: PlayerTeleportPlanningProvenance;
}

/** A sparse companion for this exact world and EWPS trace. Legacy EWPI and EWPS bytes are unchanged. */
export interface PlayerTeleportEpisodeCompanion {
  readonly schemaVersion: 1;
  readonly kind: 'player-teleport-episode';
  readonly metadata: PlayerTeleportEpisodeMetadata;
  /** One successful event at most per tick. Replay uses authoritative center and native synchronization. */
  readonly events: readonly PlayerTeleportReplayEvent[];
}

export type PlayerTeleportReplayIdentity = Pick<PlayerTeleportEpisodeMetadata,
  'candidateId' | 'worldId' | 'sessionEpoch' | 'sdkSha256'>;
