// @deterministic
import type {
  FireWeatherPrepareFrameReceipt, FireWeatherSurfaceBindingEntry,
} from '../../contracts/fire-weather-episode.ts';
import type { SceneReviewCamera } from '../../contracts/services/scene-review.ts';
import type { Quaternion, Vec3 } from '../../contracts/world.ts';

export interface FourWayReviewSpec {
  readonly centerMeters: Vec3;
  readonly radiusMeters: number;
  readonly heightMeters: number;
  readonly widthPx?: number;
  readonly heightPx?: number;
  readonly fovDegrees?: number;
}

export interface CardinalReviewCamera {
  readonly direction: 'east' | 'south' | 'west' | 'north';
  readonly camera: SceneReviewCamera;
}

function lookRotationQuat(from: Vec3, to: Vec3): Quaternion {
  const dx = to[0] - from[0];
  const dy = to[1] - from[1];
  const dz = to[2] - from[2];
  const horiz = Math.hypot(dx, dz) || 1e-6;
  const yaw = Math.atan2(-dx, -dz);
  const pitch = Math.atan2(dy, horiz);
  const cy = Math.cos(yaw * 0.5), sy = Math.sin(yaw * 0.5);
  const cp = Math.cos(pitch * 0.5), sp = Math.sin(pitch * 0.5);
  return [
    Math.round(cy * sp * 1e6) / 1e6,
    Math.round(sy * cp * 1e6) / 1e6,
    Math.round(-sy * sp * 1e6) / 1e6,
    Math.round(cy * cp * 1e6) / 1e6,
  ];
}

/**
 * Generates deterministic S3 four-way review cameras matching original `LCCapture.cpp`
 * (`center_cm / radius_cm / height_cm` converted to Y-up metres, default 65° vertical FOV).
 */
export function buildFourWayReviewCameras(spec: FourWayReviewSpec): readonly CardinalReviewCamera[] {
  const radius = Math.max(0.5, spec.radiusMeters);
  const height = spec.heightMeters;
  const fov = spec.fovDegrees ?? 65;
  const width = spec.widthPx ?? 1280;
  const heightPx = spec.heightPx ?? 720;
  const [cx, cy, cz] = spec.centerMeters;

  const offsets: readonly { readonly dir: CardinalReviewCamera['direction']; readonly dx: number; readonly dz: number }[] = [
    { dir: 'east', dx: radius, dz: 0 },
    { dir: 'south', dx: 0, dz: radius },
    { dir: 'west', dx: -radius, dz: 0 },
    { dir: 'north', dx: 0, dz: -radius },
  ];

  return offsets.map(({ dir, dx, dz }) => {
    const pos: Vec3 = [cx + dx, cy + height, cz + dz];
    return {
      direction: dir,
      camera: {
        positionMeters: pos,
        orientation: lookRotationQuat(pos, spec.centerMeters),
        verticalFovRadians: (fov * Math.PI) / 180,
        nearMeters: 0.1,
        farMeters: 1000,
        width,
        height: heightPx,
      },
    };
  });
}

const FIRE_SEMANTIC_ID = 14;
const RAIN_SEMANTIC_ID = 15;

/** Builds deterministic stable ID bindings (`I-04`) for active fire sources and rain bands. */
export function buildFireWeatherSurfaceRoster(
  fireSourceIds: readonly string[],
  rainBandIds: readonly string[],
): readonly FireWeatherSurfaceBindingEntry[] {
  const sortedFires = [...new Set(fireSourceIds)].sort();
  const sortedRains = [...new Set(rainBandIds)].sort();
  const roster: FireWeatherSurfaceBindingEntry[] = [];
  let nextInstance = 0x0040_0001;

  for (const sourceId of sortedFires) {
    const inst = nextInstance++;
    roster.push({
      kind: 'fire-source',
      sourceId,
      instanceId: inst,
      partId: (inst << 4) | 1,
      semanticId: FIRE_SEMANTIC_ID,
    });
  }
  for (const sourceId of sortedRains) {
    const inst = nextInstance++;
    roster.push({
      kind: 'rain-band',
      sourceId,
      instanceId: inst,
      partId: (inst << 4) | 2,
      semanticId: RAIN_SEMANTIC_ID,
    });
  }
  return roster;
}

export function createFireWeatherPrepareReceiptTracker() {
  const receipts: FireWeatherPrepareFrameReceipt[] = [];
  let lastFrameId = -1;

  return {
    recordFrame(frameId: number, simTick: number, worldRevision: number, bindingCount: number, sampled: boolean): FireWeatherPrepareFrameReceipt {
      if (frameId <= lastFrameId) {
        throw new RangeError(`Frame ID must strictly increase (last=${lastFrameId}, got=${frameId})`);
      }
      lastFrameId = frameId;
      const entry: FireWeatherPrepareFrameReceipt = { frameId, simTick, worldRevision, bindingCount, sampled };
      receipts.push(entry);
      return entry;
    },
    sampledFrames(): readonly FireWeatherPrepareFrameReceipt[] {
      return receipts.filter((r) => r.sampled);
    },
    allReceipts(): readonly FireWeatherPrepareFrameReceipt[] {
      return receipts.slice();
    },
  };
}
