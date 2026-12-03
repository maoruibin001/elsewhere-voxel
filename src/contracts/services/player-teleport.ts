import { defineService } from '../kernel.ts';
import type { Ref, Vec3 } from '../world.ts';

/** Reusable output vector for feet positions in Y-up world metres. */
export type TeleportFeet = [number, number, number];

export interface PlayerTeleportStamp {
  readonly worldId: string;
  readonly sessionEpoch: number;
  readonly worldRevision: number;
}

/** The game host creates this from the player's current request and a resolved target. */
export interface PlayerTeleportAuthorization extends PlayerTeleportStamp {
  readonly origin: 'ui.text' | 'companion.text';
  readonly rawText: string;
  readonly target: Ref;
  /** Present only when the player explicitly allows a landing without support. */
  readonly allowAirborne?: true;
}

export interface PlayerTeleportRequest {
  readonly requestId: string;
  readonly authorization: PlayerTeleportAuthorization;
}

export type PlayerTeleportReason = 'INVALID_REQUEST' | 'REQUEST_MISMATCH' | 'BUSY' | 'STALE_SCOPE'
  | 'TARGET_GONE' | 'PLAYER_UNAVAILABLE' | 'QUERY_FAILED' | 'BLOCKED'
  | 'NO_SUPPORT' | 'LANDING_FAILED' | 'CANCELLED';

export interface PlayerTeleportReceipt {
  readonly requestId: string;
  readonly status: 'applied' | 'rejected';
  readonly reason: PlayerTeleportReason | null;
  readonly playerWords: string;
  readonly target: Ref | null;
  readonly simTick: number | null;
  readonly fromFeetMeters: Vec3 | null;
  readonly requestedFeetMeters: Vec3 | null;
  readonly snappedFeetMeters: Vec3 | null;
  readonly landedFeetMeters: Vec3 | null;
  readonly landingErrorMeters: number | null;
  readonly supported: boolean | null;
  readonly supportRef: Ref | null;
  readonly blockerRef: Ref | null;
}

export interface PlayerTeleportCollision {
  ref: Ref | null;
}

export interface PlayerTeleportFloor extends PlayerTeleportCollision {
  yMeters: number;
  upNormal: number;
}

export interface PlayerTeleportHost {
  /** Reads the active committed scene identity while its native collision is available. */
  readStamp(out: { worldId: string; sessionEpoch: number; worldRevision: number }): boolean;
  /** Writes the physical capsule's feet and returns center-to-feet distance, including the endcap, or zero if unavailable. */
  readPlayerFeet(out: TeleportFeet): number;
  /** Resolves this authorized Ref to its current feet anchor in Y-up world metres. */
  readTargetFeet(target: Ref, out: TeleportFeet): 'ok' | 'missing' | 'unavailable';
  /** Queries synchronized native solids using the player's capsule and excluding the player and sensors. */
  overlapCapsule(centerMeters: Vec3, out: PlayerTeleportCollision): 'clear' | 'blocked' | 'unavailable';
  /** Returns the first eligible native hit's world Y and the Y component of its surface normal. */
  raycastDown(fromMeters: Vec3, distanceMeters: number, out: PlayerTeleportFloor): 'hit' | 'miss' | 'unavailable';
  /**
   * In fixed admit, moves the capsule to the requested center and writes its measured feet position.
   * Success clears velocity and synchronizes trigger occupancy. A failed or out-of-tolerance landing
   * returns false with the original position and velocities intact. The landing tolerance is 0.01 m.
   */
  commitLanding(centerMeters: Vec3, grounded: boolean, actualFeetOut: TeleportFeet): boolean;
}

export interface PlayerTeleportSession {
  /** Queues a trusted request for fixed admit, scoped to the currently committed scene. */
  request(request: PlayerTeleportRequest): Promise<PlayerTeleportReceipt>;
  close(): void;
}

export interface PlayerTeleportService {
  bind(host: PlayerTeleportHost): PlayerTeleportSession;
}

export const PlayerTeleportService = defineService<PlayerTeleportService>('player-teleport@1');
