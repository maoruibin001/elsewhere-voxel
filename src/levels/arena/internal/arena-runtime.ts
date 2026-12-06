// @deterministic
import type {
  ArenaMatchReadback, ArenaPatrolUnit, ArenaService, ArenaTargetStatus, ArenaTriggerRecord, ArenaZoneId,
} from '../../../contracts/services/arena.ts';
import type { LevelDef } from '../../../contracts/services/levels.ts';
import type { Aabb, EntityId, Vec3 } from '../../../contracts/world.ts';

const FORTRESS_MIN: Vec3 = [-60, 0, -60];
const FORTRESS_MAX: Vec3 = [60, 24, 60];

export const arenaZones: Readonly<Record<ArenaZoneId, Aabb>> = {
  'spawn-bay': { min: [-32, 0, -8], max: [-22, 6, 8] },
  'west-track': { min: [-48, 0, -36], max: [-24, 5, 36] },
  'assembly-bench': { min: [-36, 0, -18], max: [-28, 4, -10] },
  'gantry-sensor': { min: [-36, 0, 10], max: [-28, 8, 18] },
  'midfield-capture': { min: [-8, 0, -8], max: [8, 4, 8] },
  'north-bridge': { min: [-16, 2, -48], max: [16, 6, -34] },
  'south-trench': { min: [-16, -2, 34], max: [16, 1, 48] },
  'jump-ramp': { min: [10, 0, 14], max: [22, 4, 24] },
  'east-range': { min: [28, 0, -24], max: [54, 8, 24] },
  'patrol-sector': { min: [16, 0, -44], max: [48, 12, -12] },
};

export const combatArenaLevelDef: LevelDef = {
  schemaVersion: 1,
  id: 'combat-arena',
  revision: 1,
  title: '战术竞技场',
  requires: ['arena@1'],
  rules: [],
  panels: ['arena-hud'],
  spawn: { origin: [-26, 0, 0.5], yawQuarter: 3 },
  setup: [
    // Main arena floor (-60..60 m -> -240..240 cells)
    { type: 'fillBox', aabb: { min: [-128, -4, -128], max: [128, 0, 128] }, materialId: 'stone' },
    // Midfield cover & capture platform
    { type: 'fillBox', aabb: { min: [-32, 0, -32], max: [32, 2, 32] }, materialId: 'limestone' },
    { type: 'fillBox', aabb: { min: [-12, 2, -28], max: [12, 10, -24] }, materialId: 'stone' },
    // North bridge deck
    { type: 'fillBox', aabb: { min: [-64, 8, -120], max: [64, 10, -96] }, materialId: 'metal' },
    // East range backstop & patrol tower
    { type: 'fillBox', aabb: { min: [112, 0, -64], max: [124, 18, 64] }, materialId: 'brick' },
    { type: 'fillBox', aabb: { min: [96, 0, -112], max: [112, 32, -96] }, materialId: 'stone' },
  ],
};

function pointInBox(p: Vec3, b: Aabb): boolean {
  return (
    p[0] >= b.min[0] && p[0] <= b.max[0] &&
    p[1] >= b.min[1] && p[1] <= b.max[1] &&
    p[2] >= b.min[2] && p[2] <= b.max[2]
  );
}

const PATROL_WAYPOINTS: readonly Vec3[] = [
  [20, 1.5, -40],
  [44, 1.5, -40],
  [44, 1.5, -16],
  [20, 1.5, -16],
];

export function createArenaRuntime(): {
  readonly service: ArenaService;
  step(simTick: number): void;
} {
  let resetCount = 0;
  let sessionSeed = 1;
  let simTick = 0;
  let redScore = 0;
  let blueScore = 0;
  let captureProgress = 0;
  let cratePos: [number, number, number] = [-12, 0.5, 0];
  const actorPositions = new Map<EntityId, [number, number, number]>();
  const actorZones = new Map<EntityId, Set<ArenaZoneId>>();
  const triggers: ArenaTriggerRecord[] = [];
  let targets: ArenaTargetStatus[] = [];
  let dronePos: [number, number, number] = [20, 1.5, -40];
  let droneWaypoint = 1;
  let droneHeading = 0;
  let towerHeading = 0;
  let towerAlert: EntityId | null = null;

  function initState(seed: number): void {
    sessionSeed = seed >>> 0;
    simTick = 0;
    redScore = 0;
    blueScore = 0;
    captureProgress = 0;
    cratePos = [-12, 0.5, 0];
    actorPositions.clear();
    actorZones.clear();
    triggers.length = 0;
    dronePos = [PATROL_WAYPOINTS[0]![0], PATROL_WAYPOINTS[0]![1], PATROL_WAYPOINTS[0]![2]];
    droneWaypoint = 1;
    droneHeading = 0;
    towerHeading = 0;
    towerAlert = null;
    targets = [
      { targetId: 'target-wood', materialId: 'wood', positionMeters: [38, 1.5, -12], integrity: 100, destroyed: false },
      { targetId: 'target-stone', materialId: 'stone', positionMeters: [42, 1.5, 0], integrity: 200, destroyed: false },
      { targetId: 'target-armor', materialId: 'metal', positionMeters: [46, 1.5, 12], integrity: 400, destroyed: false },
    ];
  }

  initState(1);

  function snapshot(): ArenaMatchReadback {
    const crateOnPlatform = pointInBox(cratePos, arenaZones['midfield-capture']);
    const patrolUnits: ArenaPatrolUnit[] = [
      {
        unitId: 'drone-alpha',
        kind: 'patrol-drone',
        positionMeters: [
          Math.round(dronePos[0] * 1000) / 1000,
          Math.round(dronePos[1] * 1000) / 1000,
          Math.round(dronePos[2] * 1000) / 1000,
        ],
        headingRadians: Math.round(droneHeading * 1000) / 1000,
        waypointIndex: droneWaypoint,
        alertTargetId: towerAlert,
      },
      {
        unitId: 'tower-east',
        kind: 'turret-tower',
        positionMeters: [32, 8, -28],
        headingRadians: Math.round(towerHeading * 1000) / 1000,
        waypointIndex: 0,
        alertTargetId: towerAlert,
      },
    ];
    return {
      sessionId: `arena-seed-${sessionSeed}-r${resetCount}`,
      simTick,
      resetCount,
      score: { red: redScore, blue: blueScore },
      captureProgress: Math.round(captureProgress * 1000) / 1000,
      crateOnPlatform,
      triggers: triggers.slice(),
      targets: targets.map((t) => ({ ...t })),
      patrolUnits,
    };
  }

  function step(nextTick: number): void {
    simTick = nextTick;

    // Advance patrol drone along rectangular waypoint loop (`CA-06`)
    const goal = PATROL_WAYPOINTS[droneWaypoint]!;
    const dx = goal[0] - dronePos[0];
    const dz = goal[2] - dronePos[2];
    const dist = Math.hypot(dx, dz);
    const speedPerStep = 6.0 / 60;
    if (dist <= speedPerStep) {
      dronePos[0] = goal[0];
      dronePos[2] = goal[2];
      droneWaypoint = (droneWaypoint + 1) % PATROL_WAYPOINTS.length;
    } else {
      dronePos[0] += (dx / dist) * speedPerStep;
      dronePos[2] += (dz / dist) * speedPerStep;
      droneHeading = Math.atan2(dz, dx);
    }

    // Turret tower scans or locks onto actor inside patrol-sector
    let detected: EntityId | null = null;
    for (const [actorId, pos] of actorPositions) {
      if (pointInBox(pos, arenaZones['patrol-sector'])) {
        detected = actorId;
        towerHeading = Math.atan2(pos[2] - (-28), pos[0] - 32);
        break;
      }
    }
    towerAlert = detected;
    if (!detected) {
      towerHeading = (towerHeading + 0.03) % (Math.PI * 2);
    }

    // Capture progress ONLY advances when a human/vehicle actor is in midfield-capture (NOT crate alone! `CA-03`)
    let actorCapturing = false;
    for (const pos of actorPositions.values()) {
      if (pointInBox(pos, arenaZones['midfield-capture'])) {
        actorCapturing = true;
        break;
      }
    }
    if (actorCapturing) {
      captureProgress = Math.min(1, captureProgress + 1 / 120);
      if (captureProgress >= 1 && simTick % 60 === 0) redScore += 10;
    }
  }

  const service: ArenaService = {
    zoneBounds: arenaZones,

    resetMatch(seed = 1) {
      resetCount++;
      initState(seed);
      return snapshot();
    },

    readMatch() {
      return snapshot();
    },

    moveActor(actorId, locomotion, targetMeters) {
      // Enforce fortress outer wall boundary (`CA-05`) + central cover obstacle (`CA-03`)
      const clampedX = Math.max(FORTRESS_MIN[0] + 0.5, Math.min(FORTRESS_MAX[0] - 0.5, targetMeters[0]));
      const clampedZ = Math.max(FORTRESS_MIN[2] + 0.5, Math.min(FORTRESS_MAX[2] - 0.5, targetMeters[2]));
      const insideFortressBounds = clampedX === targetMeters[0] && clampedZ === targetMeters[2];

      let finalX = clampedX;
      let finalY = Math.max(0, targetMeters[1]);
      let finalZ = clampedZ;
      let grounded = true;

      // South trench locomotion differentiation (`CA-04`): wheels bog down at trench edge, tracks cross, foot steps down
      const inTrench = pointInBox([finalX, 0, finalZ], { min: [-16, -3, 34], max: [16, 2, 48] });
      if (inTrench) {
        if (locomotion === 'wheel') {
          finalZ = 33.5; // wheeled chassis blocked by steep trench lip
        } else if (locomotion === 'track') {
          finalY = 0.0; // tracked vehicle bridges trench cleanly
        } else {
          finalY = -1.5; // foot actor drops into trench floor
        }
      }

      // North bridge elevated deck (`CA-04`)
      if (pointInBox([finalX, 3, finalZ], arenaZones['north-bridge'])) {
        finalY = 2.5;
      }

      // Jump ramp launch (`CA-04`)
      if (pointInBox([finalX, 1, finalZ], arenaZones['jump-ramp'])) {
        finalY = 2.8;
        grounded = locomotion === 'foot' ? true : false;
      }

      const nextPos: [number, number, number] = [finalX, finalY, finalZ];
      actorPositions.set(actorId, nextPos);

      const prevSet = actorZones.get(actorId) ?? new Set<ArenaZoneId>();
      const nextSet = new Set<ArenaZoneId>();
      for (const zoneId of Object.keys(arenaZones) as ArenaZoneId[]) {
        const box = arenaZones[zoneId];
        if (nextPos[0] >= box.min[0] && nextPos[0] <= box.max[0] && nextPos[2] >= box.min[2] && nextPos[2] <= box.max[2]) {
          nextSet.add(zoneId);
          if (!prevSet.has(zoneId)) {
            triggers.push({ event: 'enter', zoneId, actorId, simTick });
          }
        }
      }
      for (const oldZone of prevSet) {
        if (!nextSet.has(oldZone)) {
          triggers.push({ event: 'exit', zoneId: oldZone, actorId, simTick });
        }
      }
      actorZones.set(actorId, nextSet);

      return {
        positionMeters: [nextPos[0], nextPos[1], nextPos[2]],
        grounded,
        insideFortressBounds,
        activeZones: [...nextSet].sort(),
      };
    },

    pushMidfieldCrate(impulseMeters) {
      // Midfield cover wall at z in [-7, -6], x in [-3, 3] blocks crate push
      const nextX = Math.max(-24, Math.min(24, cratePos[0] + impulseMeters[0]));
      let nextZ = Math.max(-24, Math.min(24, cratePos[2] + impulseMeters[2]));
      if (nextX > -3 && nextX < 3 && nextZ < -5.5 && cratePos[2] >= -5.5) {
        nextZ = -5.5;
      }
      cratePos = [nextX, 0.5, nextZ];
      return {
        cratePositionMeters: [cratePos[0], cratePos[1], cratePos[2]],
        onCapturePad: pointInBox(cratePos, arenaZones['midfield-capture']),
      };
    },

    hitRangeTarget(targetId, damage) {
      const idx = targets.findIndex((t) => t.targetId === targetId);
      if (idx < 0) return null;
      const cur = targets[idx]!;
      const resistance = cur.materialId === 'metal' ? 0.4 : cur.materialId === 'stone' ? 0.7 : 1.0;
      const effective = Math.max(0, damage * resistance);
      const nextIntegrity = Math.max(0, Math.round((cur.integrity - effective) * 100) / 100);
      const updated: ArenaTargetStatus = {
        ...cur,
        integrity: nextIntegrity,
        destroyed: nextIntegrity <= 0,
      };
      targets[idx] = updated;
      if (!cur.destroyed && updated.destroyed) redScore += 25;
      return updated;
    },

    stepArena(tick) {
      step(tick);
      return snapshot();
    },
  };

  return { service, step };
}
