import type {
  PlayerCameraAnchor, PlayerCameraService, PlayerCameraSnapshot, PlayerOverviewPose,
} from '../../contracts/services/player-camera.ts';

const overviewBackMeters = 35;
const overviewHeightMeters = 27;
const overviewSpeedMetersPerSecond = 40;
const overviewPitchRadians = -Math.atan2(overviewHeightMeters, overviewBackMeters);
const degreesToRadians = Math.PI / 180;
const defaultFovDegrees = 90;
const minFovDegrees = 24;
const maxFovDegrees = 108;
const fovDegreesPerDetent = 4;
export const maxOverviewWheelSteps = 64;

export interface CameraBaseline extends PlayerCameraAnchor {
  overview: boolean;
  fovDegrees: number;
}

export function createCameraBaseline(): CameraBaseline {
  return { overview: false, x: 0, y: 0, z: 0, yawRadians: 0, fovDegrees: defaultFovDegrees };
}

export function snapshotCamera(state: CameraBaseline): PlayerCameraSnapshot | undefined {
  if (state.overview) {
    return { mode: 'overview', horizontalFovDegrees: state.fovDegrees, positionMeters: [state.x, state.y, state.z], yawRadians: state.yawRadians };
  }
  if (state.fovDegrees !== defaultFovDegrees) return { mode: 'player', horizontalFovDegrees: state.fovDegrees };
  return undefined;
}

export function copyCameraSnapshot(snapshot: PlayerCameraSnapshot | undefined): PlayerCameraSnapshot | undefined {
  if (snapshot === undefined) return undefined;
  if (!snapshot || !Number.isInteger(snapshot.horizontalFovDegrees) || snapshot.horizontalFovDegrees < minFovDegrees ||
      snapshot.horizontalFovDegrees > maxFovDegrees) throw new RangeError('Invalid initial camera field of view');
  if (snapshot.mode === 'player') return { mode: 'player', horizontalFovDegrees: snapshot.horizontalFovDegrees };
  if (snapshot.mode !== 'overview' || !Number.isFinite(snapshot.yawRadians) || !Array.isArray(snapshot.positionMeters) ||
      snapshot.positionMeters.length !== 3 || !snapshot.positionMeters.every(Number.isFinite)) {
    throw new RangeError('Invalid initial overview position or heading');
  }
  const [x, y, z] = snapshot.positionMeters;
  return { mode: 'overview', horizontalFovDegrees: snapshot.horizontalFovDegrees, positionMeters: [x, y, z], yawRadians: snapshot.yawRadians };
}

export function validOverviewWheelSteps(steps: number): boolean {
  return Number.isInteger(steps) && steps !== 0 && Math.abs(steps) <= maxOverviewWheelSteps;
}

export function createPlayerCamera() {
  const state = createCameraBaseline();
  const anchor: PlayerCameraAnchor = { x: 0, y: 0, z: 0, yawRadians: 0 };
  let sin = 0;
  let cos = 1;

  function setHeading(yawRadians: number) {
    state.yawRadians = yawRadians;
    sin = Math.sin(yawRadians);
    cos = Math.cos(yawRadians);
  }

  function toggle(source?: { readCameraAnchor?(out: PlayerCameraAnchor): boolean }): boolean {
    if (state.overview) {
      state.overview = false;
      return true;
    }
    if (!source?.readCameraAnchor?.(anchor) || !Number.isFinite(anchor.x) || !Number.isFinite(anchor.y) ||
        !Number.isFinite(anchor.z) || !Number.isFinite(anchor.yawRadians)) return false;
    setHeading(anchor.yawRadians);
    state.x = anchor.x + sin * overviewBackMeters;
    state.y = anchor.y + overviewHeightMeters;
    state.z = anchor.z + cos * overviewBackMeters;
    state.overview = true;
    return true;
  }

  /** @hot */
  function advance(forward: number, lateral: number, wheel: number, deltaSeconds: number): boolean {
    if (forward || lateral) {
      const stepMeters = overviewSpeedMetersPerSecond * deltaSeconds;
      state.x += (cos * lateral - sin * forward) * stepMeters;
      state.z += (-sin * lateral - cos * forward) * stepMeters;
    }
    const fov = Math.max(minFovDegrees, Math.min(maxFovDegrees, state.fovDegrees - wheel * fovDegreesPerDetent));
    if (fov === state.fovDegrees) return forward !== 0 || lateral !== 0;
    state.fovDegrees = fov;
    return true;
  }

  function restore(snapshot: PlayerCameraSnapshot | undefined) {
    state.fovDegrees = snapshot?.horizontalFovDegrees ?? defaultFovDegrees;
    state.overview = snapshot?.mode === 'overview';
    if (snapshot?.mode !== 'overview') return;
    [state.x, state.y, state.z] = snapshot.positionMeters;
    setHeading(snapshot.yawRadians);
  }

  const service: Pick<PlayerCameraService, 'mode' | 'readOverview'> = {
    mode: () => state.overview ? 'overview' : 'player',
    readOverview(out: PlayerOverviewPose): boolean {
      if (!state.overview) return false;
      out.x = state.x;
      out.y = state.y;
      out.z = state.z;
      out.yawRadians = state.yawRadians;
      out.pitchRadians = overviewPitchRadians;
      out.horizontalFovRadians = state.fovDegrees * degreesToRadians;
      return true;
    },
  };

  return { state, service, toggle, advance, restore };
}
