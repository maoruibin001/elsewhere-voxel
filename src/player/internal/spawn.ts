import type { PlayerSpawnProbe, PlayerSpawnRequest, PlayerSpawnResult } from '../../contracts/services/player-spawn.ts';
import type { Vec3 } from '../../contracts/world.ts';

const stationary: Vec3 = [0, 0, 0];
const heightOffsets = [0, 0.5, 1, 2, 4, 8, 16];
const stepMeters = 0.5;
const radiusSteps = 8;
const groundOffsetMeters = 0.05;
const maxOriginalGroundGapMeters = 0.125;
const maxDownMeters = 0.625;
const minGroundNormalY = Math.SQRT1_2;
const queryFailed: PlayerSpawnResult = Object.freeze({ ok: false, code: 'SPAWN_QUERY_FAILED' });
const unsupportedColumn = Symbol('unsupported-column');

const columns: [xSteps: number, zSteps: number][] = [];
for (let x = -radiusSteps; x <= radiusSteps; x++) {
  for (let z = -radiusSteps; z <= radiusSteps; z++) {
    if (x * x + z * z <= radiusSteps * radiusSteps) columns.push([x, z]);
  }
}
columns.sort(([x, z], [otherX, otherZ]) =>
  x * x + z * z - otherX * otherX - otherZ * otherZ || x - otherX || z - otherZ);

function positionIsFinite(position: Vec3): boolean {
  return position.length === 3 && position.every(value => Number.isFinite(value) && Number.isFinite(Math.fround(value)));
}

function positiveF32(value: number): boolean {
  const rounded = Math.fround(value);
  return Number.isFinite(value) && Number.isFinite(rounded) && rounded > 0;
}

function supportFraction(hits: readonly { fraction: number; upNormal: number }[]): number | undefined {
  let fraction = 1;
  let supported = false;
  for (const hit of hits) {
    if (!Number.isFinite(hit.fraction) || hit.fraction < 0 || hit.fraction > 1 || !Number.isFinite(hit.upNormal)) {
      return undefined;
    }
    fraction = Math.min(fraction, hit.fraction);
    supported ||= hit.upNormal >= minGroundNormalY;
  }
  return supported ? fraction : undefined;
}

export function choosePlayerSpawn({ originMeters, capsule }: PlayerSpawnRequest, probe: PlayerSpawnProbe): PlayerSpawnResult {
  if (!positionIsFinite(originMeters) || !positiveF32(capsule.radiusMeters) || !positiveF32(capsule.halfSegmentMeters)) {
    return { ok: false, code: 'SPAWN_INPUT_INVALID' };
  }
  const [originX, originY, originZ] = originMeters;

  function inspect(centerMeters: Vec3, height: number, original: boolean): PlayerSpawnResult | typeof unsupportedColumn | undefined {
    const clearance = probe.sweepCapsule({ centerMeters, motionMeters: stationary, capsule });
    if (!clearance.ok) return queryFailed;
    if (clearance.truncated || clearance.hits.length > 0) return undefined;

    const drop = height + maxDownMeters;
    const support = probe.sweepCapsule({ centerMeters, motionMeters: [0, -drop, 0], capsule });
    if (!support.ok) return queryFailed;
    if (support.truncated) return undefined;
    if (support.hits.length === 0) {
      const climb = heightOffsets[heightOffsets.length - 1] - height;
      if (climb === 0) return unsupportedColumn;
      const overhead = probe.sweepCapsule({ centerMeters, motionMeters: [0, climb, 0], capsule });
      if (!overhead.ok) return queryFailed;
      // With both sweeps clear, no remaining height in this column can have support.
      return overhead.hits.length || overhead.truncated ? undefined : unsupportedColumn;
    }
    const fraction = supportFraction(support.hits);
    if (fraction === undefined) return undefined;

    const supportGap = drop * fraction;
    if (original && supportGap <= maxOriginalGroundGapMeters) {
      return { ok: true, centerMeters: [originX, originY, originZ], relocated: false };
    }

    // A small round-up clearance is stable at the edge of native float32 contacts.
    const settledY = Math.ceil((centerMeters[1] - supportGap + groundOffsetMeters) * 1024) / 1024;
    const settled: Vec3 = [centerMeters[0], settledY, centerMeters[2]];
    const settledClearance = probe.sweepCapsule({ centerMeters: settled, motionMeters: stationary, capsule });
    if (!settledClearance.ok) return queryFailed;
    if (settledClearance.truncated || settledClearance.hits.length > 0) return undefined;
    return { ok: true, centerMeters: settled, relocated: true };
  }

  for (const [xSteps, zSteps] of columns) {
    const x = originX + xSteps * stepMeters;
    const z = originZ + zSteps * stepMeters;
    for (const height of heightOffsets) {
      const result = inspect([x, originY + height, z], height, xSteps === 0 && zSteps === 0 && height === 0);
      if (result === unsupportedColumn) break;
      if (result) return result;
    }
  }
  return { ok: false, code: 'SPAWN_NO_SAFE_POSITION' };
}
