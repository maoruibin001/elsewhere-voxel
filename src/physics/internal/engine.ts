// @deterministic
import type {
  CapsuleTraversalSpec, PhysicsBodyRegistration, PhysicsBodySnapshot, PhysicsService,
  TraversalCheckRequest, TraversalCheckResult, TriggerTransitionEvent,
} from '../../contracts/services/physics.ts';
import type { Aabb, BodyKind, EntityId, Vec3 } from '../../contracts/world.ts';

const GRAVITY_Y = -9.81;
const FIXED_DT = 1 / 60;
const SLEEP_SPEED_SQ = 0.0004; // 0.02 m/s
const SLEEP_TICKS_REQUIRED = 30;
const MAX_SHAPES = 16;

interface InternalBody {
  entityId: EntityId;
  kind: BodyKind;
  pos: [number, number, number];
  quat: [number, number, number, number];
  linVel: [number, number, number];
  angVel: [number, number, number];
  forceAccum: [number, number, number];
  massKg: number;
  shapeCount: number;
  localBoxes: { min: Vec3; max: Vec3; friction: number; restitution: number; isSphere: boolean; radius: number }[];
  ccd: boolean;
  sleeping: boolean;
  calmTicks: number;
  worldRevision: number;
}

function shapeVolumeM3(min: Vec3, max: Vec3, kind: 'box' | 'sphere' | 'ramp'): number {
  const dx = max[0] - min[0];
  const dy = max[1] - min[1];
  const dz = max[2] - min[2];
  if (dx <= 0 || dy <= 0 || dz <= 0) return 0;
  if (kind === 'sphere') {
    const r = Math.min(dx, dy, dz) * 0.5;
    return (4 / 3) * Math.PI * r * r * r;
  }
  if (kind === 'ramp') return 0.5 * dx * dy * dz;
  return dx * dy * dz;
}

function overlapsAabb(aMin: Vec3, aMax: Vec3, bMin: Vec3, bMax: Vec3): boolean {
  return (
    aMin[0] < bMax[0] && aMax[0] > bMin[0] &&
    aMin[1] < bMax[1] && aMax[1] > bMin[1] &&
    aMin[2] < bMax[2] && aMax[2] > bMin[2]
  );
}

function yawToQuat(yaw: number): [number, number, number, number] {
  const half = yaw * 0.5;
  return [0, Math.sin(half), 0, Math.cos(half)];
}

export function evaluateTraversal(request: TraversalCheckRequest): TraversalCheckResult {
  const cap: CapsuleTraversalSpec = {
    radiusMeters: request.capsule?.radiusMeters ?? 0.35,
    totalHeightMeters: request.capsule?.totalHeightMeters ?? 1.8,
    crouchHeightMeters: request.capsule?.crouchHeightMeters ?? 1.2,
    maxStepUpMeters: request.capsule?.maxStepUpMeters ?? 0.25,
    maxJumpGapMeters: request.capsule?.maxJumpGapMeters ?? 1.75,
  };
  // Required clearance per R-PH-1: doorway width >= 2*r + 0.2m (0.9m), height >= h + 0.1m (1.9m)
  const reqHalfWidth = cap.radiusMeters + 0.1;
  const reqStandHeight = cap.totalHeightMeters + 0.1;
  const reqCrouchHeight = (cap.crouchHeightMeters ?? 1.2) + 0.05;
  const maxStep = cap.maxStepUpMeters ?? 0.25;
  const maxJumpGap = cap.maxJumpGapMeters ?? 1.75;

  const dx = request.toFeetMeters[0] - request.fromFeetMeters[0];
  const dy = request.toFeetMeters[1] - request.fromFeetMeters[1];
  const dz = request.toFeetMeters[2] - request.fromFeetMeters[2];
  const horizDist = Math.hypot(dx, dz);
  const steps = Math.max(4, Math.ceil(Math.max(horizDist, Math.abs(dy)) / 0.125));

  function groundSupportAt(x: number, z: number, refY: number): { y: number; viaStair: boolean } | null {
    let bestY = -Infinity;
    let viaStair = false;
    for (const box of request.solidBoxesMeters) {
      if (x + cap.radiusMeters * 0.5 <= box.min[0] || x - cap.radiusMeters * 0.5 >= box.max[0] ||
          z + cap.radiusMeters * 0.5 <= box.min[2] || z - cap.radiusMeters * 0.5 >= box.max[2]) {
        continue;
      }
      const topY = box.max[1];
      if (topY <= refY + maxStep + (box.isStairSlope ? 0.3 : 0.001) && topY > bestY) {
        bestY = topY;
        viaStair = !!box.isStairSlope;
      }
    }
    return bestY === -Infinity ? null : { y: bestY, viaStair };
  }

  let curY = request.fromFeetMeters[1];
  let usedStepUp = false;
  let usedStair = false;
  let usedCrouch = false;
  let usedJump = false;
  let unsupportedSpan = 0;
  const stepLen = horizDist / steps;
  let minHeadroom = 10;
  let minWidth = 10;

  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const x = request.fromFeetMeters[0] + dx * t;
    const z = request.fromFeetMeters[2] + dz * t;

    const support = groundSupportAt(x, z, curY);
    if (!support) {
      if (i > 0) unsupportedSpan += stepLen;
      if (unsupportedSpan > maxJumpGap) {
        return {
          traversable: false,
          mode: 'blocked',
          minHeadroomMeters: minHeadroom,
          minWidthMeters: minWidth,
          blockedAtMeters: [x, curY, z],
          reason: 'GAP_TOO_WIDE',
        };
      }
      if (unsupportedSpan > 0.25) usedJump = true;
    } else {
      const deltaY = support.y - curY;
      if (deltaY > maxStep + (support.viaStair ? 0.25 : 0.001)) {
        return {
          traversable: false,
          mode: 'blocked',
          minHeadroomMeters: minHeadroom,
          minWidthMeters: minWidth,
          blockedAtMeters: [x, curY, z],
          reason: 'STEP_TOO_HIGH',
        };
      }
      if (deltaY > 0.01) {
        if (support.viaStair) usedStair = true;
        else usedStepUp = true;
      }
      curY = support.y;
      unsupportedSpan = 0;
    }

    // Check overhead & lateral clearance above curY + 0.02m
    const feetProbeBottom = curY + 0.02;
    let ceilingY = curY + 10;
    let leftWallX = -Infinity;
    let rightWallX = Infinity;

    for (const box of request.solidBoxesMeters) {
      if (box.max[1] <= curY + maxStep + 0.01) continue; // floor or climbable step below feet
      const xOverlap = x + reqHalfWidth > box.min[0] && x - reqHalfWidth < box.max[0];
      const zOverlap = z + reqHalfWidth > box.min[2] && z - reqHalfWidth < box.max[2];
      if (xOverlap && zOverlap) {
        if (box.min[1] <= feetProbeBottom) {
          // Solid wall blocking path; check if narrow doorway squeeze or complete wall
          if (i === 0) {
            return {
              traversable: false,
              mode: 'blocked',
              minHeadroomMeters: 0,
              minWidthMeters: 0,
              blockedAtMeters: [x, curY, z],
              reason: 'START_OCCUPIED',
            };
          }
          // Measure lateral gap if wall is to left or right of center
          const coreOverlap = x + cap.radiusMeters > box.min[0] && x - cap.radiusMeters < box.max[0] &&
                              z + cap.radiusMeters > box.min[2] && z - cap.radiusMeters < box.max[2];
          return {
            traversable: false,
            mode: 'blocked',
            minHeadroomMeters: minHeadroom,
            minWidthMeters: coreOverlap ? 0 : cap.radiusMeters * 2,
            blockedAtMeters: [x, curY, z],
            reason: 'WIDTH_TOO_NARROW',
          };
        }
        if (box.min[1] < ceilingY) ceilingY = box.min[1];
      }
      // Track nearby jamb walls for doorway width reporting
      if (box.min[1] < curY + reqStandHeight && box.max[1] > curY + 0.3 &&
          z + cap.radiusMeters > box.min[2] && z - cap.radiusMeters < box.max[2]) {
        if (box.max[0] <= x && box.max[0] > leftWallX) leftWallX = box.max[0];
        if (box.min[0] >= x && box.min[0] < rightWallX) rightWallX = box.min[0];
      }
    }

    if (leftWallX > -Infinity && rightWallX < Infinity) {
      const gapW = rightWallX - leftWallX;
      if (gapW < minWidth) minWidth = gapW;
      if (gapW < reqHalfWidth * 2) {
        return {
          traversable: false,
          mode: 'blocked',
          minHeadroomMeters: minHeadroom,
          minWidthMeters: gapW,
          blockedAtMeters: [x, curY, z],
          reason: 'WIDTH_TOO_NARROW',
        };
      }
    }

    const headroom = ceilingY - curY;
    if (headroom < minHeadroom) minHeadroom = headroom;
    if (headroom < reqStandHeight) {
      if (headroom >= reqCrouchHeight) {
        usedCrouch = true;
      } else {
        return {
          traversable: false,
          mode: 'blocked',
          minHeadroomMeters: headroom,
          minWidthMeters: minWidth,
          blockedAtMeters: [x, curY, z],
          reason: 'HEADROOM_TOO_LOW',
        };
      }
    }
  }

  const mode = usedJump
    ? 'jump'
    : usedCrouch
      ? 'crouch'
      : usedStair
        ? 'stair-slope'
        : usedStepUp
          ? 'step-up'
          : 'walk';

  return {
    traversable: true,
    mode,
    minHeadroomMeters: Math.round(minHeadroom * 1000) / 1000,
    minWidthMeters: Math.round(minWidth * 1000) / 1000,
  };
}

export function createPhysicsEngine(): {
  readonly service: PhysicsService;
  step(simTick: number): void;
} {
  const bodies = new Map<EntityId, InternalBody>();
  const activeTriggers = new Set<string>();
  const triggerEvents: TriggerTransitionEvent[] = [];
  let staticWorldBoxes: { min: Vec3; max: Vec3 }[] = [
    { min: [-512, -4, -512], max: [512, 0, 512] }, // default prairie ground plane y=0
  ];
  let latestWorldRevision = 0;

  function toSnapshot(b: InternalBody): PhysicsBodySnapshot {
    return {
      entityId: b.entityId,
      kind: b.kind,
      positionMeters: [b.pos[0], b.pos[1], b.pos[2]],
      rotationQuat: [b.quat[0], b.quat[1], b.quat[2], b.quat[3]],
      linearVelocityMetersPerSecond: [b.linVel[0], b.linVel[1], b.linVel[2]],
      angularVelocityRadiansPerSecond: [b.angVel[0], b.angVel[1], b.angVel[2]],
      massKg: Math.round(b.massKg * 1000) / 1000,
      shapeCount: b.shapeCount,
      sleeping: b.sleeping,
    };
  }

  function worldShapeBounds(b: InternalBody, idx: number): { min: Vec3; max: Vec3 } {
    const s = b.localBoxes[idx]!;
    return {
      min: [b.pos[0] + s.min[0], b.pos[1] + s.min[1], b.pos[2] + s.min[2]],
      max: [b.pos[0] + s.max[0], b.pos[1] + s.max[1], b.pos[2] + s.max[2]],
    };
  }

  function bodyOverlapsBody(a: InternalBody, b: InternalBody): boolean {
    for (let i = 0; i < a.localBoxes.length; i++) {
      const ba = worldShapeBounds(a, i);
      for (let j = 0; j < b.localBoxes.length; j++) {
        const bb = worldShapeBounds(b, j);
        if (overlapsAabb(ba.min, ba.max, bb.min, bb.max)) return true;
      }
    }
    return false;
  }

  const service: PhysicsService = {
    upsertBody(spec: PhysicsBodyRegistration, worldRevision: number) {
      if (spec.shapes.length === 0) {
        return { ok: false, code: 'INVALID_SHAPE', message: 'At least one shape is required' };
      }
      if (spec.shapes.length > MAX_SHAPES) {
        return { ok: false, code: 'SHAPE_LIMIT_EXCEEDED', message: `Compound body exceeds ${MAX_SHAPES} shape limit` };
      }
      let totalMass = 0;
      const localBoxes: InternalBody['localBoxes'] = [];
      for (const s of spec.shapes) {
        if (s.densityKgPerM3 <= 0) {
          return { ok: false, code: 'INVALID_SHAPE', message: `Positive density required on ${s.shapeId}` };
        }
        const vol = shapeVolumeM3(s.localBoundsMeters.min, s.localBoundsMeters.max, s.kind);
        if (vol <= 0) {
          return { ok: false, code: 'ZERO_VOLUME', message: `Shape ${s.shapeId} has non-positive volume` };
        }
        totalMass += vol * s.densityKgPerM3;
        const r = Math.min(
          s.localBoundsMeters.max[0] - s.localBoundsMeters.min[0],
          s.localBoundsMeters.max[1] - s.localBoundsMeters.min[1],
          s.localBoundsMeters.max[2] - s.localBoundsMeters.min[2],
        ) * 0.5;
        localBoxes.push({
          min: s.localBoundsMeters.min,
          max: s.localBoundsMeters.max,
          friction: s.friction ?? (s.kind === 'sphere' ? 0.12 : 0.55),
          restitution: s.restitution ?? (s.kind === 'sphere' ? 0.35 : 0.08),
          isSphere: s.kind === 'sphere',
          radius: Math.max(0.05, r),
        });
      }
      latestWorldRevision = Math.max(latestWorldRevision, worldRevision);
      const body: InternalBody = {
        entityId: spec.entityId,
        kind: spec.kind,
        pos: [spec.positionMeters[0], spec.positionMeters[1], spec.positionMeters[2]],
        quat: yawToQuat(spec.yawRadians ?? 0),
        linVel: [0, 0, 0],
        angVel: [0, 0, 0],
        forceAccum: [0, 0, 0],
        massKg: spec.kind === 'dynamic' ? totalMass : 0,
        shapeCount: spec.shapes.length,
        localBoxes,
        ccd: !!spec.ccd,
        sleeping: false,
        calmTicks: 0,
        worldRevision,
      };
      bodies.set(spec.entityId, body);
      return { ok: true, snapshot: toSnapshot(body) };
    },

    setBodyKind(entityId, kind, worldRevision) {
      const b = bodies.get(entityId);
      if (!b) return false;
      b.kind = kind;
      b.worldRevision = worldRevision;
      latestWorldRevision = Math.max(latestWorldRevision, worldRevision);
      if (kind !== 'dynamic') {
        b.linVel[0] = 0; b.linVel[1] = 0; b.linVel[2] = 0;
        b.angVel[0] = 0; b.angVel[1] = 0; b.angVel[2] = 0;
        b.sleeping = true;
      } else {
        if (b.massKg <= 0) b.massKg = 10;
        b.sleeping = false;
        b.calmTicks = 0;
      }
      return true;
    },

    removeBody(entityId) {
      return bodies.delete(entityId);
    },

    applyImpulse(entityId, impulse, torqueImpulse) {
      const b = bodies.get(entityId);
      if (!b || b.kind !== 'dynamic' || b.massKg <= 0) return false;
      const invMass = 1 / b.massKg;
      b.linVel[0] += impulse[0] * invMass;
      b.linVel[1] += impulse[1] * invMass;
      b.linVel[2] += impulse[2] * invMass;
      if (torqueImpulse) {
        const invInertia = invMass * 2.5;
        b.angVel[0] += torqueImpulse[0] * invInertia;
        b.angVel[1] += torqueImpulse[1] * invInertia;
        b.angVel[2] += torqueImpulse[2] * invInertia;
      }
      b.sleeping = false;
      b.calmTicks = 0;
      return true;
    },

    applyForce(entityId, forceNewtons) {
      const b = bodies.get(entityId);
      if (!b || b.kind !== 'dynamic' || b.massKg <= 0) return false;
      b.forceAccum[0] += forceNewtons[0];
      b.forceAccum[1] += forceNewtons[1];
      b.forceAccum[2] += forceNewtons[2];
      b.sleeping = false;
      b.calmTicks = 0;
      return true;
    },

    setLinearVelocity(entityId, vel) {
      const b = bodies.get(entityId);
      if (!b || b.kind === 'trigger') return false;
      b.linVel[0] = vel[0];
      b.linVel[1] = vel[1];
      b.linVel[2] = vel[2];
      b.sleeping = false;
      b.calmTicks = 0;
      return true;
    },

    readBody(entityId) {
      const b = bodies.get(entityId);
      return b ? toSnapshot(b) : null;
    },

    drainTriggerEvents() {
      const out = triggerEvents.slice();
      triggerEvents.length = 0;
      return out;
    },

    exportBodies() {
      return [...bodies.values()]
        .sort((a, b) => a.entityId.localeCompare(b.entityId))
        .map(toSnapshot);
    },

    restoreBodies(snapshots, worldRevision) {
      latestWorldRevision = Math.max(latestWorldRevision, worldRevision);
      for (const snap of snapshots) {
        const existing = bodies.get(snap.entityId);
        if (existing) {
          existing.kind = snap.kind;
          existing.pos = [snap.positionMeters[0], snap.positionMeters[1], snap.positionMeters[2]];
          existing.quat = [snap.rotationQuat[0], snap.rotationQuat[1], snap.rotationQuat[2], snap.rotationQuat[3]];
          existing.linVel = [
            snap.linearVelocityMetersPerSecond[0],
            snap.linearVelocityMetersPerSecond[1],
            snap.linearVelocityMetersPerSecond[2],
          ];
          existing.angVel = [
            snap.angularVelocityRadiansPerSecond[0],
            snap.angularVelocityRadiansPerSecond[1],
            snap.angularVelocityRadiansPerSecond[2],
          ];
          existing.sleeping = snap.sleeping;
          existing.worldRevision = worldRevision;
        } else {
          bodies.set(snap.entityId, {
            entityId: snap.entityId,
            kind: snap.kind,
            pos: [snap.positionMeters[0], snap.positionMeters[1], snap.positionMeters[2]],
            quat: [snap.rotationQuat[0], snap.rotationQuat[1], snap.rotationQuat[2], snap.rotationQuat[3]],
            linVel: [
              snap.linearVelocityMetersPerSecond[0],
              snap.linearVelocityMetersPerSecond[1],
              snap.linearVelocityMetersPerSecond[2],
            ],
            angVel: [
              snap.angularVelocityRadiansPerSecond[0],
              snap.angularVelocityRadiansPerSecond[1],
              snap.angularVelocityRadiansPerSecond[2],
            ],
            forceAccum: [0, 0, 0],
            massKg: snap.massKg,
            shapeCount: snap.shapeCount,
            localBoxes: [{ min: [-0.5, 0, -0.5], max: [0.5, 1, 0.5], friction: 0.5, restitution: 0.1, isSphere: false, radius: 0.5 }],
            ccd: false,
            sleeping: snap.sleeping,
            calmTicks: snap.sleeping ? SLEEP_TICKS_REQUIRED : 0,
            worldRevision,
          });
        }
      }
    },

    setStaticWorldBoxes(boxes: readonly Aabb[], cellSizeMeters = 0.25) {
      staticWorldBoxes = [
        { min: [-512, -4, -512], max: [512, 0, 512] },
        ...boxes.map((b) => ({
          min: [b.min[0] * cellSizeMeters, b.min[1] * cellSizeMeters, b.min[2] * cellSizeMeters] as const,
          max: [b.max[0] * cellSizeMeters, b.max[1] * cellSizeMeters, b.max[2] * cellSizeMeters] as const,
        })),
      ];
    },

    canTraverse: evaluateTraversal,
  };

  function resolveStaticCollisions(b: InternalBody): boolean {
    let grounded = false;
    const allStatics = [...staticWorldBoxes];
    for (const other of bodies.values()) {
      if (other.entityId === b.entityId || other.kind !== 'static') continue;
      for (let j = 0; j < other.localBoxes.length; j++) {
        allStatics.push(worldShapeBounds(other, j));
      }
    }

    for (let i = 0; i < b.localBoxes.length; i++) {
      const shape = b.localBoxes[i]!;
      for (const wall of allStatics) {
        const wb = worldShapeBounds(b, i);
        if (!overlapsAabb(wb.min, wb.max, wall.min, wall.max)) continue;
        const ox1 = wall.max[0] - wb.min[0];
        const ox2 = wb.max[0] - wall.min[0];
        const oy1 = wall.max[1] - wb.min[1];
        const oy2 = wb.max[1] - wall.min[1];
        const oz1 = wall.max[2] - wb.min[2];
        const oz2 = wb.max[2] - wall.min[2];
        const penX = ox1 < ox2 ? ox1 : -ox2;
        const penY = oy1 < oy2 ? oy1 : -oy2;
        const penZ = oz1 < oz2 ? oz1 : -oz2;
        const ax = Math.abs(penX);
        const ay = Math.abs(penY);
        const az = Math.abs(penZ);

        if (ay <= ax && ay <= az) {
          b.pos[1] += penY;
          if (penY > 0 && b.linVel[1] < 0) {
            grounded = true;
            b.linVel[1] = Math.abs(b.linVel[1]) > 0.5 ? -b.linVel[1] * shape.restitution : 0;
          } else if (penY < 0 && b.linVel[1] > 0) {
            b.linVel[1] = -b.linVel[1] * shape.restitution;
          }
        } else if (ax <= az) {
          b.pos[0] += penX;
          b.linVel[0] = -b.linVel[0] * shape.restitution;
        } else {
          b.pos[2] += penZ;
          b.linVel[2] = -b.linVel[2] * shape.restitution;
        }
      }
    }
    return grounded;
  }

  function step(simTick: number): void {
    const ordered = [...bodies.values()].sort((a, b) => a.entityId.localeCompare(b.entityId));

    for (const b of ordered) {
      if (b.kind !== 'dynamic' || b.sleeping) continue;
      const invMass = 1 / Math.max(0.001, b.massKg);
      b.linVel[0] += b.forceAccum[0] * invMass * FIXED_DT;
      b.linVel[1] += (GRAVITY_Y + b.forceAccum[1] * invMass) * FIXED_DT;
      b.linVel[2] += b.forceAccum[2] * invMass * FIXED_DT;
      b.forceAccum[0] = 0; b.forceAccum[1] = 0; b.forceAccum[2] = 0;

      const speed = Math.hypot(b.linVel[0], b.linVel[1], b.linVel[2]);
      const substeps = b.ccd && speed * FIXED_DT > 0.2 ? Math.min(8, Math.ceil((speed * FIXED_DT) / 0.2)) : 1;
      const subDt = FIXED_DT / substeps;
      let grounded = false;
      for (let s = 0; s < substeps; s++) {
        b.pos[0] += b.linVel[0] * subDt;
        b.pos[1] += b.linVel[1] * subDt;
        b.pos[2] += b.linVel[2] * subDt;
        if (resolveStaticCollisions(b)) grounded = true;
      }

      const primary = b.localBoxes[0]!;
      if (grounded) {
        const drag = Math.max(0, 1 - primary.friction * FIXED_DT * 8);
        b.linVel[0] *= drag;
        b.linVel[2] *= drag;
        if (primary.isSphere) {
          b.angVel[0] = b.linVel[2] / primary.radius;
          b.angVel[2] = -b.linVel[0] / primary.radius;
        } else {
          b.angVel[0] *= 0.85;
          b.angVel[1] *= 0.85;
          b.angVel[2] *= 0.85;
        }
      }

      const speedSq = b.linVel[0] ** 2 + b.linVel[1] ** 2 + b.linVel[2] ** 2;
      const angSq = b.angVel[0] ** 2 + b.angVel[1] ** 2 + b.angVel[2] ** 2;
      if (grounded && speedSq < SLEEP_SPEED_SQ && angSq < SLEEP_SPEED_SQ) {
        b.calmTicks++;
        if (b.calmTicks >= SLEEP_TICKS_REQUIRED) {
          b.linVel[0] = 0; b.linVel[1] = 0; b.linVel[2] = 0;
          b.angVel[0] = 0; b.angVel[1] = 0; b.angVel[2] = 0;
          b.sleeping = true;
        }
      } else {
        b.calmTicks = 0;
      }
    }

    // Dynamic-vs-dynamic elastic/momentum transfer
    for (let i = 0; i < ordered.length; i++) {
      const a = ordered[i]!;
      if (a.kind !== 'dynamic') continue;
      for (let j = i + 1; j < ordered.length; j++) {
        const b = ordered[j]!;
        if (b.kind !== 'dynamic') continue;
        if (!bodyOverlapsBody(a, b)) continue;
        const dx = b.pos[0] - a.pos[0];
        const dz = b.pos[2] - a.pos[2];
        const len = Math.hypot(dx, dz) || 1;
        const nx = dx / len;
        const nz = dz / len;
        const rvx = b.linVel[0] - a.linVel[0];
        const rvz = b.linVel[2] - a.linVel[2];
        const velAlongNormal = rvx * nx + rvz * nz;
        if (velAlongNormal < 0) {
          const invA = 1 / a.massKg;
          const invB = 1 / b.massKg;
          const jImp = -(1 + 0.25) * velAlongNormal / (invA + invB);
          a.linVel[0] -= jImp * nx * invA;
          a.linVel[2] -= jImp * nz * invA;
          b.linVel[0] += jImp * nx * invB;
          b.linVel[2] += jImp * nz * invB;
          a.sleeping = false; b.sleeping = false;
        }
      }
    }

    // Trigger enter / exit transitions
    for (const trig of ordered) {
      if (trig.kind !== 'trigger') continue;
      for (const actor of ordered) {
        if (actor.entityId === trig.entityId || actor.kind === 'trigger') continue;
        const key = `${trig.entityId}::${actor.entityId}`;
        const inside = bodyOverlapsBody(trig, actor);
        const wasInside = activeTriggers.has(key);
        if (inside && !wasInside) {
          activeTriggers.add(key);
          triggerEvents.push({
            kind: 'enter',
            triggerId: trig.entityId,
            actorId: actor.entityId,
            simTick,
            worldRevision: latestWorldRevision,
          });
        } else if (!inside && wasInside) {
          activeTriggers.delete(key);
          triggerEvents.push({
            kind: 'exit',
            triggerId: trig.entityId,
            actorId: actor.entityId,
            simTick,
            worldRevision: latestWorldRevision,
          });
        }
      }
    }
  }

  return { service, step };
}
