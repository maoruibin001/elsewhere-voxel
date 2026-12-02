import { defineService } from '../kernel.ts';
import type { Vec3 } from '../world.ts';

export interface PlayerCameraAnchor {
  /** Actor center in Y-up world metres, with follow-camera control yaw. */
  x: number;
  y: number;
  z: number;
  yawRadians: number;
}

export interface PlayerOverviewPose extends PlayerCameraAnchor {
  pitchRadians: number;
  horizontalFovRadians: number;
}

/** Initial fixed-step camera state, including the remembered 24–108° horizontal overview FOV. */
export type PlayerCameraSnapshot =
  | { readonly mode: 'player'; readonly horizontalFovDegrees: number }
  | {
      readonly mode: 'overview';
      readonly horizontalFovDegrees: number;
      readonly positionMeters: Vec3;
      readonly yawRadians: number;
    };

export interface PlayerCameraService {
  mode(): PlayerCameraSnapshot['mode'];
  /** Reads into caller-owned storage without a fixed step. Returns false in player view. */
  readOverview(out: PlayerOverviewPose): boolean;
  /**
   * Required for hosts that switch scenes. Call at a successful fixed `admit` boundary.
   * Restores follow mode and default overview zoom, clears live controls and preserves pause, tick and input history.
   */
  resetForScene?(): void;
}

export const PlayerCameraService = defineService<PlayerCameraService>('player-camera@1');
