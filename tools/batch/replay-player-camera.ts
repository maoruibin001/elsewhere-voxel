import type { PlayerInputLog } from '../../src/contracts/services/player-input.ts';

/** The browser tool can run against frozen stages from before the camera service existed. */
export interface ReplayCameraAnchor {
  x: number;
  y: number;
  z: number;
  yawRadians: number;
}

interface OverviewPose extends ReplayCameraAnchor {
  pitchRadians: number;
  horizontalFovRadians: number;
}

export interface ReplayCameraReader {
  mode(): 'player' | 'overview';
  readOverview(out: OverviewPose): boolean;
}

/** The staged player restores its own snapshot. Guard the pre-roll without advancing input or assigning a camera pose. */
export function assertReplayCameraBaseline(log: PlayerInputLog, camera: ReplayCameraReader | void, hasAnchor: boolean): void {
  const initial = 'initialCamera' in log ? log.initialCamera : undefined;
  const hasToggle = log.samples.some(row => 'overviewToggle' in row);
  const hasWheel = log.samples.some(row => 'overviewWheel' in row);
  if ((!camera && (initial !== undefined || hasToggle || hasWheel)) || (hasToggle && !hasAnchor)) {
    throw new Error('The frozen stage cannot replay the recorded player camera input');
  }
  if (!camera) return;

  if (initial === undefined) {
    if (camera.mode() !== 'player') throw new Error('Replay camera did not restore the default player view before pre-roll');
    return;
  }
  if (!initial || typeof initial !== 'object' || !('mode' in initial) ||
      (initial.mode !== 'player' && initial.mode !== 'overview') || camera.mode() !== initial.mode) {
    throw new Error('Replay camera did not restore its recorded mode before pre-roll');
  }
  if (initial.mode === 'player') return;

  const overview: OverviewPose = { x: 0, y: 0, z: 0, yawRadians: 0, pitchRadians: 0, horizontalFovRadians: 0 };
  if (!('positionMeters' in initial) || !Array.isArray(initial.positionMeters) || initial.positionMeters.length !== 3 ||
      !initial.positionMeters.every(Number.isFinite) || !('yawRadians' in initial) || !Number.isFinite(initial.yawRadians) ||
      !('horizontalFovDegrees' in initial) || typeof initial.horizontalFovDegrees !== 'number' || !Number.isFinite(initial.horizontalFovDegrees) ||
      !camera.readOverview(overview) || overview.x !== initial.positionMeters[0] || overview.y !== initial.positionMeters[1] ||
      overview.z !== initial.positionMeters[2] || overview.yawRadians !== initial.yawRadians ||
      !Number.isFinite(overview.horizontalFovRadians) ||
      Math.abs(overview.horizontalFovRadians - initial.horizontalFovDegrees * (Math.PI / 180)) > 1e-12) {
    throw new Error('Replay overview position, heading or field of view did not match the recorded pre-roll baseline');
  }
}
