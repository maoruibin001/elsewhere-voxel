import { defineService } from './kernel.ts';
import type { Aabb, Vec3 } from './world.ts';

export type Quat = readonly [number, number, number, number];

export const autonomousMotionSchemaVersion = 1 as const;

export const ponyTemplateId = 'pony-v1' as const;
export const ponyV2TemplateId = 'pony-v2' as const;
export const ponyTemplateIds = [ponyTemplateId, ponyV2TemplateId] as const;
export const ponySizes = ['small', 'standard'] as const;
export type PonySize = (typeof ponySizes)[number];
export const ponyMotionModes = ['static', 'walk', 'trot'] as const;
export type PonyMotionMode = (typeof ponyMotionModes)[number];

export const ponyLegPartIds = ['front-left', 'front-right', 'rear-left', 'rear-right'] as const;
export type PonyLegPartId = (typeof ponyLegPartIds)[number];
export type PonyPartRole = 'body' | 'mane' | 'muzzle' | 'hoof';

export interface PonyV2PartSpec {
  readonly id: string;
  readonly min: Vec3;
  readonly max: Vec3;
  readonly role: PonyPartRole;
  readonly leg?: PonyLegPartId;
}

/** Canonical pony-v1 layout matching src/command/planner/structure-templates.ts verbatim (preserved for legacy saves). */
export const ponyGeometry = [
  { id: 'front-left', min: [-1, 0, 1], max: [0, 2, 2] },
  { id: 'front-right', min: [1, 0, 1], max: [2, 2, 2] },
  { id: 'rear-left', min: [-1, 0, -2], max: [0, 2, -1] },
  { id: 'rear-right', min: [1, 0, -2], max: [2, 2, -1] },
  { id: 'torso', min: [-1, 2, -2], max: [2, 4, 2] },
  { id: 'neck', min: [0, 4, 1], max: [1, 5, 2] },
  { id: 'head', min: [-1, 4, 2], max: [2, 5, 3] },
  { id: 'muzzle', min: [0, 4, 3], max: [1, 5, 4] },
  { id: 'left-ear', min: [-1, 5, 2], max: [0, 6, 3] },
  { id: 'right-ear', min: [1, 5, 2], max: [2, 6, 3] },
  { id: 'mane', min: [0, 4, 0], max: [1, 5, 1] },
  { id: 'tail', min: [0, 1, -4], max: [1, 4, -2] },
] as const;

export const ponyStandardX: readonly number[] = [-2, 0, 1, 3];
export const ponyStandardY: readonly number[] = [0, 1, 3, 4, 6, 8, 9];
export const ponyStandardZ: readonly number[] = [-5, -4, -3, -2, 0, 1, 3, 4, 6];

/** Natural-proportion pony-v2 layouts (0.25 m cells, disjoint boxes, grounded dark hooves, tapered neck/head/tail). */
export const ponyV2Geometries: Readonly<Record<PonySize, readonly PonyV2PartSpec[]>> = {
  standard: [
    { id: 'front-left-hoof', min: [-1, 0, 1], max: [0, 1, 2], role: 'hoof', leg: 'front-left' },
    { id: 'front-left-leg', min: [-1, 1, 1], max: [0, 3, 2], role: 'body', leg: 'front-left' },
    { id: 'front-right-hoof', min: [1, 0, 1], max: [2, 1, 2], role: 'hoof', leg: 'front-right' },
    { id: 'front-right-leg', min: [1, 1, 1], max: [2, 3, 2], role: 'body', leg: 'front-right' },
    { id: 'rear-left-hoof', min: [-1, 0, -3], max: [0, 1, -2], role: 'hoof', leg: 'rear-left' },
    { id: 'rear-left-leg', min: [-1, 1, -3], max: [0, 3, -2], role: 'body', leg: 'rear-left' },
    { id: 'rear-right-hoof', min: [1, 0, -3], max: [2, 1, -2], role: 'hoof', leg: 'rear-right' },
    { id: 'rear-right-leg', min: [1, 1, -3], max: [2, 3, -2], role: 'body', leg: 'rear-right' },
    { id: 'shoulders', min: [-1, 3, 1], max: [2, 5, 2], role: 'body' },
    { id: 'chest', min: [0, 4, 2], max: [1, 5, 3], role: 'body' },
    { id: 'barrel', min: [-1, 3, -2], max: [2, 5, 1], role: 'body' },
    { id: 'hindquarters', min: [-1, 3, -3], max: [2, 5, -2], role: 'body' },
    { id: 'rump', min: [0, 4, -4], max: [1, 5, -3], role: 'body' },
    { id: 'withers', min: [0, 5, 1], max: [1, 6, 2], role: 'body' },
    { id: 'neck', min: [0, 5, 2], max: [1, 6, 3], role: 'body' },
    { id: 'mane-lower', min: [0, 5, 0], max: [1, 6, 1], role: 'mane' },
    { id: 'mane-upper', min: [0, 6, 1], max: [1, 7, 2], role: 'mane' },
    { id: 'head', min: [0, 6, 2], max: [1, 7, 4], role: 'body' },
    { id: 'muzzle', min: [0, 5, 3], max: [1, 6, 5], role: 'muzzle' },
    { id: 'ears', min: [0, 7, 2], max: [1, 8, 3], role: 'body' },
    { id: 'tail', min: [0, 2, -5], max: [1, 5, -4], role: 'mane' },
  ],
  small: [
    { id: 'front-left-hoof', min: [-1, 0, 1], max: [0, 1, 2], role: 'hoof', leg: 'front-left' },
    { id: 'front-left-leg', min: [-1, 1, 1], max: [0, 2, 2], role: 'body', leg: 'front-left' },
    { id: 'front-right-hoof', min: [1, 0, 1], max: [2, 1, 2], role: 'hoof', leg: 'front-right' },
    { id: 'front-right-leg', min: [1, 1, 1], max: [2, 2, 2], role: 'body', leg: 'front-right' },
    { id: 'rear-left-hoof', min: [-1, 0, -2], max: [0, 1, -1], role: 'hoof', leg: 'rear-left' },
    { id: 'rear-left-leg', min: [-1, 1, -2], max: [0, 2, -1], role: 'body', leg: 'rear-left' },
    { id: 'rear-right-hoof', min: [1, 0, -2], max: [2, 1, -1], role: 'hoof', leg: 'rear-right' },
    { id: 'rear-right-leg', min: [1, 1, -2], max: [2, 2, -1], role: 'body', leg: 'rear-right' },
    { id: 'shoulders', min: [-1, 2, 1], max: [2, 4, 2], role: 'body' },
    { id: 'chest', min: [0, 3, 2], max: [1, 4, 3], role: 'body' },
    { id: 'barrel', min: [-1, 2, -1], max: [2, 4, 1], role: 'body' },
    { id: 'hindquarters', min: [-1, 2, -2], max: [2, 4, -1], role: 'body' },
    { id: 'rump', min: [0, 3, -3], max: [1, 4, -2], role: 'body' },
    { id: 'withers', min: [0, 4, 1], max: [1, 5, 2], role: 'body' },
    { id: 'neck', min: [0, 4, 2], max: [1, 5, 3], role: 'body' },
    { id: 'mane-lower', min: [0, 4, 0], max: [1, 5, 1], role: 'mane' },
    { id: 'mane-upper', min: [0, 5, 1], max: [1, 6, 2], role: 'mane' },
    { id: 'head', min: [0, 5, 2], max: [1, 6, 4], role: 'body' },
    { id: 'muzzle', min: [0, 4, 3], max: [1, 5, 4], role: 'muzzle' },
    { id: 'ears', min: [0, 6, 2], max: [1, 7, 3], role: 'body' },
    { id: 'tail', min: [0, 1, -4], max: [1, 4, -3], role: 'mane' },
  ],
};

export const ponyV2Bounds: Readonly<Record<PonySize, Aabb>> = {
  standard: { min: [-1, 0, -5], max: [2, 8, 5] },
  small: { min: [-1, 0, -4], max: [2, 7, 4] },
};

export const birdTemplateId = 'bird-v1' as const;
export const birdTemplateBounds: Aabb = { min: [-4, 0, -3], max: [5, 3, 4] };
export const birdMotionModes = ['static', 'orbit', 'figure8'] as const;
export type BirdMotionMode = (typeof birdMotionModes)[number];
export const birdWingPartIds = ['left-wing', 'right-wing'] as const;
export type BirdWingPartId = (typeof birdWingPartIds)[number];

/** Canonical low-altitude voxel bird layout with disjoint quarter-metre boxes. */
export const birdGeometry = [
  { id: 'torso', min: [0, 0, -1], max: [1, 2, 2], materialId: 'plaster' },
  { id: 'head', min: [0, 1, 2], max: [1, 3, 3], materialId: 'clay' },
  { id: 'beak', min: [0, 1, 3], max: [1, 2, 4], materialId: 'brass' },
  { id: 'tail', min: [0, 1, -3], max: [1, 2, -1], materialId: 'slate' },
  { id: 'left-wing', min: [-4, 1, -1], max: [0, 2, 1], materialId: 'plaster' },
  { id: 'right-wing', min: [1, 1, -1], max: [5, 2, 1], materialId: 'plaster' },
] as const;

export type AutonomousMotionGaitStyle = 'walk' | 'trot';
export type AutonomousMotionFlightPattern = 'orbit' | 'figure8';
export type AutonomousMotionActorState = 'static' | 'moving' | 'turning' | 'stopped' | 'blocked';

export interface StaticMotionIntent {
  readonly kind: 'static';
}

export interface GroundGaitMotionIntent {
  readonly kind: 'ground-gait';
  readonly gaitStyle: AutonomousMotionGaitStyle;
  readonly speedMetersPerSecond: number;
  readonly roamRadiusMeters: number;
  readonly turnRateRadPerSec: number;
  readonly stridePeriodTicks: number;
  readonly stopWhenBlockedTicks: number;
}

export interface LowFlightMotionIntent {
  readonly kind: 'low-flight';
  readonly pattern: AutonomousMotionFlightPattern;
  readonly altitudeMeters: number;
  readonly radiusMeters: number;
  readonly periodTicks: number;
  readonly flapPeriodTicks: number;
  readonly bobAmplitudeMeters: number;
}

export type AutonomousMotionIntent =
  | StaticMotionIntent
  | GroundGaitMotionIntent
  | LowFlightMotionIntent;

export const defaultStaticMotionIntent: StaticMotionIntent = Object.freeze({ kind: 'static' });

export const defaultPonyWalkIntent: GroundGaitMotionIntent = Object.freeze({
  kind: 'ground-gait',
  gaitStyle: 'walk',
  speedMetersPerSecond: 0.95,
  roamRadiusMeters: 3.5,
  turnRateRadPerSec: 1.8,
  stridePeriodTicks: 48,
  stopWhenBlockedTicks: 45,
});

export const defaultPonyTrotIntent: GroundGaitMotionIntent = Object.freeze({
  kind: 'ground-gait',
  gaitStyle: 'trot',
  speedMetersPerSecond: 1.85,
  roamRadiusMeters: 5.0,
  turnRateRadPerSec: 2.2,
  stridePeriodTicks: 30,
  stopWhenBlockedTicks: 45,
});

export const defaultBirdFlightIntent: LowFlightMotionIntent = Object.freeze({
  kind: 'low-flight',
  pattern: 'orbit',
  altitudeMeters: 3.2,
  radiusMeters: 2.8,
  periodTicks: 240,
  flapPeriodTicks: 18,
  bobAmplitudeMeters: 0.18,
});

export type MotionIntentValidation =
  | { readonly ok: true; readonly intent: AutonomousMotionIntent }
  | { readonly ok: false; readonly reason: 'INVALID_INTENT'; readonly message: string };

const staticKeys = new Set(['kind']);
const groundGaitKeys = new Set([
  'kind', 'gaitStyle', 'speedMetersPerSecond', 'roamRadiusMeters',
  'turnRateRadPerSec', 'stridePeriodTicks', 'stopWhenBlockedTicks',
]);
const lowFlightKeys = new Set([
  'kind', 'pattern', 'altitudeMeters', 'radiusMeters',
  'periodTicks', 'flapPeriodTicks', 'bobAmplitudeMeters',
]);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readBoundedNumber(
  value: unknown,
  fallback: number,
  min: number,
  max: number,
  field: string,
  integerOnly = false,
): { readonly ok: true; readonly value: number } | { readonly ok: false; readonly message: string } {
  if (value === undefined) return { ok: true, value: fallback };
  if (typeof value !== 'number' || !Number.isFinite(value)) return { ok: false, message: `${field} must be finite` };
  if (integerOnly && !Number.isSafeInteger(value)) return { ok: false, message: `${field} must be an integer` };
  if (value < min || value > max) return { ok: false, message: `${field} must be within [${min}, ${max}]` };
  return { ok: true, value };
}

/** Strictly validates a model-selected constrained motion intent; rejects scripts and out-of-range fields. */
export function validateAutonomousMotionIntent(value: unknown): MotionIntentValidation {
  if (!isPlainObject(value)) return { ok: false, reason: 'INVALID_INTENT', message: 'Motion intent must be an object' };
  const keys = Object.keys(value);
  if (value.kind === 'static') {
    if (keys.some((k) => !staticKeys.has(k))) {
      return { ok: false, reason: 'INVALID_INTENT', message: 'Static intent accepts no extra fields' };
    }
    return { ok: true, intent: defaultStaticMotionIntent };
  }
  if (value.kind === 'ground-gait') {
    if (keys.some((k) => !groundGaitKeys.has(k))) {
      return { ok: false, reason: 'INVALID_INTENT', message: 'Unsupported ground-gait field' };
    }
    const rawStyle = value.gaitStyle ?? 'walk';
    if (rawStyle !== 'walk' && rawStyle !== 'trot') {
      return { ok: false, reason: 'INVALID_INTENT', message: 'gaitStyle must be walk or trot' };
    }
    const d = rawStyle === 'trot' ? defaultPonyTrotIntent : defaultPonyWalkIntent;
    const speed = readBoundedNumber(value.speedMetersPerSecond, d.speedMetersPerSecond, 0.35, 3.2, 'speedMetersPerSecond');
    if (!speed.ok) return { ok: false, reason: 'INVALID_INTENT', message: speed.message };
    const radius = readBoundedNumber(value.roamRadiusMeters, d.roamRadiusMeters, 1.2, 10.0, 'roamRadiusMeters');
    if (!radius.ok) return { ok: false, reason: 'INVALID_INTENT', message: radius.message };
    const turnRate = readBoundedNumber(value.turnRateRadPerSec, d.turnRateRadPerSec, 0.6, 3.6, 'turnRateRadPerSec');
    if (!turnRate.ok) return { ok: false, reason: 'INVALID_INTENT', message: turnRate.message };
    const stride = readBoundedNumber(value.stridePeriodTicks, d.stridePeriodTicks, 20, 90, 'stridePeriodTicks', true);
    if (!stride.ok) return { ok: false, reason: 'INVALID_INTENT', message: stride.message };
    const stopTicks = readBoundedNumber(value.stopWhenBlockedTicks, d.stopWhenBlockedTicks, 15, 180, 'stopWhenBlockedTicks', true);
    if (!stopTicks.ok) return { ok: false, reason: 'INVALID_INTENT', message: stopTicks.message };
    return {
      ok: true,
      intent: {
        kind: 'ground-gait',
        gaitStyle: rawStyle,
        speedMetersPerSecond: speed.value,
        roamRadiusMeters: radius.value,
        turnRateRadPerSec: turnRate.value,
        stridePeriodTicks: stride.value,
        stopWhenBlockedTicks: stopTicks.value,
      },
    };
  }
  if (value.kind === 'low-flight') {
    if (keys.some((k) => !lowFlightKeys.has(k))) {
      return { ok: false, reason: 'INVALID_INTENT', message: 'Unsupported low-flight field' };
    }
    const rawPattern = value.pattern ?? 'orbit';
    if (rawPattern !== 'orbit' && rawPattern !== 'figure8') {
      return { ok: false, reason: 'INVALID_INTENT', message: 'pattern must be orbit or figure8' };
    }
    const alt = readBoundedNumber(value.altitudeMeters, defaultBirdFlightIntent.altitudeMeters, 1.8, 7.5, 'altitudeMeters');
    if (!alt.ok) return { ok: false, reason: 'INVALID_INTENT', message: alt.message };
    const rad = readBoundedNumber(value.radiusMeters, defaultBirdFlightIntent.radiusMeters, 1.5, 8.0, 'radiusMeters');
    if (!rad.ok) return { ok: false, reason: 'INVALID_INTENT', message: rad.message };
    const period = readBoundedNumber(value.periodTicks, defaultBirdFlightIntent.periodTicks, 120, 600, 'periodTicks', true);
    if (!period.ok) return { ok: false, reason: 'INVALID_INTENT', message: period.message };
    const flap = readBoundedNumber(value.flapPeriodTicks, defaultBirdFlightIntent.flapPeriodTicks, 10, 48, 'flapPeriodTicks', true);
    if (!flap.ok) return { ok: false, reason: 'INVALID_INTENT', message: flap.message };
    const bob = readBoundedNumber(value.bobAmplitudeMeters, defaultBirdFlightIntent.bobAmplitudeMeters, 0, 0.45, 'bobAmplitudeMeters');
    if (!bob.ok) return { ok: false, reason: 'INVALID_INTENT', message: bob.message };
    return {
      ok: true,
      intent: {
        kind: 'low-flight',
        pattern: rawPattern,
        altitudeMeters: alt.value,
        radiusMeters: rad.value,
        periodTicks: period.value,
        flapPeriodTicks: flap.value,
        bobAmplitudeMeters: bob.value,
      },
    };
  }
  return { ok: false, reason: 'INVALID_INTENT', message: 'Unsupported motion intent kind' };
}

export function birdCorridorBounds(initialBounds: Aabb, intent: LowFlightMotionIntent = defaultBirdFlightIntent): Aabb {
  const cx = (initialBounds.min[0] + initialBounds.max[0]) * 0.5;
  const cz = (initialBounds.min[2] + initialBounds.max[2]) * 0.5;
  const halfDiag = Math.hypot((initialBounds.max[0] - initialBounds.min[0]) * 0.5, (initialBounds.max[2] - initialBounds.min[2]) * 0.5);
  const h = intent.radiusMeters + halfDiag;
  const v = intent.bobAmplitudeMeters + 0.15;
  return { min: [cx - h, initialBounds.min[1] - v, cz - h], max: [cx + h, initialBounds.max[1] + v, cz + h] };
}

export function ponyRoamCorridorBounds(initialBounds: Aabb, intent: GroundGaitMotionIntent = defaultPonyWalkIntent): Aabb {
  const pad = Math.min(intent.roamRadiusMeters, 1.5);
  return { min: [initialBounds.min[0] - pad, initialBounds.min[1], initialBounds.min[2] - pad], max: [initialBounds.max[0] + pad, initialBounds.max[1] + 0.2, initialBounds.max[2] + pad] };
}

export interface AutonomousMotionActorRegistration {
  readonly structureId: string;
  readonly intent: AutonomousMotionIntent;
  readonly originMeters: Vec3;
  readonly halfExtentsMeters: Vec3;
  readonly yawQuarter: 0 | 1 | 2 | 3;
  readonly seed?: number;
}

export interface AutonomousMotionSweepResult {
  readonly ok: boolean;
  readonly blocked: boolean;
  readonly hitFraction?: number;
}

export interface AutonomousMotionRecord {
  readonly structureId: string;
  readonly intent: AutonomousMotionIntent;
  readonly originMeters: Vec3;
  readonly halfExtentsMeters: Vec3;
  readonly yawQuarter: 0 | 1 | 2 | 3;
  readonly seed: number;
  readonly positionMeters: Vec3;
  readonly headingRadians: number;
  readonly rollRadians: number;
  readonly bobOffsetMeters: number;
  readonly phaseTick: number;
  readonly state: AutonomousMotionActorState;
  readonly blockedTicks: number;
  readonly waypointIndex: number;
}

/**
 * Host physics, terrain, and render-sync adapter.
 * Driven exclusively by the kernel's `motion.fixed-step` system (single fixed-clock owner).
 */
export interface AutonomousMotionHost {
  sampleGroundHeight(xMeters: number, zMeters: number): number | null;
  sweepAabb(
    originMeters: Vec3,
    motionMeters: Vec3,
    halfExtentsMeters: Vec3,
    excludeStructureId: string,
  ): AutonomousMotionSweepResult;
  readonly worldBoundsMeters?: Aabb;
  /** Optional zero-allocation callback invoked by `motion.fixed-step` after each actor updates. */
  onActorStepped?(record: Readonly<AutonomousMotionRecord>, simTick: number): void;
}

export interface AutonomousMotionSnapshot {
  readonly schemaVersion: 1;
  readonly lastSimTick: number;
  readonly actors: readonly AutonomousMotionRecord[];
}

export interface AutonomousMotionService {
  /** Binds the active scene host and returns a monotonic ownership token (0 when clearing with null). */
  bindHost(host: AutonomousMotionHost | null): number;
  /** Releases the active host only when ownerToken matches the current active generation. */
  unbindHost(ownerToken: number): boolean;
  upsertActor(
    registration: AutonomousMotionActorRegistration,
  ): { readonly ok: true; readonly record: AutonomousMotionRecord } | { readonly ok: false; readonly message: string };
  removeActor(structureId: string): boolean;
  readActor(structureId: string): AutonomousMotionRecord | null;
  listActors(): readonly AutonomousMotionRecord[];
  exportSnapshot(): AutonomousMotionSnapshot;
  restoreSnapshot(snapshot: unknown): { readonly ok: true } | { readonly ok: false; readonly message: string };
  serialize(): string;
  deserialize(serialized: string): { readonly ok: true } | { readonly ok: false; readonly message: string };
}

export const AutonomousMotionService = defineService<AutonomousMotionService>('autonomous-motion@1');
