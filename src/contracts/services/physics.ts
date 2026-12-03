import { defineRegistry, defineService } from '../kernel.ts';
import type { Aabb, BodyKind, EntityId, Vec3 } from '../world.ts';

export interface CompoundShapePart {
  readonly shapeId: string;
  readonly kind: 'box' | 'sphere' | 'ramp';
  /** Local bounds in metres relative to the entity origin. */
  readonly localBoundsMeters: { readonly min: Vec3; readonly max: Vec3 };
  readonly densityKgPerM3: number;
  readonly friction?: number;
  readonly restitution?: number;
}

export interface PhysicsBodyRegistration {
  readonly entityId: EntityId;
  readonly kind: BodyKind;
  readonly positionMeters: Vec3;
  readonly yawRadians?: number;
  /** At most 16 shapes per compound body (`PH-02`). */
  readonly shapes: readonly CompoundShapePart[];
  readonly ccd?: boolean;
}

export interface PhysicsBodySnapshot {
  readonly entityId: EntityId;
  readonly kind: BodyKind;
  readonly positionMeters: Vec3;
  readonly rotationQuat: readonly [number, number, number, number];
  readonly linearVelocityMetersPerSecond: Vec3;
  readonly angularVelocityRadiansPerSecond: Vec3;
  readonly massKg: number;
  readonly shapeCount: number;
  readonly sleeping: boolean;
}

export interface TriggerTransitionEvent {
  readonly kind: 'enter' | 'exit';
  readonly triggerId: EntityId;
  readonly actorId: EntityId;
  readonly simTick: number;
  readonly worldRevision: number;
}

export interface CapsuleTraversalSpec {
  readonly radiusMeters: number;
  readonly totalHeightMeters: number;
  readonly crouchHeightMeters?: number;
  readonly maxStepUpMeters?: number;
  readonly maxJumpGapMeters?: number;
}

export interface TraversalCheckRequest {
  readonly fromFeetMeters: Vec3;
  readonly toFeetMeters: Vec3;
  readonly capsule?: CapsuleTraversalSpec;
  readonly solidBoxesMeters: readonly { readonly min: Vec3; readonly max: Vec3; readonly isStairSlope?: boolean }[];
}

export interface TraversalCheckResult {
  readonly traversable: boolean;
  readonly mode: 'walk' | 'step-up' | 'stair-slope' | 'crouch' | 'jump' | 'blocked';
  readonly minHeadroomMeters: number;
  readonly minWidthMeters: number;
  readonly blockedAtMeters?: Vec3;
  readonly reason?: 'HEADROOM_TOO_LOW' | 'WIDTH_TOO_NARROW' | 'STEP_TOO_HIGH' | 'GAP_TOO_WIDE' | 'START_OCCUPIED';
}

export interface BodyKindDriver {
  readonly kind: string;
  computeMassKg(shapes: readonly CompoundShapePart[]): number;
}

export const BodyKinds = defineRegistry<string, BodyKindDriver>('body-kinds@1');

/**
 * Deterministic fixed-step rigid body, compound mass, trigger event & capsule traversal service (`PH-02..04`, `QS-05`).
 */
export interface PhysicsService {
  upsertBody(spec: PhysicsBodyRegistration, worldRevision: number):
    { readonly ok: true; readonly snapshot: PhysicsBodySnapshot } |
    { readonly ok: false; readonly code: 'SHAPE_LIMIT_EXCEEDED' | 'INVALID_SHAPE' | 'ZERO_VOLUME'; readonly message: string };
  setBodyKind(entityId: EntityId, kind: BodyKind, worldRevision: number): boolean;
  removeBody(entityId: EntityId): boolean;
  applyImpulse(entityId: EntityId, impulseNewtonsSeconds: Vec3, torqueImpulse?: Vec3): boolean;
  applyForce(entityId: EntityId, forceNewtons: Vec3): boolean;
  setLinearVelocity(entityId: EntityId, velocityMetersPerSecond: Vec3): boolean;
  readBody(entityId: EntityId): PhysicsBodySnapshot | null;
  drainTriggerEvents(): readonly TriggerTransitionEvent[];
  exportBodies(): readonly PhysicsBodySnapshot[];
  restoreBodies(snapshots: readonly PhysicsBodySnapshot[], worldRevision: number): void;
  setStaticWorldBoxes(boxes: readonly Aabb[], cellSizeMeters?: number): void;
  canTraverse(request: TraversalCheckRequest): TraversalCheckResult;
}

export const PhysicsService = defineService<PhysicsService>('physics@1');
