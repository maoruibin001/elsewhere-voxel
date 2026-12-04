import { defineRegistry, defineService } from '../kernel.ts';
import type { Aabb, EntityId, Vec3 } from '../world.ts';

export type BehaviorDefinition =
  | {
      /** Orbit behavior (`BE-01`). */
      readonly kind: 'orbit';
      readonly id: string;
      readonly entityId: EntityId;
      readonly centerMeters: Vec3;
      readonly radiusMeters: number;
      readonly angularSpeedRadPerSec: number;
      readonly initialPhaseRad?: number;
    }
  | {
      /** Follower + articulated joint heading (`BE-02`). */
      readonly kind: 'follow-articulated';
      readonly id: string;
      readonly entityId: EntityId;
      readonly targetId: EntityId;
      readonly stopDistanceMeters: number;
      readonly maxSpeedMetersPerSecond: number;
      readonly jointLimitRadians: number;
    }
  | {
      /** Proximity threshold dual-door / mechanism (`BE-03`). */
      readonly kind: 'proximity-threshold';
      readonly id: string;
      readonly entityId: EntityId;
      readonly targetId: EntityId;
      readonly openRadiusMeters: number;
      readonly closeRadiusMeters: number;
      readonly displacementMeters: Vec3;
      readonly speedMetersPerSecond: number;
    }
  | {
      /** Deterministic script rule with fault isolation (`BE-05` & `PH-05`). */
      readonly kind: 'script-rule';
      readonly id: string;
      readonly entityId: EntityId;
      /** Deterministic expression/program using velocity_m_s or force_n without direct teleport. */
      readonly source: string;
      readonly maxOpsPerTick?: number;
    };

export interface BehaviorActuation {
  readonly entityId: EntityId;
  readonly mode: 'velocity_m_s' | 'force_n';
  readonly vector: Vec3;
  readonly headingRadians: number;
  readonly jointAnglesRadians?: readonly number[];
}

export interface BehaviorRuleState {
  readonly id: string;
  readonly kind: BehaviorDefinition['kind'];
  readonly entityId: EntityId;
  readonly status: 'running' | 'paused' | 'faulted';
  readonly elapsedTicks: number;
  readonly lastError?: string;
  readonly lastActuation?: BehaviorActuation;
}

export interface MovingPlatformDef {
  readonly platformId: EntityId;
  readonly boundsMeters: Aabb;
  readonly waypointsMeters: readonly Vec3[];
  readonly speedMetersPerSecond: number;
}

export interface RiderStepResult {
  readonly riderPositionMeters: Vec3;
  readonly riderVelocityMetersPerSecond: Vec3;
  readonly ridingPlatformId: EntityId | null;
  readonly inheritedExitVelocityMetersPerSecond: Vec3;
}

export interface TimedActionRequest {
  readonly actionId: string;
  readonly entityId: EntityId;
  readonly durationTicks: number;
  readonly deltaMeters: Vec3;
  readonly revertOnComplete: boolean;
}

export type SpatialZoneRule =
  | {
      /** Low-gravity zone (`RL-02`). */
      readonly id: string;
      readonly kind: 'low-gravity';
      readonly boundsMeters: Aabb;
      readonly gravityScale: number;
      readonly priority: number;
    }
  | {
      /** Dual-portal chain with loop cooldown & blocked-exit guard (`RL-03`). */
      readonly id: string;
      readonly kind: 'portal-pair';
      readonly entryBoundsMeters: Aabb;
      readonly exitPositionMeters: Vec3;
      readonly linkedPortalId?: string;
      readonly cooldownTicks: number;
      readonly exitBlocked?: boolean;
    }
  | {
      /** Overlapping speed/drag modifier zone (`RL-04`). */
      readonly id: string;
      readonly kind: 'modifier-zone';
      readonly boundsMeters: Aabb;
      readonly speedMultiplier: number;
      readonly accelerationBonus: Vec3;
      readonly priority: number;
    };

export interface BehaviorKindHandler {
  readonly kind: string;
  validate(def: BehaviorDefinition): boolean;
}

export const BehaviorKinds = defineRegistry<string, BehaviorKindHandler>('behavior-kinds@1');

/**
 * Deterministic fixed-step behavior, fault-isolated scripting, moving platforms, timed actions & spatial rules
 * (`PL-03`, `PH-05`, `BE-01..05`, `BL-11`, `RL-02..04`).
 */
export interface BehaviorService {
  upsertBehavior(def: BehaviorDefinition): { readonly ok: true } | { readonly ok: false; readonly message: string };
  pauseBehavior(id: string): boolean;
  resumeBehavior(id: string): boolean;
  removeBehavior(id: string): boolean;
  listBehaviors(): readonly BehaviorRuleState[];
  setActorPose(entityId: EntityId, positionMeters: Vec3, velocityMetersPerSecond?: Vec3): void;
  readActorPose(entityId: EntityId): { readonly positionMeters: Vec3; readonly velocityMetersPerSecond: Vec3; readonly headingRadians: number } | null;
  registerPlatform(platform: MovingPlatformDef): void;
  stepRider(riderFeetMeters: Vec3, riderVelocityMetersPerSecond: Vec3, wantsJumpOff: boolean, simTick: number): RiderStepResult;
  startTimedAction(request: TimedActionRequest, simTick: number): boolean;
  upsertZoneRule(rule: SpatialZoneRule): void;
  removeZoneRule(id: string): boolean;
  evaluateZonesAt(
    actorId: EntityId,
    feetMeters: Vec3,
    waterDepthMeters: number,
    simTick: number,
  ): {
    readonly effectiveGravityScale: number;
    readonly effectiveSpeedMultiplier: number;
    readonly accelerationBonus: Vec3;
    readonly portalTeleportTo: Vec3 | null;
    readonly portalStatus: 'none' | 'teleported' | 'cooldown' | 'exit-blocked';
  };
  exportPersistentState(): string;
  restorePersistentState(serialized: string): void;
}

export const BehaviorService = defineService<BehaviorService>('behavior@1');
