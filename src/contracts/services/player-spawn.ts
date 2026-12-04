import { defineService } from '../kernel.ts';
import type { Vec3 } from '../world.ts';

export interface PlayerSpawnRequest {
  /** Fixed spawn origin at the capsule center, in Y-up world metres. */
  readonly originMeters: Vec3;
  /** The half segment measures from the capsule center to either hemisphere's center. */
  readonly capsule: { readonly radiusMeters: number; readonly halfSegmentMeters: number };
}

export interface PlayerSpawnProbe {
  /**
   * Queries the same synchronized native solids used for character movement,
   * excluding the character and sensors. A stationary query reports overlaps;
   * a moving query reports the first-hit batch. Truncation denotes incomplete
   * results. Fraction is in [0, 1], and upNormal is the outward normal's Y component.
   */
  sweepCapsule(query: {
    readonly centerMeters: Vec3;
    readonly motionMeters: Vec3;
    readonly capsule: PlayerSpawnRequest['capsule'];
  }):
    | { readonly ok: true; readonly truncated: boolean;
        readonly hits: readonly { readonly fraction: number; readonly upNormal: number }[] }
    | { readonly ok: false };
}

export type PlayerSpawnResult =
  | { readonly ok: true; readonly centerMeters: Vec3; readonly relocated: boolean }
  | { readonly ok: false; readonly code: 'SPAWN_INPUT_INVALID' | 'SPAWN_QUERY_FAILED' | 'SPAWN_NO_SAFE_POSITION' };

export interface PlayerSpawnService {
  /**
   * After the restored scene has synchronized its native collision, returns the
   * original center if clear and supported or searches a bounded deterministic
   * neighbourhood. The probe observes one scene state without advancing a tick.
   */
  choose(request: PlayerSpawnRequest, probe: PlayerSpawnProbe): PlayerSpawnResult;
}

export const PlayerSpawnService = defineService<PlayerSpawnService>('player-spawn@1');
