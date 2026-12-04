// @deterministic
import type {
  TurnContextEntitySummary, TurnContextInput, TurnContextService, TurnContextSnapshot,
} from '../../contracts/services/terrain-context.ts';
import type { Vec3 } from '../../contracts/world.ts';

const DEFAULT_MAX_BYTES = 4096;
const encoder = new TextEncoder();

function roundMillimeters(v: number): number {
  return Math.round(v * 1000) / 1000;
}

/** Converts Y-up `[x, y, z]` metres into Z-up `[x, z, y]` metres consistently across points and AABBs. */
export function toZUpMeters(yUp: Vec3): Vec3 {
  return [roundMillimeters(yUp[0]), roundMillimeters(yUp[2]), roundMillimeters(yUp[1])];
}

function toZUpBounds(bounds: { readonly min: Vec3; readonly max: Vec3 }): { readonly min: Vec3; readonly max: Vec3 } {
  const a = toZUpMeters(bounds.min);
  const b = toZUpMeters(bounds.max);
  return {
    min: [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.min(a[2], b[2])],
    max: [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.max(a[2], b[2])],
  };
}

export const turnContextService: TurnContextService = {
  buildContext(input: TurnContextInput): TurnContextSnapshot {
    const cap = Math.max(256, Math.min(DEFAULT_MAX_BYTES, Math.floor(input.maxBytes ?? DEFAULT_MAX_BYTES)));
    const feetZUp = toZUpMeters(input.playerFeetYUpMeters);
    const ranked: TurnContextEntitySummary[] = input.entities.map((entry) => {
      const cx = (entry.boundsYUpMeters.min[0] + entry.boundsYUpMeters.max[0]) * 0.5;
      const cy = (entry.boundsYUpMeters.min[1] + entry.boundsYUpMeters.max[1]) * 0.5;
      const cz = (entry.boundsYUpMeters.min[2] + entry.boundsYUpMeters.max[2]) * 0.5;
      const dist = roundMillimeters(Math.hypot(
        cx - input.playerFeetYUpMeters[0],
        cy - input.playerFeetYUpMeters[1],
        cz - input.playerFeetYUpMeters[2],
      ));
      return {
        ref: entry.ref,
        name: entry.name,
        role: entry.role,
        distanceMeters: dist,
        boundsZUpMeters: toZUpBounds(entry.boundsYUpMeters),
      };
    });

    ranked.sort((left, right) =>
      left.distanceMeters !== right.distanceMeters
        ? left.distanceMeters - right.distanceMeters
        : left.ref.entityId.localeCompare(right.ref.entityId),
    );

    let count = ranked.length;
    while (count >= 0) {
      const slice = ranked.slice(0, count);
      const truncatedCount = ranked.length - count;
      const payload = {
        schemaVersion: 1 as const,
        coordinateFrame: 'meters-z-up' as const,
        worldId: input.worldId,
        worldRevision: input.worldRevision,
        simTick: input.simTick,
        playerFeetZUpMeters: feetZUp,
        headingDegrees: {
          yaw: roundMillimeters(input.yawDegrees),
          pitch: roundMillimeters(input.pitchDegrees),
        },
        waterDepthMeters: roundMillimeters(Math.max(0, input.waterDepthMeters ?? 0)),
        environmentPreset: input.environment?.preset ?? 'prairie-day',
        nearbyEntities: slice,
        truncatedCount,
      };
      const json = JSON.stringify(payload);
      const utf8ByteLength = encoder.encode(json).byteLength;
      if (utf8ByteLength <= cap || count === 0) {
        return {
          ...payload,
          utf8ByteLength,
          json,
        };
      }
      count--;
    }
    throw new Error('Unreachable turn context serialization state');
  },
};
