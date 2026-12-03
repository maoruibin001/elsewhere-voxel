import { defineService } from '../kernel.ts';
import type { Aabb, EntityId, Vec3 } from '../world.ts';

export type ArenaZoneId =
  | 'spawn-bay'
  | 'west-track'
  | 'assembly-bench'
  | 'gantry-sensor'
  | 'midfield-capture'
  | 'north-bridge'
  | 'south-trench'
  | 'jump-ramp'
  | 'east-range'
  | 'patrol-sector';

export interface ArenaTriggerRecord {
  readonly event: 'enter' | 'exit';
  readonly zoneId: ArenaZoneId;
  readonly actorId: EntityId;
  readonly simTick: number;
}

export interface ArenaTargetStatus {
  readonly targetId: string;
  readonly materialId: string;
  readonly positionMeters: Vec3;
  readonly integrity: number;
  readonly destroyed: boolean;
}

export interface ArenaPatrolUnit {
  readonly unitId: string;
  readonly kind: 'patrol-drone' | 'turret-tower';
  readonly positionMeters: Vec3;
  readonly headingRadians: number;
  readonly waypointIndex: number;
  readonly alertTargetId: EntityId | null;
}

export interface ArenaMatchReadback {
  readonly sessionId: string;
  readonly simTick: number;
  readonly resetCount: number;
  readonly score: { readonly red: number; readonly blue: number };
  readonly captureProgress: number;
  readonly crateOnPlatform: boolean;
  readonly triggers: readonly ArenaTriggerRecord[];
  readonly targets: readonly ArenaTargetStatus[];
  readonly patrolUnits: readonly ArenaPatrolUnit[];
}

/** Combat Arena isolated gameplay & zone rules (`CA-01..06`). */
export interface ArenaService {
  /** `CA-01`: Isolated arena spawn, full-map layout & deterministic match reset. */
  resetMatch(seed?: number): ArenaMatchReadback;
  readMatch(): ArenaMatchReadback;
  /** `CA-02` & `CA-04`: Step player/wheel/track actor along arena routes & sensors. */
  moveActor(actorId: EntityId, locomotion: 'foot' | 'wheel' | 'track', targetMeters: Vec3): {
    readonly positionMeters: Vec3;
    readonly grounded: boolean;
    readonly insideFortressBounds: boolean;
    readonly activeZones: readonly ArenaZoneId[];
  };
  /** `CA-03`: Midfield pushable crate & capture-zone weight separation. */
  pushMidfieldCrate(impulseMeters: Vec3): { readonly cratePositionMeters: Vec3; readonly onCapturePad: boolean };
  /** `CA-05`: East range target impact & fortress boundary enforcement. */
  hitRangeTarget(targetId: string, damage: number): ArenaTargetStatus | null;
  /** `CA-06`: Advance deterministic patrol & tower loop when running standalone tests. */
  stepArena(simTick: number): ArenaMatchReadback;
  readonly zoneBounds: Readonly<Record<ArenaZoneId, Aabb>>;
}

export const ArenaService = defineService<ArenaService>('arena@1');
