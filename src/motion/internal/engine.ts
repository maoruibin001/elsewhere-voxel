// @deterministic
import {
  autonomousMotionSchemaVersion,
  validateAutonomousMotionIntent,
  type AutonomousMotionActorRegistration,
  type AutonomousMotionActorState,
  type AutonomousMotionHost,
  type AutonomousMotionIntent,
  type AutonomousMotionRecord,
  type AutonomousMotionService,
  type AutonomousMotionSnapshot,
  type GroundGaitMotionIntent,
  type LowFlightMotionIntent,
} from '../../contracts/autonomous-motion.ts';
import type { Aabb, Vec3 } from '../../contracts/world.ts';

const FIXED_DT = 1 / 60;
const TWO_PI = Math.PI * 2;
const MAX_CLIMB_STEP_METERS = 0.55;
const MIN_FLIGHT_GROUND_CLEARANCE_METERS = 1.5;
const WAYPOINT_ARRIVAL_RADIUS_METERS = 0.35;
const STEER_CANDIDATE_OFFSETS_RAD: readonly number[] = [
  0,
  Math.PI * 0.2,
  -Math.PI * 0.2,
  Math.PI * 0.42,
  -Math.PI * 0.42,
  Math.PI * 0.65,
  -Math.PI * 0.65,
  Math.PI,
];

interface MutableActor {
  readonly structureId: string;
  intent: AutonomousMotionIntent;
  originMeters: [number, number, number];
  halfExtentsMeters: [number, number, number];
  yawQuarter: 0 | 1 | 2 | 3;
  seed: number;
  positionMeters: [number, number, number];
  headingRadians: number;
  rollRadians: number;
  bobOffsetMeters: number;
  phaseTick: number;
  state: AutonomousMotionActorState;
  blockedTicks: number;
  waypointIndex: number;
}

interface FlightScratch {
  x: number;
  y: number;
  z: number;
  headingRad: number;
  rollRad: number;
  bobMeters: number;
}

function hashSeed(input: string): number {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  return hash || 1;
}

/** @hot */
function wrapAngle(rad: number): number {
  let wrapped = (rad + Math.PI) % TWO_PI;
  if (wrapped < 0) wrapped += TWO_PI;
  return wrapped - Math.PI;
}

/** @hot */
function withinWorldBounds(x: number, y: number, z: number, halfExtents: Vec3, bounds?: Aabb): boolean {
  if (!bounds) return true;
  return (
    x - halfExtents[0] >= bounds.min[0] &&
    x + halfExtents[0] <= bounds.max[0] &&
    y - halfExtents[1] >= bounds.min[1] &&
    y + halfExtents[1] <= bounds.max[1] &&
    z - halfExtents[2] >= bounds.min[2] &&
    z + halfExtents[2] <= bounds.max[2]
  );
}

function cloneRecord(actor: MutableActor): AutonomousMotionRecord {
  return {
    structureId: actor.structureId,
    intent: actor.intent,
    originMeters: [actor.originMeters[0], actor.originMeters[1], actor.originMeters[2]],
    halfExtentsMeters: [actor.halfExtentsMeters[0], actor.halfExtentsMeters[1], actor.halfExtentsMeters[2]],
    yawQuarter: actor.yawQuarter,
    seed: actor.seed,
    positionMeters: [actor.positionMeters[0], actor.positionMeters[1], actor.positionMeters[2]],
    headingRadians: actor.headingRadians,
    rollRadians: actor.rollRadians,
    bobOffsetMeters: actor.bobOffsetMeters,
    phaseTick: actor.phaseTick,
    state: actor.state,
    blockedTicks: actor.blockedTicks,
    waypointIndex: actor.waypointIndex,
  };
}

/** @hot */
function writePonyWaypoint(actor: MutableActor, intent: GroundGaitMotionIntent, out: [number, number]): void {
  const baseAngle = (actor.seed % 360) * (Math.PI / 180);
  const angle = baseAngle + (actor.waypointIndex % 4) * (Math.PI / 2);
  const radius = intent.roamRadiusMeters * 0.78;
  out[0] = actor.originMeters[0] + Math.cos(angle) * radius;
  out[1] = actor.originMeters[2] + Math.sin(angle) * radius;
}

/** @hot */
function stepGroundGait(
  actor: MutableActor,
  intent: GroundGaitMotionIntent,
  host: AutonomousMotionHost | null,
  scratchMotion: [number, number, number],
  scratchWaypoint: [number, number],
): void {
  writePonyWaypoint(actor, intent, scratchWaypoint);
  const distToTarget = Math.hypot(scratchWaypoint[0] - actor.positionMeters[0], scratchWaypoint[1] - actor.positionMeters[2]);
  if (distToTarget <= WAYPOINT_ARRIVAL_RADIUS_METERS) {
    actor.waypointIndex = (actor.waypointIndex + 1) % 4;
    writePonyWaypoint(actor, intent, scratchWaypoint);
  }

  const desiredHeading = Math.atan2(scratchWaypoint[0] - actor.positionMeters[0], scratchWaypoint[1] - actor.positionMeters[2]);
  const maxTurnStep = intent.turnRateRadPerSec * FIXED_DT;
  const headingDelta = wrapAngle(desiredHeading - actor.headingRadians);
  const clampedTurn = Math.max(-maxTurnStep, Math.min(maxTurnStep, headingDelta));
  const preferredHeading = wrapAngle(actor.headingRadians + clampedTurn);

  const stepDistance = intent.speedMetersPerSecond * FIXED_DT;
  const preferredSign = (actor.seed & 1) === 0 ? 1 : -1;
  const curX = actor.positionMeters[0];
  const curY = actor.positionMeters[1];
  const curZ = actor.positionMeters[2];
  const currentGroundY = curY - actor.halfExtentsMeters[1];

  let moved = false;
  for (let i = 0; i < STEER_CANDIDATE_OFFSETS_RAD.length; i++) {
    const rawOffset = STEER_CANDIDATE_OFFSETS_RAD[i]!;
    const offset = rawOffset === 0 || rawOffset === Math.PI ? rawOffset : rawOffset * preferredSign;
    const candidateHeading = wrapAngle(preferredHeading + offset);
    const candX = curX + Math.sin(candidateHeading) * stepDistance;
    const candZ = curZ + Math.cos(candidateHeading) * stepDistance;

    let candY = curY;
    if (host) {
      const groundY = host.sampleGroundHeight(candX, candZ);
      if (groundY === null || !Number.isFinite(groundY)) continue;
      if (Math.abs(groundY - currentGroundY) > MAX_CLIMB_STEP_METERS) continue;
      candY = groundY + actor.halfExtentsMeters[1];
    }

    if (!withinWorldBounds(candX, candY, candZ, actor.halfExtentsMeters, host?.worldBoundsMeters)) continue;

    if (host) {
      scratchMotion[0] = candX - curX;
      scratchMotion[1] = candY - curY;
      scratchMotion[2] = candZ - curZ;
      const sweep = host.sweepAabb(actor.positionMeters, scratchMotion, actor.halfExtentsMeters, actor.structureId);
      if (!sweep.ok || sweep.blocked) continue;
    }

    actor.positionMeters[0] = candX;
    actor.positionMeters[1] = candY;
    actor.positionMeters[2] = candZ;
    actor.headingRadians = candidateHeading;
    actor.rollRadians = 0;
    actor.phaseTick += 1;
    const strideAngle = ((actor.phaseTick % intent.stridePeriodTicks) * TWO_PI) / intent.stridePeriodTicks;
    actor.bobOffsetMeters = Math.abs(Math.sin(strideAngle)) * (intent.gaitStyle === 'trot' ? 0.042 : 0.024);
    actor.blockedTicks = 0;
    actor.state = i > 0 ? 'turning' : 'moving';
    moved = true;
    break;
  }

  if (!moved) {
    actor.blockedTicks += 1;
    actor.bobOffsetMeters = 0;
    actor.rollRadians = 0;
    if (actor.blockedTicks >= intent.stopWhenBlockedTicks) {
      actor.state = 'stopped';
    } else {
      actor.state = 'blocked';
      if (actor.blockedTicks === Math.max(4, Math.floor(intent.stopWhenBlockedTicks / 2))) {
        actor.waypointIndex = (actor.waypointIndex + 1) % 4;
      }
      actor.headingRadians = wrapAngle(actor.headingRadians + preferredSign * maxTurnStep);
    }
  }
}

/** @hot */
function writeLowFlightSample(
  origin: Vec3,
  intent: LowFlightMotionIntent,
  phaseTick: number,
  seed: number,
  out: FlightScratch,
): void {
  const basePhase = ((seed % 360) * Math.PI) / 180;
  const u = ((phaseTick % intent.periodTicks) * TWO_PI) / intent.periodTicks + basePhase;
  const flapAngle = ((phaseTick % intent.flapPeriodTicks) * TWO_PI) / intent.flapPeriodTicks;
  const bobMeters = Math.sin(flapAngle) * intent.bobAmplitudeMeters;

  let x: number;
  let z: number;
  let vx: number;
  let vz: number;
  let rollRad: number;

  if (intent.pattern === 'figure8') {
    x = origin[0] + intent.radiusMeters * Math.sin(u);
    z = origin[2] + intent.radiusMeters * Math.sin(u) * Math.cos(u);
    vx = intent.radiusMeters * Math.cos(u);
    vz = intent.radiusMeters * (Math.cos(u) * Math.cos(u) - Math.sin(u) * Math.sin(u));
    rollRad = Math.sin(2 * u) * 0.24;
  } else {
    const cx = origin[0] - intent.radiusMeters * Math.cos(basePhase);
    const cz = origin[2] - intent.radiusMeters * Math.sin(basePhase);
    x = cx + intent.radiusMeters * Math.cos(u);
    z = cz + intent.radiusMeters * Math.sin(u);
    vx = -intent.radiusMeters * Math.sin(u);
    vz = intent.radiusMeters * Math.cos(u);
    rollRad = -0.22;
  }

  out.x = x;
  out.y = origin[1] + bobMeters;
  out.z = z;
  out.headingRad = wrapAngle(Math.atan2(vx, vz));
  out.rollRad = rollRad;
  out.bobMeters = bobMeters;
}

/** @hot */
function stepLowFlight(
  actor: MutableActor,
  intent: LowFlightMotionIntent,
  host: AutonomousMotionHost | null,
  scratchMotion: [number, number, number],
  scratchFlight: FlightScratch,
): void {
  const nextPhase = actor.phaseTick + 1;
  writeLowFlightSample(actor.originMeters, intent, nextPhase, actor.seed, scratchFlight);
  let targetY = scratchFlight.y;

  if (host) {
    const groundY = host.sampleGroundHeight(scratchFlight.x, scratchFlight.z);
    if (groundY === null || !Number.isFinite(groundY)) {
      actor.blockedTicks += 1;
      actor.state = 'blocked';
      return;
    }
    const minSafeY = groundY + Math.max(MIN_FLIGHT_GROUND_CLEARANCE_METERS, intent.altitudeMeters * 0.5) + actor.halfExtentsMeters[1];
    if (targetY < minSafeY) targetY = minSafeY;
  }

  if (!withinWorldBounds(scratchFlight.x, targetY, scratchFlight.z, actor.halfExtentsMeters, host?.worldBoundsMeters)) {
    actor.blockedTicks += 1;
    actor.state = 'blocked';
    return;
  }

  if (host) {
    scratchMotion[0] = scratchFlight.x - actor.positionMeters[0];
    scratchMotion[1] = targetY - actor.positionMeters[1];
    scratchMotion[2] = scratchFlight.z - actor.positionMeters[2];
    const sweep = host.sweepAabb(actor.positionMeters, scratchMotion, actor.halfExtentsMeters, actor.structureId);
    if (!sweep.ok || sweep.blocked) {
      actor.blockedTicks += 1;
      actor.state = 'blocked';
      return;
    }
  }

  actor.positionMeters[0] = scratchFlight.x;
  actor.positionMeters[1] = targetY;
  actor.positionMeters[2] = scratchFlight.z;
  actor.headingRadians = scratchFlight.headingRad;
  actor.rollRadians = scratchFlight.rollRad;
  actor.bobOffsetMeters = scratchFlight.bobMeters;
  actor.phaseTick = nextPhase;
  actor.blockedTicks = 0;
  actor.state = 'moving';
}

function isFiniteVec3(value: unknown): value is Vec3 {
  return (
    Array.isArray(value) &&
    value.length === 3 &&
    typeof value[0] === 'number' &&
    typeof value[1] === 'number' &&
    typeof value[2] === 'number' &&
    Number.isFinite(value[0]) &&
    Number.isFinite(value[1]) &&
    Number.isFinite(value[2])
  );
}

function isValidState(value: unknown): value is AutonomousMotionActorState {
  return value === 'static' || value === 'moving' || value === 'turning' || value === 'stopped' || value === 'blocked';
}

export function createAutonomousMotionEngine(): {
  readonly service: AutonomousMotionService;
  step(simTick: number): void;
} {
  const actors = new Map<string, MutableActor>();
  const orderedActors: MutableActor[] = [];
  const scratchMotion: [number, number, number] = [0, 0, 0];
  const scratchWaypoint: [number, number] = [0, 0];
  const scratchFlight: FlightScratch = { x: 0, y: 0, z: 0, headingRad: 0, rollRad: 0, bobMeters: 0 };

  let host: AutonomousMotionHost | null = null;
  let activeHostToken = 0;
  let lastSimTick = 0;

  function rebuildOrderCache(): void {
    orderedActors.length = 0;
    for (const actor of actors.values()) orderedActors.push(actor);
    orderedActors.sort((a, b) => (a.structureId < b.structureId ? -1 : a.structureId > b.structureId ? 1 : 0));
  }

  /** @hot */
  function step(simTick: number): void {
    lastSimTick = simTick;
    for (let i = 0; i < orderedActors.length; i++) {
      const actor = orderedActors[i]!;
      if (actor.intent.kind === 'static') {
        actor.state = 'static';
        actor.bobOffsetMeters = 0;
        actor.rollRadians = 0;
      } else if (actor.intent.kind === 'ground-gait') {
        stepGroundGait(actor, actor.intent, host, scratchMotion, scratchWaypoint);
      } else {
        stepLowFlight(actor, actor.intent, host, scratchMotion, scratchFlight);
      }
      if (host?.onActorStepped) host.onActorStepped(actor, simTick);
    }
  }

  const service: AutonomousMotionService = {
    bindHost(nextHost) {
      if (nextHost === null) {
        host = null;
        return 0;
      }
      activeHostToken += 1;
      host = nextHost;
      return activeHostToken;
    },

    unbindHost(ownerToken) {
      if (ownerToken > 0 && ownerToken === activeHostToken) {
        host = null;
        return true;
      }
      return false;
    },

    upsertActor(registration: AutonomousMotionActorRegistration) {
      if (!registration || typeof registration.structureId !== 'string' || !registration.structureId.trim()) {
        return { ok: false, message: 'structureId must be a non-empty string' };
      }
      const validated = validateAutonomousMotionIntent(registration.intent);
      if (!validated.ok) return { ok: false, message: validated.message };
      if (!isFiniteVec3(registration.originMeters) || !isFiniteVec3(registration.halfExtentsMeters)) {
        return { ok: false, message: 'originMeters and halfExtentsMeters must be finite Vec3' };
      }
      if (
        registration.halfExtentsMeters[0] <= 0 ||
        registration.halfExtentsMeters[1] <= 0 ||
        registration.halfExtentsMeters[2] <= 0
      ) {
        return { ok: false, message: 'halfExtentsMeters components must be positive' };
      }
      const seed =
        typeof registration.seed === 'number' && Number.isSafeInteger(registration.seed) && registration.seed > 0
          ? registration.seed
          : hashSeed(registration.structureId);
      const mutable: MutableActor = {
        structureId: registration.structureId,
        intent: validated.intent,
        originMeters: [registration.originMeters[0], registration.originMeters[1], registration.originMeters[2]],
        halfExtentsMeters: [
          registration.halfExtentsMeters[0],
          registration.halfExtentsMeters[1],
          registration.halfExtentsMeters[2],
        ],
        yawQuarter: registration.yawQuarter,
        seed,
        positionMeters: [registration.originMeters[0], registration.originMeters[1], registration.originMeters[2]],
        headingRadians: wrapAngle(registration.yawQuarter * (Math.PI / 2)),
        rollRadians: 0,
        bobOffsetMeters: 0,
        phaseTick: 0,
        state: validated.intent.kind === 'static' ? 'static' : 'moving',
        blockedTicks: 0,
        waypointIndex: 0,
      };
      actors.set(registration.structureId, mutable);
      rebuildOrderCache();
      return { ok: true, record: cloneRecord(mutable) };
    },

    removeActor(structureId) {
      const removed = actors.delete(structureId);
      if (removed) rebuildOrderCache();
      return removed;
    },

    readActor(structureId) {
      const actor = actors.get(structureId);
      return actor ? cloneRecord(actor) : null;
    },

    listActors() {
      const result: AutonomousMotionRecord[] = [];
      for (let i = 0; i < orderedActors.length; i++) {
        result.push(cloneRecord(orderedActors[i]!));
      }
      return result;
    },

    exportSnapshot(): AutonomousMotionSnapshot {
      return {
        schemaVersion: autonomousMotionSchemaVersion,
        lastSimTick,
        actors: service.listActors(),
      };
    },

    restoreSnapshot(snapshot: unknown) {
      if (typeof snapshot !== 'object' || snapshot === null || Array.isArray(snapshot)) {
        return { ok: false, message: 'Snapshot must be an object' };
      }
      const record = snapshot as Record<string, unknown>;
      if (record.schemaVersion !== autonomousMotionSchemaVersion) {
        return { ok: false, message: 'Unsupported autonomous motion snapshot schemaVersion' };
      }
      if (typeof record.lastSimTick !== 'number' || !Number.isSafeInteger(record.lastSimTick) || record.lastSimTick < 0) {
        return { ok: false, message: 'Invalid lastSimTick in snapshot' };
      }
      if (!Array.isArray(record.actors)) {
        return { ok: false, message: 'Snapshot actors must be an array' };
      }
      const staged = new Map<string, MutableActor>();
      for (let i = 0; i < record.actors.length; i++) {
        const raw = record.actors[i];
        if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
          return { ok: false, message: `Invalid actor entry at index ${i}` };
        }
        const entry = raw as Record<string, unknown>;
        if (typeof entry.structureId !== 'string' || !entry.structureId.trim() || staged.has(entry.structureId)) {
          return { ok: false, message: `Invalid or duplicate structureId at index ${i}` };
        }
        const intentResult = validateAutonomousMotionIntent(entry.intent);
        if (!intentResult.ok) return { ok: false, message: intentResult.message };
        if (!isFiniteVec3(entry.originMeters) || !isFiniteVec3(entry.halfExtentsMeters) || !isFiniteVec3(entry.positionMeters)) {
          return { ok: false, message: `Invalid vector fields for ${entry.structureId}` };
        }
        if (entry.yawQuarter !== 0 && entry.yawQuarter !== 1 && entry.yawQuarter !== 2 && entry.yawQuarter !== 3) {
          return { ok: false, message: `Invalid yawQuarter for ${entry.structureId}` };
        }
        if (
          typeof entry.seed !== 'number' ||
          !Number.isSafeInteger(entry.seed) ||
          entry.seed <= 0 ||
          typeof entry.headingRadians !== 'number' ||
          !Number.isFinite(entry.headingRadians) ||
          typeof entry.rollRadians !== 'number' ||
          !Number.isFinite(entry.rollRadians) ||
          typeof entry.bobOffsetMeters !== 'number' ||
          !Number.isFinite(entry.bobOffsetMeters) ||
          typeof entry.phaseTick !== 'number' ||
          !Number.isSafeInteger(entry.phaseTick) ||
          entry.phaseTick < 0 ||
          typeof entry.blockedTicks !== 'number' ||
          !Number.isSafeInteger(entry.blockedTicks) ||
          entry.blockedTicks < 0 ||
          typeof entry.waypointIndex !== 'number' ||
          !Number.isSafeInteger(entry.waypointIndex) ||
          entry.waypointIndex < 0 ||
          !isValidState(entry.state)
        ) {
          return { ok: false, message: `Invalid numeric or state fields for ${entry.structureId}` };
        }
        staged.set(entry.structureId, {
          structureId: entry.structureId,
          intent: intentResult.intent,
          originMeters: [entry.originMeters[0], entry.originMeters[1], entry.originMeters[2]],
          halfExtentsMeters: [entry.halfExtentsMeters[0], entry.halfExtentsMeters[1], entry.halfExtentsMeters[2]],
          yawQuarter: entry.yawQuarter,
          seed: entry.seed,
          positionMeters: [entry.positionMeters[0], entry.positionMeters[1], entry.positionMeters[2]],
          headingRadians: entry.headingRadians,
          rollRadians: entry.rollRadians,
          bobOffsetMeters: entry.bobOffsetMeters,
          phaseTick: entry.phaseTick,
          state: intentResult.intent.kind === 'static' ? 'static' : entry.state,
          blockedTicks: entry.blockedTicks,
          waypointIndex: entry.waypointIndex,
        });
      }
      actors.clear();
      for (const [id, actor] of staged.entries()) actors.set(id, actor);
      rebuildOrderCache();
      lastSimTick = record.lastSimTick;
      return { ok: true };
    },

    serialize() {
      return JSON.stringify(service.exportSnapshot());
    },

    deserialize(serialized: string) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(serialized);
      } catch {
        return { ok: false, message: 'Serialized autonomous motion state is not valid JSON' };
      }
      return service.restoreSnapshot(parsed);
    },
  };

  return { service, step };
}
