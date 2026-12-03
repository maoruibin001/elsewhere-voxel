import type { PlayerInputEpisodeMetadata } from './replay.ts';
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
