// @deterministic
import type {
  BehaviorActuation, BehaviorDefinition, BehaviorRuleState, BehaviorService,
  MovingPlatformDef, RiderStepResult, SpatialZoneRule, TimedActionRequest,
} from '../../contracts/services/behavior.ts';
import type { Aabb, EntityId, Vec3 } from '../../contracts/world.ts';

const FIXED_DT = 1 / 60;

interface ActorPose {
  pos: [number, number, number];
  vel: [number, number, number];
  heading: number;
}

interface InternalRule {
  def: BehaviorDefinition;
  status: 'running' | 'paused' | 'faulted';
  elapsedTicks: number;
  lastError?: string;
  lastActuation?: BehaviorActuation;
  doorOpenState: boolean;
  doorProgress: number; // 0..1
  baseOrigin: [number, number, number];
  scriptVars?: Map<string, number>;
}

interface ActivePlatform {
  readonly def: MovingPlatformDef;
  pos: [number, number, number];
  vel: [number, number, number];
  waypointIdx: number;
  lastAppliedTick: number;
}

interface ActiveTimedAction {
  readonly req: TimedActionRequest;
  readonly startTick: number;
  readonly initialPos: [number, number, number];
  completed: boolean;
}

function pointInBox(p: Vec3, b: Aabb): boolean {
  return (
    p[0] >= b.min[0] && p[0] <= b.max[0] &&
    p[1] >= b.min[1] && p[1] <= b.max[1] &&
    p[2] >= b.min[2] && p[2] <= b.max[2]
  );
}

function shortestAngleDelta(from: number, to: number): number {
  let diff = (to - from) % (Math.PI * 2);
  if (diff > Math.PI) diff -= Math.PI * 2;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return diff;
}

/**
 * Deterministic sandboxed rule script evaluator (`BE-05` & `PH-05`).
 * Supports safe declarative commands without `eval` or host escape:
 * - `velocity_m_s <vx> <vy> <vz>`
 * - `force_n <fx> <fy> <fz>`
 * - `oscillate_vel_x <amp> <freq>`
 * - `loop <N>` (exceeding `maxOpsPerTick` faults ONLY this rule)
 * - `divzero` / `teleport ...` (faults ONLY this rule; direct teleport is forbidden per `PH-05`)
 */
interface ScriptEnv {
  readonly vars: Map<string, number>;
}

function evalNumExpr(expr: string, elapsedTicks: number, vars: ReadonlyMap<string, number>): number {
  const trimmed = expr.trim();
  if (trimmed === 't') return elapsedTicks * FIXED_DT;
  if (trimmed === 'tick') return elapsedTicks;
  if (vars.has(trimmed)) return vars.get(trimmed)!;
  const sinMatch = /^sin\(([^)]+)\)$/.exec(trimmed);
  if (sinMatch) return Math.sin(evalNumExpr(sinMatch[1]!, elapsedTicks, vars));
  const cosMatch = /^cos\(([^)]+)\)$/.exec(trimmed);
  if (cosMatch) return Math.cos(evalNumExpr(cosMatch[1]!, elapsedTicks, vars));
  const mulMatch = /^([^+*\-/]+)\*([^+*\-/]+)$/.exec(trimmed);
  if (mulMatch) return evalNumExpr(mulMatch[1]!, elapsedTicks, vars) * evalNumExpr(mulMatch[2]!, elapsedTicks, vars);
  const addMatch = /^([^+\-]+)\+([^+\-]+)$/.exec(trimmed);
  if (addMatch) return evalNumExpr(addMatch[1]!, elapsedTicks, vars) + evalNumExpr(addMatch[2]!, elapsedTicks, vars);
  const n = Number(trimmed);
  return Number.isFinite(n) ? n : NaN;
}

function evalCondition(cond: string, elapsedTicks: number, vars: ReadonlyMap<string, number>): boolean | null {
  const m = /^([a-zA-Z_][a-zA-Z0-9_]*|\d+(?:\.\d+)?)\s*(>=|<=|==|!=|>|<)\s*([^\s]+)$/.exec(cond.trim());
  if (!m) return null;
  const lhs = evalNumExpr(m[1]!, elapsedTicks, vars);
  const rhs = evalNumExpr(m[3]!, elapsedTicks, vars);
  if (!Number.isFinite(lhs) || !Number.isFinite(rhs)) return null;
  switch (m[2]) {
    case '>=': return lhs >= rhs;
    case '<=': return lhs <= rhs;
    case '==': return Math.abs(lhs - rhs) < 1e-6;
    case '!=': return Math.abs(lhs - rhs) >= 1e-6;
    case '>': return lhs > rhs;
    case '<': return lhs < rhs;
    default: return null;
  }
}

function executeSandboxedRuleScript(
  source: string,
  elapsedTicks: number,
  maxOps: number,
  env?: ScriptEnv,
): { readonly ok: true; readonly mode: 'velocity_m_s' | 'force_n'; readonly vector: Vec3 } |
   { readonly ok: false; readonly error: string } {
  const statements = source.split(';').map((s) => s.trim()).filter(Boolean);
  if (statements.length === 0) return { ok: false, error: 'EMPTY_SCRIPT' };

  const vars = env?.vars ?? new Map<string, number>();
  let ops = 0;
  let mode: 'velocity_m_s' | 'force_n' = 'velocity_m_s';
  let vec: Vec3 = [0, 0, 0];

  for (let rawStmt of statements) {
    ops++;
    if (ops > maxOps) return { ok: false, error: `OP_BUDGET_EXCEEDED(${maxOps})` };

    const ifMatch = /^if\s*\(([^)]+)\)\s+(.+)$/i.exec(rawStmt);
    if (ifMatch) {
      const passed = evalCondition(ifMatch[1]!, elapsedTicks, vars);
      if (passed === null) return { ok: false, error: 'INVALID_CONDITION' };
      if (!passed) continue;
      rawStmt = ifMatch[2]!.trim();
    }

    const assignMatch = /^(?:let\s+)?([a-zA-Z_][a-zA-Z0-9_]*)\s*=\s*(.+)$/.exec(rawStmt);
    if (assignMatch) {
      const name = assignMatch[1]!;
      if (name === 'position' || name === 'pos') return { ok: false, error: 'DIRECT_TELEPORT_FORBIDDEN_BY_PH05' };
      const val = evalNumExpr(assignMatch[2]!, elapsedTicks, vars);
      if (!Number.isFinite(val)) return { ok: false, error: 'NON_FINITE_VARIABLE' };
      vars.set(name, val);
      continue;
    }

    const tokens = rawStmt.split(/\s+/);
    const cmd = tokens[0]?.toLowerCase();
    if (cmd === 'teleport' || cmd === 'set_position') {
      return { ok: false, error: 'DIRECT_TELEPORT_FORBIDDEN_BY_PH05' };
    }
    if (cmd === 'divzero' || cmd === 'throw') {
      return { ok: false, error: 'SCRIPT_RUNTIME_FAULT' };
    }
    if (cmd === 'loop') {
      const iters = evalNumExpr(tokens[1] ?? '0', elapsedTicks, vars);
      if (!Number.isFinite(iters) || iters < 0) return { ok: false, error: 'INVALID_LOOP_COUNT' };
      ops += iters;
      if (ops > maxOps) return { ok: false, error: `OP_BUDGET_EXCEEDED(${maxOps})` };
      continue;
    }
    if (cmd === 'velocity_m_s' || cmd === 'force_n') {
      const x = evalNumExpr(tokens[1] ?? 'NaN', elapsedTicks, vars);
      const y = evalNumExpr(tokens[2] ?? 'NaN', elapsedTicks, vars);
      const z = evalNumExpr(tokens[3] ?? 'NaN', elapsedTicks, vars);
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
        return { ok: false, error: 'NON_FINITE_ACTUATION_VECTOR' };
      }
      mode = cmd;
      vec = [x, y, z];
      continue;
    }
    if (cmd === 'oscillate_vel_x') {
      const amp = evalNumExpr(tokens[1] ?? '2', elapsedTicks, vars);
      const freq = evalNumExpr(tokens[2] ?? '1', elapsedTicks, vars);
      if (!Number.isFinite(amp) || !Number.isFinite(freq)) return { ok: false, error: 'NON_FINITE_OSCILLATOR' };
      mode = 'velocity_m_s';
      vec = [amp * Math.cos(elapsedTicks * FIXED_DT * freq * Math.PI * 2), 0, 0];
      continue;
    }
    if (cmd === 'oscillate_vel_y') {
      const amp = evalNumExpr(tokens[1] ?? '1.5', elapsedTicks, vars);
      const freq = evalNumExpr(tokens[2] ?? '0.5', elapsedTicks, vars);
      if (!Number.isFinite(amp) || !Number.isFinite(freq)) return { ok: false, error: 'NON_FINITE_OSCILLATOR' };
      mode = 'velocity_m_s';
      vec = [0, amp * Math.sin(elapsedTicks * FIXED_DT * freq * Math.PI * 2), 0];
      continue;
    }
    return { ok: false, error: `UNKNOWN_INSTRUCTION:${cmd ?? ''}` };
  }

  return { ok: true, mode, vector: vec };
}

export function createBehaviorRuntime(): {
  readonly service: BehaviorService;
  step(simTick: number): void;
} {
  const actors = new Map<EntityId, ActorPose>();
  const rules = new Map<string, InternalRule>();
  const platforms = new Map<EntityId, ActivePlatform>();
  const timedActions = new Map<string, ActiveTimedAction>();
  const zoneRules = new Map<string, SpatialZoneRule>();
  const portalCooldownUntil = new Map<string, number>();

  function ensureActor(entityId: EntityId): ActorPose {
    let a = actors.get(entityId);
    if (!a) {
      a = { pos: [0, 0, 0], vel: [0, 0, 0], heading: 0 };
      actors.set(entityId, a);
    }
    return a;
  }

  function stepPlatforms(simTick: number): void {
    for (const p of platforms.values()) {
      if (p.lastAppliedTick === simTick) continue;
      p.lastAppliedTick = simTick;
      if (p.def.waypointsMeters.length < 2) {
        p.vel = [0, 0, 0];
        continue;
      }
      const goal = p.def.waypointsMeters[p.waypointIdx]!;
      const dx = goal[0] - p.pos[0];
      const dy = goal[1] - p.pos[1];
      const dz = goal[2] - p.pos[2];
      const dist = Math.hypot(dx, dy, dz);
      const maxStep = p.def.speedMetersPerSecond * FIXED_DT;
      if (dist <= maxStep) {
        p.vel = [dx / FIXED_DT, dy / FIXED_DT, dz / FIXED_DT];
        p.pos = [goal[0], goal[1], goal[2]];
        p.waypointIdx = (p.waypointIdx + 1) % p.def.waypointsMeters.length;
      } else {
        const vx = (dx / dist) * p.def.speedMetersPerSecond;
        const vy = (dy / dist) * p.def.speedMetersPerSecond;
        const vz = (dz / dist) * p.def.speedMetersPerSecond;
        p.vel = [vx, vy, vz];
        p.pos[0] += vx * FIXED_DT;
        p.pos[1] += vy * FIXED_DT;
        p.pos[2] += vz * FIXED_DT;
      }
    }
  }

  function step(simTick: number): void {
    stepPlatforms(simTick);

    // Deterministic order by rule ID
    const orderedIds = [...rules.keys()].sort();
    for (const id of orderedIds) {
      const r = rules.get(id)!;
      if (r.status !== 'running') continue;
      const actor = ensureActor(r.def.entityId);
      r.elapsedTicks++;

      switch (r.def.kind) {
        case 'orbit': {
          const theta = (r.def.initialPhaseRad ?? 0) + r.elapsedTicks * FIXED_DT * r.def.angularSpeedRadPerSec;
          const nextX = r.def.centerMeters[0] + Math.cos(theta) * r.def.radiusMeters;
          const nextY = r.def.centerMeters[1];
          const nextZ = r.def.centerMeters[2] + Math.sin(theta) * r.def.radiusMeters;
          const vx = (nextX - actor.pos[0]) / FIXED_DT;
          const vz = (nextZ - actor.pos[2]) / FIXED_DT;
          actor.pos = [nextX, nextY, nextZ];
          actor.vel = [vx, 0, vz];
          actor.heading = theta + Math.PI * 0.5;
          r.lastActuation = {
            entityId: r.def.entityId,
            mode: 'velocity_m_s',
            vector: [Math.round(vx * 1000) / 1000, 0, Math.round(vz * 1000) / 1000],
            headingRadians: Math.round(actor.heading * 1000) / 1000,
          };
          break;
        }
        case 'follow-articulated': {
          const target = actors.get(r.def.targetId);
          if (!target) break;
          const dx = target.pos[0] - actor.pos[0];
          const dz = target.pos[2] - actor.pos[2];
          const dist = Math.hypot(dx, dz);
          const desiredHeading = dist > 1e-4 ? Math.atan2(dz, dx) : actor.heading;
          const turnDelta = shortestAngleDelta(actor.heading, desiredHeading);
          const maxTurn = 4.0 * FIXED_DT;
          actor.heading += Math.max(-maxTurn, Math.min(maxTurn, turnDelta));
          // Normalize heading smoothly into [-pi, pi]
          actor.heading = shortestAngleDelta(0, actor.heading);
          const jointAngle = Math.max(-r.def.jointLimitRadians, Math.min(r.def.jointLimitRadians, turnDelta));

          if (dist > r.def.stopDistanceMeters) {
            const speed = Math.min(r.def.maxSpeedMetersPerSecond, (dist - r.def.stopDistanceMeters) * 4);
            const vx = Math.cos(actor.heading) * speed;
            const vz = Math.sin(actor.heading) * speed;
            actor.vel = [vx, 0, vz];
            actor.pos[0] += vx * FIXED_DT;
            actor.pos[2] += vz * FIXED_DT;
          } else {
            actor.vel = [0, 0, 0];
          }
          r.lastActuation = {
            entityId: r.def.entityId,
            mode: 'velocity_m_s',
            vector: [actor.vel[0], 0, actor.vel[2]],
            headingRadians: Math.round(actor.heading * 1000) / 1000,
            jointAnglesRadians: [Math.round(jointAngle * 1000) / 1000],
          };
          break;
        }
        case 'proximity-threshold': {
          const target = actors.get(r.def.targetId);
          const dist = target
            ? Math.hypot(target.pos[0] - r.baseOrigin[0], target.pos[1] - r.baseOrigin[1], target.pos[2] - r.baseOrigin[2])
            : Infinity;
          if (!r.doorOpenState && dist <= r.def.openRadiusMeters) r.doorOpenState = true;
          else if (r.doorOpenState && dist >= r.def.closeRadiusMeters) r.doorOpenState = false;

          const dispLen = Math.hypot(r.def.displacementMeters[0], r.def.displacementMeters[1], r.def.displacementMeters[2]) || 1;
          const stepFrac = (r.def.speedMetersPerSecond * FIXED_DT) / dispLen;
          r.doorProgress = r.doorOpenState
            ? Math.min(1, r.doorProgress + stepFrac)
            : Math.max(0, r.doorProgress - stepFrac);
          const nx = r.baseOrigin[0] + r.def.displacementMeters[0] * r.doorProgress;
          const ny = r.baseOrigin[1] + r.def.displacementMeters[1] * r.doorProgress;
          const nz = r.baseOrigin[2] + r.def.displacementMeters[2] * r.doorProgress;
          actor.vel = [(nx - actor.pos[0]) / FIXED_DT, (ny - actor.pos[1]) / FIXED_DT, (nz - actor.pos[2]) / FIXED_DT];
          actor.pos = [nx, ny, nz];
          r.lastActuation = {
            entityId: r.def.entityId,
            mode: 'velocity_m_s',
            vector: [actor.vel[0], actor.vel[1], actor.vel[2]],
            headingRadians: actor.heading,
          };
          break;
        }
        case 'script-rule': {
          const res = executeSandboxedRuleScript(r.def.source, r.elapsedTicks, r.def.maxOpsPerTick ?? 64, { vars: (r.scriptVars ??= new Map()) });
          if (!res.ok) {
            r.status = 'faulted';
            r.lastError = res.error;
            actor.vel = [0, 0, 0];
            break;
          }
          if (res.mode === 'velocity_m_s') {
            actor.vel = [res.vector[0], res.vector[1], res.vector[2]];
          } else {
            // force_n with unit mass = 10 kg nominal
            actor.vel[0] += (res.vector[0] / 10) * FIXED_DT;
            actor.vel[1] += (res.vector[1] / 10) * FIXED_DT;
            actor.vel[2] += (res.vector[2] / 10) * FIXED_DT;
          }
          actor.pos[0] += actor.vel[0] * FIXED_DT;
          actor.pos[1] += actor.vel[1] * FIXED_DT;
          actor.pos[2] += actor.vel[2] * FIXED_DT;
          r.lastActuation = {
            entityId: r.def.entityId,
            mode: res.mode,
            vector: res.vector,
            headingRadians: actor.heading,
          };
          break;
        }
      }
    }

    // Step bounded timed actions (`BL-11`)
    for (const [actionId, ta] of timedActions) {
      if (ta.completed) continue;
      const actor = ensureActor(ta.req.entityId);
      const elapsed = simTick - ta.startTick;
      if (elapsed >= ta.req.durationTicks) {
        ta.completed = true;
        if (ta.req.revertOnComplete) {
          actor.pos = [ta.initialPos[0], ta.initialPos[1], ta.initialPos[2]];
        } else {
          actor.pos = [
            ta.initialPos[0] + ta.req.deltaMeters[0],
            ta.initialPos[1] + ta.req.deltaMeters[1],
            ta.initialPos[2] + ta.req.deltaMeters[2],
          ];
        }
        actor.vel = [0, 0, 0];
        timedActions.delete(actionId);
      } else if (elapsed >= 0) {
        const frac = Math.min(1, (elapsed + 1) / ta.req.durationTicks);
        actor.pos = [
          ta.initialPos[0] + ta.req.deltaMeters[0] * frac,
          ta.initialPos[1] + ta.req.deltaMeters[1] * frac,
          ta.initialPos[2] + ta.req.deltaMeters[2] * frac,
        ];
      }
    }
  }

  let lastRiderAppliedTick = -1;
  let lastRidingPlatformId: EntityId | null = null;

  const service: BehaviorService = {
    upsertBehavior(def) {
      if (!def.id.trim() || !def.entityId.trim()) {
        return { ok: false, message: 'Behavior id and entityId are required' };
      }
      const actor = ensureActor(def.entityId);
      const existing = rules.get(def.id);
      rules.set(def.id, {
        def,
        status: 'running',
        elapsedTicks: existing?.elapsedTicks ?? 0,
        doorOpenState: false,
        doorProgress: 0,
        baseOrigin: [actor.pos[0], actor.pos[1], actor.pos[2]],
      });
      return { ok: true };
    },

    pauseBehavior(id) {
      const r = rules.get(id);
      if (!r) return false;
      r.status = 'paused';
      return true;
    },

    resumeBehavior(id) {
      const r = rules.get(id);
      if (!r || r.status === 'faulted') return false;
      r.status = 'running';
      return true;
    },

    removeBehavior(id) {
      return rules.delete(id);
    },

    listBehaviors(): readonly BehaviorRuleState[] {
      return [...rules.values()]
        .sort((a, b) => a.def.id.localeCompare(b.def.id))
        .map((r) => ({
          id: r.def.id,
          kind: r.def.kind,
          entityId: r.def.entityId,
          status: r.status,
          elapsedTicks: r.elapsedTicks,
          ...(r.lastError !== undefined ? { lastError: r.lastError } : {}),
          ...(r.lastActuation !== undefined ? { lastActuation: r.lastActuation } : {}),
        }));
    },

    setActorPose(entityId, pos, vel) {
      const a = ensureActor(entityId);
      a.pos = [pos[0], pos[1], pos[2]];
      if (vel) a.vel = [vel[0], vel[1], vel[2]];
    },

    readActorPose(entityId) {
      const a = actors.get(entityId);
      if (!a) return null;
      return {
        positionMeters: [
          Math.round(a.pos[0] * 1000) / 1000,
          Math.round(a.pos[1] * 1000) / 1000,
          Math.round(a.pos[2] * 1000) / 1000,
        ],
        velocityMetersPerSecond: [
          Math.round(a.vel[0] * 1000) / 1000,
          Math.round(a.vel[1] * 1000) / 1000,
          Math.round(a.vel[2] * 1000) / 1000,
        ],
        headingRadians: Math.round(a.heading * 1000) / 1000,
      };
    },

    registerPlatform(platform) {
      const start = platform.waypointsMeters[0] ?? platform.boundsMeters.min;
      platforms.set(platform.platformId, {
        def: platform,
        pos: [start[0], start[1], start[2]],
        vel: [0, 0, 0],
        waypointIdx: platform.waypointsMeters.length > 1 ? 1 : 0,
        lastAppliedTick: -1,
      });
    },

    stepRider(riderFeetMeters, riderVelocityMetersPerSecond, wantsJumpOff, simTick): RiderStepResult {
      stepPlatforms(simTick);
      const alreadyAppliedThisTick = lastRiderAppliedTick === simTick;
      lastRiderAppliedTick = simTick;

      let support: ActivePlatform | null = null;
      for (const p of platforms.values()) {
        const halfW = (p.def.boundsMeters.max[0] - p.def.boundsMeters.min[0]) * 0.5;
        const halfD = (p.def.boundsMeters.max[2] - p.def.boundsMeters.min[2]) * 0.5;
        const topY = p.pos[1] + (p.def.boundsMeters.max[1] - p.def.boundsMeters.min[1]);
        if (
          Math.abs(riderFeetMeters[0] - p.pos[0]) <= halfW + 0.05 &&
          Math.abs(riderFeetMeters[2] - p.pos[2]) <= halfD + 0.05 &&
          Math.abs(riderFeetMeters[1] - topY) <= 0.3
        ) {
          support = p;
          break;
        }
      }

      if (support && !wantsJumpOff) {
        lastRidingPlatformId = support.def.platformId;
        // Apply platform displacement AT MOST ONCE per fixed step (`PL-03`)
        const dx = alreadyAppliedThisTick ? 0 : support.vel[0] * FIXED_DT;
        const dy = alreadyAppliedThisTick ? 0 : support.vel[1] * FIXED_DT;
        const dz = alreadyAppliedThisTick ? 0 : support.vel[2] * FIXED_DT;
        return {
          riderPositionMeters: [
            riderFeetMeters[0] + dx,
            riderFeetMeters[1] + dy,
            riderFeetMeters[2] + dz,
          ],
          riderVelocityMetersPerSecond: [
            riderVelocityMetersPerSecond[0] + support.vel[0],
            riderVelocityMetersPerSecond[1] + support.vel[1],
            riderVelocityMetersPerSecond[2] + support.vel[2],
          ],
          ridingPlatformId: support.def.platformId,
          inheritedExitVelocityMetersPerSecond: [0, 0, 0],
        };
      }

      // Leaving platform (`wantsJumpOff` or stepped off edge): inherit platform exit velocity
      const prevPlat = support ?? (lastRidingPlatformId ? platforms.get(lastRidingPlatformId) ?? null : null);
      lastRidingPlatformId = null;
      const inherited: Vec3 = prevPlat ? [prevPlat.vel[0], prevPlat.vel[1], prevPlat.vel[2]] : [0, 0, 0];
      const jumpBoost = wantsJumpOff ? 4.8 : 0;
      return {
        riderPositionMeters: [riderFeetMeters[0], riderFeetMeters[1] + jumpBoost * FIXED_DT, riderFeetMeters[2]],
        riderVelocityMetersPerSecond: [
          riderVelocityMetersPerSecond[0] + inherited[0],
          riderVelocityMetersPerSecond[1] + inherited[1] + jumpBoost,
          riderVelocityMetersPerSecond[2] + inherited[2],
        ],
        ridingPlatformId: null,
        inheritedExitVelocityMetersPerSecond: inherited,
      };
    },

    startTimedAction(request, simTick) {
      if (request.durationTicks <= 0) return false;
      const actor = ensureActor(request.entityId);
      timedActions.set(request.actionId, {
        req: request,
        startTick: simTick,
        initialPos: [actor.pos[0], actor.pos[1], actor.pos[2]],
        completed: false,
      });
      return true;
    },

    upsertZoneRule(rule) {
      zoneRules.set(rule.id, rule);
    },

    removeZoneRule(id) {
      return zoneRules.delete(id);
    },

    evaluateZonesAt(actorId, feetMeters, waterDepthMeters, simTick) {
      let gravityScale = 1.0;
      let highestGravPriority = -Infinity;
      let speedMul = 1.0;
      let ax = 0, ay = 0, az = 0;
      let portalTeleportTo: Vec3 | null = null;
      let portalStatus: 'none' | 'teleported' | 'cooldown' | 'exit-blocked' = 'none';

      const orderedZones = [...zoneRules.values()].sort((a, b) => a.id.localeCompare(b.id));
      for (const z of orderedZones) {
        if (z.kind === 'low-gravity' && pointInBox(feetMeters, z.boundsMeters)) {
          if (z.priority >= highestGravPriority) {
            highestGravPriority = z.priority;
            gravityScale = z.gravityScale;
          }
        } else if (z.kind === 'modifier-zone' && pointInBox(feetMeters, z.boundsMeters)) {
          speedMul *= z.speedMultiplier;
          ax += z.accelerationBonus[0];
          ay += z.accelerationBonus[1];
          az += z.accelerationBonus[2];
        } else if (z.kind === 'portal-pair' && pointInBox(feetMeters, z.entryBoundsMeters)) {
          const cdKey = `${actorId}::${z.id}`;
          const linkKey = z.linkedPortalId ? `${actorId}::${z.linkedPortalId}` : null;
          const until = portalCooldownUntil.get(cdKey) ?? -1;
          if (simTick < until) {
            portalStatus = 'cooldown';
          } else if (z.exitBlocked) {
            portalStatus = 'exit-blocked';
          } else {
            portalTeleportTo = z.exitPositionMeters;
            portalStatus = 'teleported';
            portalCooldownUntil.set(cdKey, simTick + z.cooldownTicks);
            if (linkKey) portalCooldownUntil.set(linkKey, simTick + z.cooldownTicks);
          }
        }
      }

      // Combine with water-edge wading drag (`RL-04` & `FX-06`)
      if (waterDepthMeters > 0.05) {
        const wadeFactor = waterDepthMeters >= 0.8 ? 0.45 : 0.72;
        speedMul *= wadeFactor;
      }

      return {
        effectiveGravityScale: Math.round(gravityScale * 1000) / 1000,
        effectiveSpeedMultiplier: Math.round(speedMul * 1000) / 1000,
        accelerationBonus: [ax, ay, az],
        portalTeleportTo,
        portalStatus,
      };
    },

    exportPersistentState() {
      const payload = {
        schemaVersion: 1,
        actors: [...actors.entries()],
        rules: [...rules.entries()].map(([id, r]) => ({
          id,
          def: r.def,
          status: r.status,
          elapsedTicks: r.elapsedTicks,
          lastError: r.lastError,
          doorOpenState: r.doorOpenState,
          doorProgress: r.doorProgress,
          baseOrigin: r.baseOrigin,
        })),
        zones: [...zoneRules.values()],
      };
      return JSON.stringify(payload);
    },

    restorePersistentState(serialized) {
      const data = JSON.parse(serialized) as {
        actors: [EntityId, ActorPose][];
        rules: {
          id: string;
          def: BehaviorDefinition;
          status: InternalRule['status'];
          elapsedTicks: number;
          lastError?: string;
          doorOpenState: boolean;
          doorProgress: number;
          baseOrigin: [number, number, number];
        }[];
        zones: SpatialZoneRule[];
      };
      actors.clear();
      for (const [id, pose] of data.actors) actors.set(id, pose);
      rules.clear();
      for (const r of data.rules) {
        rules.set(r.id, {
          def: r.def,
          status: r.status,
          elapsedTicks: r.elapsedTicks,
          ...(r.lastError !== undefined ? { lastError: r.lastError } : {}),
          doorOpenState: r.doorOpenState,
          doorProgress: r.doorProgress,
          baseOrigin: r.baseOrigin,
        });
      }
      zoneRules.clear();
      for (const z of data.zones) zoneRules.set(z.id, z);
    },
  };

  return { service, step };
}
