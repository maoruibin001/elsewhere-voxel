// @deterministic
import type { LevelDef } from '../../contracts/services/levels.ts';
import type {
  BlueprintPartPlacement, BlueprintValidationReport, RobocraftPrefabSpec,
  RobocraftService, VehicleTelemetry, VoxelDamageReport,
} from '../../contracts/services/robocraft.ts';
import type { Vec3 } from '../../contracts/world.ts';

const ALL_FACES = ['+x', '-x', '+y', '-y', '+z', '-z'] as const;
const MAX_BLUEPRINT_CELLS = 8192;
const DISMOUNT_COOLDOWN_TICKS = 30;

/** Exact 34 atomic prefabs catalog (`RC-01`). */
export const ROBOCRAFT_PREFABS: readonly RobocraftPrefabSpec[] = [
  // 1-6: Chassis (6)
  { prefabId: 'chassis-cube-1x1', title: '标准轻合金方块', category: 'chassis', sizeCells: [1, 1, 1], massKg: 12, maxHp: 100, attachFaces: ALL_FACES },
  { prefabId: 'chassis-beam-1x3', title: '三格承重纵梁', category: 'chassis', sizeCells: [1, 1, 3], massKg: 32, maxHp: 260, attachFaces: ALL_FACES },
  { prefabId: 'chassis-plate-2x2', title: '双格底盘平板', category: 'chassis', sizeCells: [2, 1, 2], massKg: 42, maxHp: 340, attachFaces: ALL_FACES },
  { prefabId: 'chassis-wedge-1x2', title: '导流斜面楔块', category: 'chassis', sizeCells: [1, 1, 2], massKg: 18, maxHp: 160, attachFaces: ['-y', '-z', '+x', '-x'] },
  { prefabId: 'chassis-corner-1x1', title: '轻量化转角块', category: 'chassis', sizeCells: [1, 1, 1], massKg: 8, maxHp: 85, attachFaces: ['-x', '-y', '-z'] },
  { prefabId: 'chassis-hollow-frame-5x5', title: '五格中空龙门框', category: 'chassis', sizeCells: [5, 5, 1], massKg: 64, maxHp: 420, attachFaces: ALL_FACES },
  // 7-8: Cockpits (2)
  { prefabId: 'cockpit-rover-mk1', title: '单人地面驾驶舱', category: 'cockpit', sizeCells: [2, 2, 2], massKg: 85, maxHp: 500, attachFaces: ['-y', '-z', '+x', '-x'] },
  { prefabId: 'cockpit-aero-canopy', title: '流线飞行座舱', category: 'cockpit', sizeCells: [2, 2, 3], massKg: 95, maxHp: 480, attachFaces: ['-y', '-z'] },
  // 9-12: Wheels (4)
  { prefabId: 'wheel-scout-light', title: '侦察转向轻轮', category: 'wheel', sizeCells: [1, 2, 2], massKg: 24, maxHp: 180, thrustNewtons: 1600, attachFaces: ['+x', '-x'] },
  { prefabId: 'wheel-scout-drive', title: '侦察驱动轮', category: 'wheel', sizeCells: [1, 2, 2], massKg: 26, maxHp: 190, thrustNewtons: 2100, attachFaces: ['+x', '-x'] },
  { prefabId: 'wheel-heavy-offroad', title: '重型越野宽轮', category: 'wheel', sizeCells: [2, 3, 3], massKg: 68, maxHp: 420, thrustNewtons: 4200, attachFaces: ['+x', '-x'] },
  { prefabId: 'wheel-omni-roller', title: '全向麦克纳姆轮', category: 'wheel', sizeCells: [1, 2, 2], massKg: 34, maxHp: 210, thrustNewtons: 1850, attachFaces: ['+x', '-x'] },
  // 13-14: Tracks (2)
  { prefabId: 'track-light-bogie', title: '轻型悬挂履带组', category: 'track', sizeCells: [2, 2, 4], massKg: 110, maxHp: 680, thrustNewtons: 5600, attachFaces: ['+x', '-x', '+y'] },
  { prefabId: 'track-siege-heavy', title: '重装攻城履带', category: 'track', sizeCells: [2, 3, 6], massKg: 240, maxHp: 1350, thrustNewtons: 11000, attachFaces: ['+x', '-x', '+y'] },
  // 15-18: Thrusters (4)
  { prefabId: 'thruster-micro-rcs', title: '姿态微调喷口', category: 'thruster', sizeCells: [1, 1, 1], massKg: 10, maxHp: 90, thrustNewtons: 950, attachFaces: ['-z', '+y', '-y'] },
  { prefabId: 'thruster-jet-mk1', title: '标准涡喷推进器', category: 'thruster', sizeCells: [1, 1, 2], massKg: 28, maxHp: 200, thrustNewtons: 3800, attachFaces: ['+z', '-y'] },
  { prefabId: 'thruster-afterburner-mk2', title: '加力重型推进器', category: 'thruster', sizeCells: [2, 2, 3], massKg: 76, maxHp: 440, thrustNewtons: 9600, attachFaces: ['+z', '-y', '+x', '-x'] },
  { prefabId: 'thruster-vtol-nozzle', title: '垂直起降矢量喷口', category: 'thruster', sizeCells: [2, 1, 2], massKg: 40, maxHp: 260, thrustNewtons: 5200, liftCoefficient: 1.4, attachFaces: ['+y', '+x', '-x'] },
  // 19-21: Wings & Aerofoils (3)
  { prefabId: 'wing-main-foil', title: '主升力机翼', category: 'wing', sizeCells: [4, 1, 2], massKg: 30, maxHp: 220, liftCoefficient: 2.2, attachFaces: ['+x', '-x'] },
  { prefabId: 'wing-canard-small', title: '前置鸭翼', category: 'wing', sizeCells: [2, 1, 1], massKg: 12, maxHp: 110, liftCoefficient: 0.9, attachFaces: ['+x', '-x'] },
  { prefabId: 'wing-tail-rudder', title: '垂直安定尾翼', category: 'wing', sizeCells: [1, 2, 2], massKg: 16, maxHp: 140, liftCoefficient: 0.6, attachFaces: ['-y'] },
  // 22-23: Hover blades (2)
  { prefabId: 'hover-pad-light', title: '轻型气垫悬浮风扇', category: 'hover', sizeCells: [2, 1, 2], massKg: 32, maxHp: 230, thrustNewtons: 2600, liftCoefficient: 1.8, attachFaces: ALL_FACES },
  { prefabId: 'hover-turbine-heavy', title: '重型磁浮涵道', category: 'hover', sizeCells: [3, 1, 3], massKg: 72, maxHp: 490, thrustNewtons: 6200, liftCoefficient: 3.1, attachFaces: ALL_FACES },
  // 24-26: Articulated Joints & Legs (3)
  { prefabId: 'joint-yaw-turntable', title: '水平旋转云台关节', category: 'joint', sizeCells: [2, 1, 2], massKg: 28, maxHp: 310, attachFaces: ['+y', '-y'] },
  { prefabId: 'joint-pitch-hinge', title: '俯仰伺服铰链', category: 'joint', sizeCells: [1, 1, 1], massKg: 14, maxHp: 190, attachFaces: ['+x', '-x', '+z', '-z'] },
  { prefabId: 'joint-mech-walker-leg', title: '二自由度步行机械足', category: 'joint', sizeCells: [1, 3, 2], massKg: 64, maxHp: 520, thrustNewtons: 3400, attachFaces: ['+x', '-x', '+y'] },
  // 27-29: Weapons (3)
  { prefabId: 'weapon-laser-repeater', title: '脉冲激光连射炮', category: 'weapon', sizeCells: [1, 2, 2], massKg: 35, maxHp: 210, attachFaces: ['-y'] },
  { prefabId: 'weapon-plasma-mortar', title: '电浆曲射重炮', category: 'weapon', sizeCells: [2, 2, 3], massKg: 82, maxHp: 360, attachFaces: ['-y'] },
  { prefabId: 'weapon-rail-cannon', title: '电磁穿甲长炮', category: 'weapon', sizeCells: [1, 2, 4], massKg: 90, maxHp: 320, attachFaces: ['-y'] },
  // 30-32: Armor (3)
  { prefabId: 'armor-reactive-plate', title: '反应装甲护板', category: 'armor', sizeCells: [2, 2, 1], massKg: 58, maxHp: 900, attachFaces: ['+z', '-z'] },
  { prefabId: 'armor-electro-shield', title: '能量偏导护盾片', category: 'armor', sizeCells: [2, 1, 2], massKg: 36, maxHp: 750, attachFaces: ['-y', '+x', '-x'] },
  { prefabId: 'armor-bumper-ram', title: '前向破障撞角', category: 'armor', sizeCells: [3, 1, 1], massKg: 50, maxHp: 820, attachFaces: ['+z'] },
  // 33: Sensor (1)
  { prefabId: 'sensor-radar-dome', title: '相控阵侦测雷达', category: 'sensor', sizeCells: [2, 2, 2], massKg: 22, maxHp: 150, attachFaces: ['-y'] },
  // 34: Power (1)
  { prefabId: 'power-fusion-core', title: '紧凑聚变动力核心', category: 'power', sizeCells: [2, 2, 2], massKg: 120, maxHp: 650, attachFaces: ALL_FACES },
];

export const robocraftProvingGroundLevel: LevelDef = {
  schemaVersion: 1,
  id: 'robocraft-proving-ground',
  revision: 1,
  title: '机体拼装与试驾场',
  requires: ['robocraft@1'],
  rules: [],
  panels: ['robocraft-hud'],
  spawn: { origin: [0.5, 0, 12], yawQuarter: 0 },
  setup: [
    { type: 'fillBox', aabb: { min: [-128, -4, -128], max: [128, 0, 128] }, materialId: 'stone' },
    { type: 'fillBox', aabb: { min: [-20, 0, -40], max: [20, 1, -16] }, materialId: 'metal' },
  ],
};

function rotatedSize(size: readonly [number, number, number], yawQuarter: 0 | 1 | 2 | 3): readonly [number, number, number] {
  return yawQuarter % 2 === 0 ? size : [size[2], size[1], size[0]];
}

function partCells(part: BlueprintPartPlacement, spec: RobocraftPrefabSpec): readonly string[] {
  const [sx, sy, sz] = rotatedSize(spec.sizeCells, part.yawQuarter);
  const cells: string[] = [];
  for (let dz = 0; dz < sz; dz++) {
    for (let dy = 0; dy < sy; dy++) {
      for (let dx = 0; dx < sx; dx++) {
        // Hollow 5x5 frame leaves interior 3x3 opening empty (`RC-03`)
        if (spec.prefabId === 'chassis-hollow-frame-5x5') {
          const isInteriorX = sx === 5 ? dx >= 1 && dx <= 3 : true;
          const isInteriorZ = sz === 5 ? dz >= 1 && dz <= 3 : true;
          const isInteriorY = dy >= 1 && dy <= 3;
          if (isInteriorX && isInteriorY && isInteriorZ) continue;
        }
        cells.push(`${part.minCell[0] + dx},${part.minCell[1] + dy},${part.minCell[2] + dz}`);
      }
    }
  }
  return cells;
}

const PRESETS: readonly { readonly presetId: string; readonly title: string; readonly parts: readonly BlueprintPartPlacement[] }[] = [
  {
    presetId: 'scout-buggy',
    title: '轻型四轮侦察车',
    parts: [
      { partId: 'core', prefabId: 'power-fusion-core', minCell: [0, 1, 0], yawQuarter: 0 },
      { partId: 'cockpit', prefabId: 'cockpit-rover-mk1', minCell: [0, 3, 0], yawQuarter: 0 },
      { partId: 'deck', prefabId: 'chassis-plate-2x2', minCell: [0, 0, 0], yawQuarter: 0 },
      { partId: 'wheel-fl', prefabId: 'wheel-scout-light', minCell: [-1, 0, 0], yawQuarter: 0 },
      { partId: 'wheel-fr', prefabId: 'wheel-scout-light', minCell: [2, 0, 0], yawQuarter: 0 },
      { partId: 'gun', prefabId: 'weapon-laser-repeater', minCell: [0, 5, 0], yawQuarter: 0 },
    ],
  },
  {
    presetId: 'siege-tank',
    title: '重装双履带主战坦克',
    parts: [
      { partId: 'core', prefabId: 'power-fusion-core', minCell: [0, 1, 1], yawQuarter: 0 },
      { partId: 'cockpit', prefabId: 'cockpit-rover-mk1', minCell: [0, 3, 1], yawQuarter: 0 },
      { partId: 'hull', prefabId: 'chassis-plate-2x2', minCell: [0, 0, 1], yawQuarter: 0 },
      { partId: 'track-l', prefabId: 'track-light-bogie', minCell: [-2, 0, 0], yawQuarter: 0 },
      { partId: 'track-r', prefabId: 'track-light-bogie', minCell: [2, 0, 0], yawQuarter: 0 },
      { partId: 'cannon', prefabId: 'weapon-plasma-mortar', minCell: [0, 5, 1], yawQuarter: 0 },
    ],
  },
  {
    presetId: 'falcon-vtol',
    title: '猎鹰固定翼垂直起降机',
    parts: [
      { partId: 'cockpit', prefabId: 'cockpit-aero-canopy', minCell: [0, 1, 0], yawQuarter: 0 },
      { partId: 'vtol', prefabId: 'thruster-vtol-nozzle', minCell: [0, 0, 0], yawQuarter: 0 },
      { partId: 'jet', prefabId: 'thruster-jet-mk1', minCell: [0, 1, 3], yawQuarter: 0 },
      { partId: 'wing-l', prefabId: 'wing-main-foil', minCell: [-4, 1, 1], yawQuarter: 0 },
      { partId: 'wing-r', prefabId: 'wing-main-foil', minCell: [2, 1, 1], yawQuarter: 0 },
    ],
  },
  {
    presetId: 'strider-mech',
    title: '双足步行关节机甲',
    parts: [
      { partId: 'cockpit', prefabId: 'cockpit-rover-mk1', minCell: [0, 3, 0], yawQuarter: 0 },
      { partId: 'pelvis', prefabId: 'chassis-plate-2x2', minCell: [0, 2, 0], yawQuarter: 0 },
      { partId: 'leg-l', prefabId: 'joint-mech-walker-leg', minCell: [-1, 0, 0], yawQuarter: 0 },
      { partId: 'leg-r', prefabId: 'joint-mech-walker-leg', minCell: [2, 0, 0], yawQuarter: 0 },
      { partId: 'rail', prefabId: 'weapon-rail-cannon', minCell: [0, 5, 0], yawQuarter: 0 },
    ],
  },
];

interface LivePart {
  readonly placement: BlueprintPartPlacement;
  readonly spec: RobocraftPrefabSpec;
  hp: number;
  attached: boolean;
}

interface LiveVehicle {
  readonly vehicleId: string;
  readonly presetId: string;
  driverActorId: string | null;
  lastBoardOrDismountTick: number;
  pos: [number, number, number];
  vel: [number, number, number];
  yaw: number;
  parts: Map<string, LivePart>;
  jointPhases: Record<string, number>;
}

export function createRobocraftService(): RobocraftService {
  const prefabMap = new Map(ROBOCRAFT_PREFABS.map((p) => [p.prefabId, p]));
  const vehicles = new Map<string, LiveVehicle>();

  function computeConnectivity(parts: readonly { partId: string; placement: BlueprintPartPlacement; spec: RobocraftPrefabSpec }[]): {
    readonly cellOwner: Map<string, string>;
    readonly overlaps: Set<string>;
    readonly disconnected: Set<string>;
  } {
    const cellOwner = new Map<string, string>();
    const overlaps = new Set<string>();
    const adj = new Map<string, Set<string>>();
    for (const p of parts) adj.set(p.partId, new Set());

    for (const p of parts) {
      for (const key of partCells(p.placement, p.spec)) {
        const prev = cellOwner.get(key);
        if (prev && prev !== p.partId) {
          overlaps.add(prev);
          overlaps.add(p.partId);
        } else {
          cellOwner.set(key, p.partId);
        }
      }
    }

    const dirs = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]] as const;
    for (const [key, owner] of cellOwner) {
      const [x, y, z] = key.split(',').map(Number);
      for (const [dx, dy, dz] of dirs) {
        const neighbor = cellOwner.get(`${x! + dx},${y! + dy},${z! + dz}`);
        if (neighbor && neighbor !== owner) {
          adj.get(owner)?.add(neighbor);
          adj.get(neighbor)?.add(owner);
        }
      }
    }

    const root = parts.find((p) => p.spec.category === 'cockpit') ?? parts[0];
    const visited = new Set<string>();
    if (root) {
      const queue = [root.partId];
      visited.add(root.partId);
      while (queue.length > 0) {
        const cur = queue.shift()!;
        for (const nxt of adj.get(cur) ?? []) {
          if (!visited.has(nxt)) {
            visited.add(nxt);
            queue.push(nxt);
          }
        }
      }
    }
    const disconnected = new Set<string>();
    for (const p of parts) {
      if (!visited.has(p.partId)) disconnected.add(p.partId);
    }
    return { cellOwner, overlaps, disconnected };
  }

  function computeWeights(v: LiveVehicle): { readonly drive: number; readonly steer: number; readonly lift: number } {
    let driveRaw = 0;
    let steerRaw = 0;
    let liftRaw = 0;
    for (const p of v.parts.values()) {
      if (!p.attached || p.hp <= 0) continue;
      if (p.spec.category === 'wheel' || p.spec.category === 'track' || p.spec.category === 'thruster' || p.spec.category === 'joint') {
        driveRaw += p.spec.thrustNewtons ?? 1000;
      }
      if (p.spec.category === 'wheel' || p.spec.category === 'track' || p.spec.category === 'wing' || p.spec.category === 'hover') {
        steerRaw += 1;
      }
      if (p.spec.category === 'wing' || p.spec.category === 'hover' || (p.spec.liftCoefficient ?? 0) > 0) {
        liftRaw += (p.spec.liftCoefficient ?? 1) * 2000;
      }
    }
    const sum = driveRaw + steerRaw * 1500 + liftRaw || 1;
    return {
      drive: Math.round((driveRaw / sum) * 1000) / 1000,
      steer: Math.round(((steerRaw * 1500) / sum) * 1000) / 1000,
      lift: Math.round((liftRaw / sum) * 1000) / 1000,
    };
  }

  function toTelemetry(v: LiveVehicle, currentTick = v.lastBoardOrDismountTick): VehicleTelemetry {
    const activePartIds: string[] = [];
    const detachedPartIds: string[] = [];
    for (const [id, p] of v.parts) {
      if (p.attached && p.hp > 0) activePartIds.push(id);
      else detachedPartIds.push(id);
    }
    const altitude = Math.max(0, v.pos[1]);
    const hasAeroOrHover = [...v.parts.values()].some(
      (p) => p.attached && p.hp > 0 && (p.spec.category === 'wing' || p.spec.category === 'hover' || (p.spec.liftCoefficient ?? 0) > 0),
    );
    // Ground effect boosts lift up to 1.35x near ground and decays exponentially with altitude (`RC-08`)
    const groundEffect = hasAeroOrHover ? Math.round((1 + 0.35 * Math.exp(-altitude / 3.0)) * 1000) / 1000 : 1.0;
    const remCooldown = Math.max(0, DISMOUNT_COOLDOWN_TICKS - (currentTick - v.lastBoardOrDismountTick));

    return {
      vehicleId: v.vehicleId,
      presetId: v.presetId,
      driverActorId: v.driverActorId,
      dismountCooldownTicks: remCooldown,
      positionMeters: [
        Math.round(v.pos[0] * 1000) / 1000,
        Math.round(v.pos[1] * 1000) / 1000,
        Math.round(v.pos[2] * 1000) / 1000,
      ],
      velocityMetersPerSecond: [
        Math.round(v.vel[0] * 1000) / 1000,
        Math.round(v.vel[1] * 1000) / 1000,
        Math.round(v.vel[2] * 1000) / 1000,
      ],
      altitudeMeters: Math.round(altitude * 1000) / 1000,
      groundEffectFactor: groundEffect,
      yawRadians: Math.round(v.yaw * 1000) / 1000,
      activePartIds: activePartIds.sort(),
      detachedPartIds: detachedPartIds.sort(),
      jointPhasesRadians: { ...v.jointPhases },
      controlWeights: computeWeights(v),
    };
  }

  return {
    listPrefabs() {
      return ROBOCRAFT_PREFABS;
    },

    getPrefab(prefabId) {
      return prefabMap.get(prefabId) ?? null;
    },

    validateBlueprint(parts: readonly BlueprintPartPlacement[]): BlueprintValidationReport {
      const resolved: { partId: string; placement: BlueprintPartPlacement; spec: RobocraftPrefabSpec }[] = [];
      for (const p of parts) {
        const spec = prefabMap.get(p.prefabId);
        if (spec) resolved.push({ partId: p.partId, placement: p, spec });
      }

      const { cellOwner, overlaps, disconnected } = computeConnectivity(resolved);
      let totalMass = 0;
      let wx = 0, wy = 0, wz = 0;
      let hasCockpit = false;
      let hasMobility = false;

      for (const r of resolved) {
        totalMass += r.spec.massKg;
        const [sx, sy, sz] = rotatedSize(r.spec.sizeCells, r.placement.yawQuarter);
        wx += (r.placement.minCell[0] + sx * 0.5) * r.spec.massKg;
        wy += (r.placement.minCell[1] + sy * 0.5) * r.spec.massKg;
        wz += (r.placement.minCell[2] + sz * 0.5) * r.spec.massKg;
        if (r.spec.category === 'cockpit') hasCockpit = true;
        if (['wheel', 'track', 'thruster', 'hover', 'joint'].includes(r.spec.category)) hasMobility = true;
      }

      const missingCoreRoles: string[] = [];
      if (!hasCockpit) missingCoreRoles.push('cockpit');
      if (!hasMobility) missingCoreRoles.push('mobility');

      const com: Vec3 = totalMass > 0
        ? [Math.round((wx / totalMass) * 1000) / 1000, Math.round((wy / totalMass) * 1000) / 1000, Math.round((wz / totalMass) * 1000) / 1000]
        : [0, 0, 0];

      const valid =
        resolved.length === parts.length &&
        parts.length > 0 &&
        cellOwner.size <= MAX_BLUEPRINT_CELLS &&
        overlaps.size === 0 &&
        disconnected.size === 0 &&
        missingCoreRoles.length === 0;

      return {
        valid,
        occupiedCells: cellOwner.size,
        totalMassKg: totalMass,
        centerOfMassCells: com,
        disconnectedPartIds: [...disconnected].sort(),
        overlappingPartIds: [...overlaps].sort(),
        missingCoreRoles,
      };
    },

    checkClearance(parts, gapWidthMeters, gapHeightMeters) {
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      let hasHollowFrame = false;
      for (const p of parts) {
        const spec = prefabMap.get(p.prefabId);
        if (!spec) continue;
        if (spec.prefabId === 'chassis-hollow-frame-5x5') hasHollowFrame = true;
        const [sx, sy] = rotatedSize(spec.sizeCells, p.yawQuarter);
        minX = Math.min(minX, p.minCell[0]);
        maxX = Math.max(maxX, p.minCell[0] + sx);
        minY = Math.min(minY, p.minCell[1]);
        maxY = Math.max(maxY, p.minCell[1] + sy);
      }
      const widthM = minX === Infinity ? 0 : (maxX - minX) * 0.25;
      const heightM = minY === Infinity ? 0 : (maxY - minY) * 0.25;
      return {
        passesOuterGap: widthM + 0.1 <= gapWidthMeters && heightM + 0.1 <= gapHeightMeters,
        passesHollowInterior: hasHollowFrame,
      };
    },

    listPresets() {
      return PRESETS;
    },

    spawnPreset(vehicleId, presetId, originMeters) {
      const preset = PRESETS.find((p) => p.presetId === presetId);
      if (!preset) return null;
      const map = new Map<string, LivePart>();
      const jointPhases: Record<string, number> = {};
      for (const placement of preset.parts) {
        const spec = prefabMap.get(placement.prefabId);
        if (!spec) return null;
        map.set(placement.partId, { placement, spec, hp: spec.maxHp, attached: true });
        if (spec.category === 'joint') jointPhases[placement.partId] = 0;
      }
      const v: LiveVehicle = {
        vehicleId,
        presetId,
        driverActorId: null,
        lastBoardOrDismountTick: -DISMOUNT_COOLDOWN_TICKS,
        pos: [originMeters[0], originMeters[1], originMeters[2]],
        vel: [0, 0, 0],
        yaw: 0,
        parts: map,
        jointPhases,
      };
      vehicles.set(vehicleId, v);
      return toTelemetry(v, 0);
    },

    boardVehicle(vehicleId, actorId, simTick) {
      const v = vehicles.get(vehicleId);
      if (!v) return { ok: false, reason: 'NO_COCKPIT' };
      const hasCockpit = [...v.parts.values()].some((p) => p.attached && p.hp > 0 && p.spec.category === 'cockpit');
      if (!hasCockpit) return { ok: false, reason: 'NO_COCKPIT' };
      if (v.driverActorId !== null) return { ok: false, reason: 'OCCUPIED' };
      if (simTick - v.lastBoardOrDismountTick < DISMOUNT_COOLDOWN_TICKS) return { ok: false, reason: 'COOLDOWN' };
      v.driverActorId = actorId;
      v.lastBoardOrDismountTick = simTick;
      return { ok: true };
    },

    dismountVehicle(vehicleId, blockedSides, simTick) {
      const v = vehicles.get(vehicleId);
      if (!v || v.driverActorId === null) return { ok: false, reason: 'NOT_BOARDED' };
      if (simTick - v.lastBoardOrDismountTick < DISMOUNT_COOLDOWN_TICKS) return { ok: false, reason: 'COOLDOWN' };
      const blocked = new Set(blockedSides);
      const candidates: readonly { side: 'left' | 'right' | 'front' | 'back'; offset: Vec3 }[] = [
        { side: 'left', offset: [-1.5, 0, 0] },
        { side: 'right', offset: [1.5, 0, 0] },
        { side: 'front', offset: [0, 0, -1.75] },
        { side: 'back', offset: [0, 0, 1.75] },
      ];
      const open = candidates.find((c) => !blocked.has(c.side));
      if (!open) return { ok: false, reason: 'ALL_EXITS_BLOCKED' };
      v.driverActorId = null;
      v.lastBoardOrDismountTick = simTick;
      return {
        ok: true,
        exitPositionMeters: [v.pos[0] + open.offset[0], v.pos[1] + open.offset[1], v.pos[2] + open.offset[2]],
      };
    },

    driveVehicle(vehicleId, input, simTick) {
      const v = vehicles.get(vehicleId);
      if (!v) return null;
      const alive = [...v.parts.values()].filter((p) => p.attached && p.hp > 0);
      const hasWheels = alive.some((p) => p.spec.category === 'wheel');
      const hasTracks = alive.some((p) => p.spec.category === 'track');
      const hasLegs = alive.some((p) => p.spec.category === 'joint');
      const hasLift = alive.some((p) => p.spec.category === 'wing' || p.spec.category === 'hover' || (p.spec.liftCoefficient ?? 0) > 0);

      const slope = input.terrainSlopeDegrees ?? 0;
      const slopePenalty = hasTracks
        ? Math.max(0.55, 1 - slope / 85)
        : hasWheels
          ? Math.max(0.15, 1 - slope / 42)
          : 0.75;

      const weights = computeWeights(v);
      const topSpeed = hasLift ? 18 : hasWheels ? 14 : hasTracks ? 8.5 : hasLegs ? 6.5 : 0;
      const forwardSpeed = weights.drive > 0 ? input.throttle * topSpeed * slopePenalty : 0;
      v.yaw += input.steer * (hasTracks ? 0.06 : 0.04) * (weights.steer > 0 ? 1 : 0);

      const dt = 1 / 60;
      v.vel[0] = Math.sin(v.yaw) * forwardSpeed;
      v.vel[2] = -Math.cos(v.yaw) * forwardSpeed;

      if (hasLift && weights.lift > 0) {
        const ge = 1 + 0.35 * Math.exp(-Math.max(0, v.pos[1]) / 3.0);
        v.vel[1] = input.lift * 6.0 * ge;
      } else {
        v.vel[1] = v.pos[1] > 0 ? -4.5 : 0;
      }

      v.pos[0] += v.vel[0] * dt;
      v.pos[1] = Math.max(0, v.pos[1] + v.vel[1] * dt);
      v.pos[2] += v.vel[2] * dt;

      // Advance articulated joint phases (`RC-09`)
      let idx = 0;
      for (const id of Object.keys(v.jointPhases).sort()) {
        const phaseOffset = idx % 2 === 0 ? 0 : Math.PI;
        v.jointPhases[id] = Math.round((((v.jointPhases[id] ?? 0) + Math.abs(forwardSpeed) * dt * 2.4 + (idx === 0 ? 0 : 0.01)) % (Math.PI * 2) + phaseOffset * 0) * 1000) / 1000;
        idx++;
      }

      return toTelemetry(v, simTick);
    },

    applyWeaponDamage(vehicleId, localHitCell, damage, radiusCells): VoxelDamageReport | null {
      const v = vehicles.get(vehicleId);
      if (!v) return null;

      let hitPartId: string | null = null;
      let bestDist = Infinity;
      const destroyedPartIds: string[] = [];

      for (const [id, p] of v.parts) {
        if (!p.attached || p.hp <= 0) continue;
        const [sx, sy, sz] = rotatedSize(p.spec.sizeCells, p.placement.yawQuarter);
        const cx = p.placement.minCell[0] + sx * 0.5;
        const cy = p.placement.minCell[1] + sy * 0.5;
        const cz = p.placement.minCell[2] + sz * 0.5;
        const dist = Math.hypot(cx - localHitCell[0], cy - localHitCell[1], cz - localHitCell[2]);
        if (dist <= radiusCells + Math.max(sx, sy, sz) * 0.5) {
          if (dist < bestDist) {
            bestDist = dist;
            hitPartId = id;
          }
          const falloff = Math.max(0.25, 1 - dist / Math.max(1, radiusCells + 2));
          p.hp = Math.max(0, p.hp - damage * falloff);
          if (p.hp <= 0) {
            p.attached = false;
            destroyedPartIds.push(id);
          }
        }
      }

      // Recompute connectivity from surviving cockpit and sever disconnected islands (`RC-11`)
      const surviving = [...v.parts.entries()]
        .filter(([, p]) => p.attached && p.hp > 0)
        .map(([partId, p]) => ({ partId, placement: p.placement, spec: p.spec }));
      const hasSurvivingCockpit = surviving.some((s) => s.spec.category === 'cockpit');
      const severedPartIds: string[] = [];

      if (!hasSurvivingCockpit) {
        for (const s of surviving) {
          v.parts.get(s.partId)!.attached = false;
          severedPartIds.push(s.partId);
        }
      } else {
        const { disconnected } = computeConnectivity(surviving);
        for (const id of disconnected) {
          v.parts.get(id)!.attached = false;
          severedPartIds.push(id);
        }
      }

      const postAlive = [...v.parts.values()].filter((p) => p.attached && p.hp > 0);
      const lostCapabilities: ('cockpit' | 'mobility' | 'flight' | 'weapon')[] = [];
      const hadCategory = (cats: readonly string[]) => [...v.parts.values()].some((p) => cats.includes(p.spec.category));
      const hasCategoryNow = (cats: readonly string[]) => postAlive.some((p) => cats.includes(p.spec.category));

      if (hadCategory(['cockpit']) && !hasCategoryNow(['cockpit'])) lostCapabilities.push('cockpit');
      if (hadCategory(['wheel', 'track', 'joint']) && !hasCategoryNow(['wheel', 'track', 'joint'])) lostCapabilities.push('mobility');
      if (hadCategory(['wing', 'hover', 'thruster']) && !hasCategoryNow(['wing', 'hover', 'thruster'])) lostCapabilities.push('flight');
      if (hadCategory(['weapon']) && !hasCategoryNow(['weapon'])) lostCapabilities.push('weapon');

      if (lostCapabilities.includes('mobility') && lostCapabilities.includes('flight')) {
        v.vel[0] = 0; v.vel[2] = 0;
      }

      let totalMax = 0;
      let totalRem = 0;
      for (const p of v.parts.values()) {
        totalMax += p.spec.maxHp;
        if (p.attached) totalRem += p.hp;
      }

      return {
        vehicleId,
        hitPartId,
        destroyedPartIds: destroyedPartIds.sort(),
        severedPartIds: severedPartIds.sort(),
        lostCapabilities,
        remainingIntegrityRatio: totalMax > 0 ? Math.round((totalRem / totalMax) * 1000) / 1000 : 0,
      };
    },

    readVehicle(vehicleId) {
      const v = vehicles.get(vehicleId);
      return v ? toTelemetry(v) : null;
    },
  };
}
