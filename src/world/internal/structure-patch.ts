import {
  defaultBirdFlightIntent, defaultPonyTrotIntent, defaultPonyWalkIntent, type AutonomousMotionIntent,
} from '../../contracts/autonomous-motion.ts';
import {
  aircraftAltitudeMeters, aircraftCorridorBounds, type StoredStructurePatchDestination, type StoredStructurePatchRequest,
} from '../../contracts/services/stored-structures.ts';
import type { StoredStructure, StoredStructureFill, StoredStructurePose, WorldStoreFailure } from '../../contracts/services/world.ts';
import type { Aabb, Vec3 } from '../../contracts/world.ts';
import {
  defaultStoredStructureName, isStoredStructureName, resolveStoredStructurePose, sameStoredStructure,
  transformStoredStructure,
} from '../../kernel/index.ts';
import { cellCoordinateLimit as structureCellLimit, cellSizeMeters } from './chunk-grid.ts';
import { intersectsPlayer, validPlayerBounds } from './structure-clearance.ts';

const axes = [0, 1, 2] as const;

function failure(reason: string, message: string): WorldStoreFailure {
  return { ok: false, reason, message };
}

function opsBoundsCells(ops: readonly StoredStructureFill[]): Aabb {
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (const op of ops) {
    minX = Math.min(minX, op.aabb.min[0]);
    minY = Math.min(minY, op.aabb.min[1]);
    minZ = Math.min(minZ, op.aabb.min[2]);
    maxX = Math.max(maxX, op.aabb.max[0]);
    maxY = Math.max(maxY, op.aabb.max[1]);
    maxZ = Math.max(maxZ, op.aabb.max[2]);
  }
  return { min: [minX, minY, minZ], max: [maxX, maxY, maxZ] };
}

function cellsToMetersAabb(cells: Aabb): Aabb {
  return {
    min: [cells.min[0] * cellSizeMeters, cells.min[1] * cellSizeMeters, cells.min[2] * cellSizeMeters],
    max: [cells.max[0] * cellSizeMeters, cells.max[1] * cellSizeMeters, cells.max[2] * cellSizeMeters],
  };
}

function aabbOverlapMeters(a: Aabb, b: Aabb, padMeters = 0): boolean {
  return (
    a.min[0] - padMeters < b.max[0] && b.min[0] < a.max[0] + padMeters &&
    a.min[1] - padMeters < b.max[1] && b.min[1] < a.max[1] + padMeters &&
    a.min[2] - padMeters < b.max[2] && b.min[2] < a.max[2] + padMeters
  );
}

function shiftStructureCells(structure: StoredStructure, delta: Vec3): StoredStructure | WorldStoreFailure {
  if (delta[0] === 0 && delta[1] === 0 && delta[2] === 0) return structure;
  const pose = resolveStoredStructurePose(structure);
  const nextPivot: Vec3 = [
    (pose.pivotCells[0] + delta[0]) || 0,
    (pose.pivotCells[1] + delta[1]) || 0,
    (pose.pivotCells[2] + delta[2]) || 0,
  ];
  if (!nextPivot.every(v => Number.isInteger(v) && Math.abs(v) <= structureCellLimit)) {
    return failure('RESOURCE_LIMIT', '修改后的位置超出世界格范围。');
  }
  const nextOps: StoredStructureFill[] = [];
  for (const op of structure.ops) {
    const min: Vec3 = [op.aabb.min[0] + delta[0], op.aabb.min[1] + delta[1], op.aabb.min[2] + delta[2]];
    const max: Vec3 = [op.aabb.max[0] + delta[0], op.aabb.max[1] + delta[1], op.aabb.max[2] + delta[2]];
    if (!min.every(v => Math.abs(v) <= structureCellLimit) || !max.every(v => Math.abs(v) <= structureCellLimit)) {
      return failure('RESOURCE_LIMIT', '修改后的位置超出世界格范围。');
    }
    nextOps.push({ ...op, aabb: { min, max } });
  }
  return { ...structure, ops: nextOps, pose: { pivotCells: nextPivot, yawQuarter: pose.yawQuarter } };
}

function scaleStructureApproximate(structure: StoredStructure, factor: number): StoredStructure | WorldStoreFailure {
  if (!Number.isFinite(factor) || factor < 0.25 || factor > 4) {
    return failure('INVALID_INPUT', '缩放比例需要在 0.25 到 4 倍之间。');
  }
  if (Math.abs(factor - 1) < 1e-4) return structure;
  const pose = resolveStoredStructurePose(structure);
  const pivot = pose.pivotCells;
  const boundsBefore = opsBoundsCells(structure.ops);
  const baseMinY = boundsBefore.min[1];
  const ops: StoredStructureFill[] = [];
  for (const op of structure.ops) {
    const min: [number, number, number] = [0, 0, 0];
    const max: [number, number, number] = [0, 0, 0];
    for (const axis of axes) {
      const origin = axis === 1 ? baseMinY : pivot[axis];
      const nextMin = origin + Math.round((op.aabb.min[axis] - origin) * factor);
      const rawMax = origin + Math.round((op.aabb.max[axis] - origin) * factor);
      const nextMax = Math.max(nextMin + 1, rawMax);
      if (Math.abs(nextMin) > structureCellLimit || Math.abs(nextMax) > structureCellLimit) {
        return failure('RESOURCE_LIMIT', '缩放后的结构超出世界格范围。');
      }
      min[axis] = nextMin || 0;
      max[axis] = nextMax || 0;
    }
    ops.push({ ...op, aabb: { min, max } });
  }
  return { ...structure, ops, pose: { pivotCells: [...pivot] as Vec3, yawQuarter: pose.yawQuarter } };
}

function resolveMotionMode(
  mode: NonNullable<StoredStructurePatchRequest['motion']>,
  ops?: readonly StoredStructureFill[],
): AutonomousMotionIntent | null {
  let maxSpanMeters = 2.0;
  if (ops?.length) {
    const b = opsBoundsCells(ops);
    maxSpanMeters = Math.max((b.max[0] - b.min[0]) * cellSizeMeters, (b.max[2] - b.min[2]) * cellSizeMeters);
  }
  const largeCreature = maxSpanMeters > 2.5;
  switch (mode) {
    case 'static': return null;
    case 'walk': return largeCreature
      ? { ...defaultPonyWalkIntent, roamRadiusMeters: Math.min(10.0, Math.max(5.0, Math.round(maxSpanMeters * 1.35 * 4) / 4)), stopWhenBlockedTicks: 150 }
      : defaultPonyWalkIntent;
    case 'trot': return largeCreature
      ? { ...defaultPonyTrotIntent, roamRadiusMeters: Math.min(10.0, Math.max(6.0, Math.round(maxSpanMeters * 1.45 * 4) / 4)), stopWhenBlockedTicks: 150 }
      : defaultPonyTrotIntent;
    case 'orbit': return defaultBirdFlightIntent;
    case 'figure8': return { ...defaultBirdFlightIntent, pattern: 'figure8' };
  }
}

function resolveDestinationCells(
  destination: StoredStructurePatchDestination,
  currentPivot: Vec3,
  request: StoredStructurePatchRequest,
): Vec3 | WorldStoreFailure {
  let meters: Vec3;
  if (destination.kind === 'absolute') {
    meters = destination.positionMeters;
  } else if (destination.kind === 'player-relative') {
    const origin = request.playerOriginMeters ?? [0, 0, 0];
    const forward = request.lookForwardXZ ?? [0, -1];
    const mag = Math.hypot(forward[0], forward[1]) || 1;
    const fx = forward[0] / mag;
    const fz = forward[1] / mag;
    const rx = -fz;
    const rz = fx;
    meters = [
      origin[0] + fx * destination.forwardMeters + rx * destination.rightMeters,
      currentPivot[1] * cellSizeMeters,
      origin[2] + fz * destination.forwardMeters + rz * destination.rightMeters,
    ];
  } else if (destination.kind === 'view-side') {
    const { anchorMeters, side, distanceMeters, viewRightXZ } = destination;
    const mag = Math.hypot(viewRightXZ[0], viewRightXZ[1]);
    if (!Number.isFinite(mag) || mag < 1e-6 || !Number.isFinite(distanceMeters) || distanceMeters <= 0) {
      return failure('INVALID_INPUT', '无法确认相对目标位置。');
    }
    const sign = side === 'left' ? -1 : 1;
    meters = [
      anchorMeters[0] + sign * (viewRightXZ[0] / mag) * distanceMeters,
      anchorMeters[1],
      anchorMeters[2] + sign * (viewRightXZ[1] / mag) * distanceMeters,
    ];
  } else {
    return failure('INVALID_INPUT', '不支持的目标位置格式。');
  }
  if (!meters.every(Number.isFinite)) return failure('INVALID_INPUT', '目标位置坐标无效。');
  const cells: Vec3 = [
    Math.round(meters[0] / cellSizeMeters) || 0,
    Math.round(meters[1] / cellSizeMeters) || 0,
    Math.round(meters[2] / cellSizeMeters) || 0,
  ];
  if (!cells.every(v => Math.abs(v) <= structureCellLimit)) {
    return failure('RESOURCE_LIMIT', '目标位置超出世界格范围。');
  }
  return cells;
}

function defaultMassKg(ops: readonly StoredStructureFill[]): number {
  const cellCount = ops.reduce((sum, op) =>
    sum + (op.aabb.max[0] - op.aabb.min[0]) * (op.aabb.max[1] - op.aabb.min[1]) * (op.aabb.max[2] - op.aabb.min[2]), 0);
  return Math.min(180, Math.max(8, Math.round(cellCount * 0.55)));
}

function isClearGroundPlacement(
  ops: readonly StoredStructureFill[],
  request: StoredStructurePatchRequest,
  excludeSelfBounds?: Aabb,
): boolean {
  if (request.playerBoundsMeters && validPlayerBounds(request.playerBoundsMeters) &&
      intersectsPlayer(ops, request.playerBoundsMeters)) {
    return false;
  }
  const boundsMeters = cellsToMetersAabb(opsBoundsCells(ops));
  if (request.worldBoundsMeters) {
    const wb = request.worldBoundsMeters;
    if (boundsMeters.min[0] < wb.min[0] || boundsMeters.max[0] > wb.max[0] ||
        boundsMeters.min[2] < wb.min[2] || boundsMeters.max[2] > wb.max[2]) {
      return false;
    }
  }
  const obstacles = request.obstaclesMeters ?? [];
  for (const obs of obstacles) {
    if (excludeSelfBounds &&
        Math.abs(obs.min[0] - excludeSelfBounds.min[0]) < 1e-3 &&
        Math.abs(obs.min[1] - excludeSelfBounds.min[1]) < 1e-3 &&
        Math.abs(obs.min[2] - excludeSelfBounds.min[2]) < 1e-3 &&
        Math.abs(obs.max[0] - excludeSelfBounds.max[0]) < 1e-3 &&
        Math.abs(obs.max[1] - excludeSelfBounds.max[1]) < 1e-3 &&
        Math.abs(obs.max[2] - excludeSelfBounds.max[2]) < 1e-3) {
      continue;
    }
    if (aabbOverlapMeters(boundsMeters, obs, 0.05)) return false;
  }
  return true;
}

export function applyUnifiedStructurePatch(
  before: StoredStructure,
  request: StoredStructurePatchRequest,
): { readonly ok: true; readonly after: StoredStructure } | WorldStoreFailure {
  const beforeBoundsMeters = cellsToMetersAabb(opsBoundsCells(before.ops));
  let working: StoredStructure = structuredClone(before);
  if (!working.pose) {
    const fallbackPose: StoredStructurePose = resolveStoredStructurePose(working);
    working = { ...working, pose: fallbackPose };
  }

  // 1. Rename
  if (request.rename !== undefined) {
    const trimmed = request.rename.trim();
    if (!isStoredStructureName(trimmed)) {
      return failure('INVALID_INPUT', '请输入 1 到 80 个字符的有效名称。');
    }
    const fallback = defaultStoredStructureName(before.id);
    if (trimmed === fallback) {
      const { name: _removed, ...rest } = working;
      working = rest;
    } else {
      working = { ...working, name: trimmed };
    }
  }

  // 2. Recolor
  if (request.recolor !== undefined) {
    const toMaterialId = request.recolor.toMaterialId?.trim();
    const fromMaterialId = request.recolor.fromMaterialId?.trim() || '*';
    if (!toMaterialId || (request.allowedMaterials && !request.allowedMaterials.has(toMaterialId))) {
      return failure('INVALID_INPUT', `不支持将材质修改为 ${toMaterialId || '空材质'}。`);
    }
    const nextOps = working.ops.map(op => {
      if (fromMaterialId === '*') {
        if (op.materialId === 'water' && toMaterialId !== 'water') return op;
        return { ...op, materialId: toMaterialId };
      }
      return op.materialId === fromMaterialId ? { ...op, materialId: toMaterialId } : op;
    });
    working = { ...working, ops: nextOps };
  }

  // 3. Scale
  if (request.scaleFactor !== undefined) {
    const scaled = scaleStructureApproximate(working, request.scaleFactor);
    if ('ok' in scaled) return scaled;
    working = scaled;
  }

  // 4. Rotate / Move
  const turns = request.quarterTurns ?? 0;
  if (turns !== -1 && turns !== 0 && turns !== 1) {
    return failure('INVALID_INPUT', '旋转角度必须是 -1、0 或 1 个直角。');
  }
  if (request.destination !== undefined || turns !== 0) {
    const currentPose = resolveStoredStructurePose(working);
    const targetPivot = request.destination
      ? resolveDestinationCells(request.destination, currentPose.pivotCells, request)
      : currentPose.pivotCells;
    if ('ok' in targetPivot) return targetPivot;
    working = transformStoredStructure(working, targetPivot, turns);
  }

  // 5. Mobility & Motion Intent resolution
  const wantsGroundLanding = request.snapToGround === true;
  const wantsFlight = !wantsGroundLanding && (
    request.mobility === 'flying' ||
    (request.altitudeMeters !== undefined && Number.isFinite(request.altitudeMeters) && request.altitudeMeters > 0.5 &&
      request.mobility !== 'static' && request.mobility !== 'pushable')
  );

  let nextMobility: StoredStructure['mobility'] = working.mobility;
  let nextMassKg: number | undefined = working.massKg;
  let nextMotionIntent: AutonomousMotionIntent | undefined = working.motionIntent;

  if (request.mobility !== undefined) {
    if (request.mobility === 'static') {
      nextMobility = undefined;
      nextMassKg = undefined;
    } else if (request.mobility === 'pushable') {
      nextMobility = 'pushable';
      nextMassKg = working.massKg ?? defaultMassKg(working.ops);
    } else if (request.mobility === 'flying') {
      nextMobility = 'flying';
      nextMassKg = undefined;
      nextMotionIntent = undefined;
    }
  } else if (wantsGroundLanding && nextMobility === 'flying') {
    nextMobility = undefined;
    nextMassKg = undefined;
  } else if (wantsFlight) {
    nextMobility = 'flying';
    nextMassKg = undefined;
    nextMotionIntent = undefined;
  }

  if (request.motion !== undefined) {
    if (nextMobility === 'flying' && request.mobility === 'flying') {
      // Explicit mobility: 'flying' uses the dedicated aircraft orbit + spinning propeller controller.
      nextMotionIntent = undefined;
    } else {
      const resolved = resolveMotionMode(request.motion, working.ops);
      nextMotionIntent = resolved ?? undefined;
      if (resolved && nextMobility === 'flying') {
        nextMobility = undefined;
        nextMassKg = undefined;
      }
    }
  } else if (wantsGroundLanding && nextMotionIntent?.kind === 'low-flight') {
    nextMotionIntent = undefined;
  }

  // Strip/set mobility, massKg, motionIntent cleanly
  {
    const { mobility: _m, massKg: _kg, motionIntent: _mi, ...base } = working;
    working = {
      ...base,
      ...(nextMobility !== undefined ? { mobility: nextMobility } : {}),
      ...(nextMobility === 'pushable' && nextMassKg !== undefined ? { massKg: nextMassKg } : {}),
      ...(nextMotionIntent !== undefined ? { motionIntent: nextMotionIntent } : {}),
    };
  }

  // 6b. When lifting an object into flight, strip accidental flat ground/lawn base pads (grass/soil at minY)
  // so a grounded aircraft/vehicle never drags a slab of prairie turf into the sky.
  if (working.mobility === 'flying' || working.motionIntent?.kind === 'low-flight') {
    const bounds = opsBoundsCells(working.ops);
    const minY = bounds.min[1];
    const nonGroundOps = working.ops.filter(op =>
      !((op.materialId === 'grass' || op.materialId === 'soil') &&
        op.aabb.min[1] === minY &&
        (op.aabb.max[1] - op.aabb.min[1]) <= 2),
    );
    if (nonGroundOps.length > 0 && nonGroundOps.length < working.ops.length) {
      working = { ...working, ops: nonGroundOps };
    }
  }

  // 6. Snap to ground (e.g. landing an orbiting aircraft cleanly on open ground)
  if (wantsGroundLanding) {
    const currentCells = opsBoundsCells(working.ops);
    const centerX = ((currentCells.min[0] + currentCells.max[0]) * 0.5) * cellSizeMeters;
    const centerZ = ((currentCells.min[2] + currentCells.max[2]) * 0.5) * cellSizeMeters;

    const tryCandidate = (dxMeters: number, dzMeters: number): StoredStructure | null => {
      const tx = centerX + dxMeters;
      const tz = centerZ + dzMeters;
      const groundY = request.sampleGroundHeight ? request.sampleGroundHeight(tx, tz) : 0;
      if (groundY === null || !Number.isFinite(groundY)) return null;
      const targetMinYCells = Math.round(groundY / cellSizeMeters);
      const dxCells = Math.round(dxMeters / cellSizeMeters);
      const dzCells = Math.round(dzMeters / cellSizeMeters);
      const dyCells = targetMinYCells - currentCells.min[1];
      const candidate = shiftStructureCells(working, [dxCells, dyCells, dzCells]);
      if ('ok' in candidate) return null;
      return isClearGroundPlacement(candidate.ops, request, beforeBoundsMeters) ? candidate : null;
    };

    let landed = tryCandidate(0, 0);
    if (!landed) {
      // Search safe nearby flat landing spots relative to player or current position
      const origin = request.playerOriginMeters;
      const fwd = request.lookForwardXZ ?? [0, -1];
      const mag = Math.hypot(fwd[0], fwd[1]) || 1;
      const fx = fwd[0] / mag, fz = fwd[1] / mag;
      const rx = -fz, rz = fx;
      const offsets: [number, number][] = [];
      if (origin && request.destination === undefined) {
        for (const fDist of [4.5, 6.5, 8.5, 11, 3.0, -5.0]) {
          for (const rDist of [0, 3.0, -3.0, 6.0, -6.0]) {
            offsets.push([
              (origin[0] + fx * fDist + rx * rDist) - centerX,
              (origin[2] + fz * fDist + rz * rDist) - centerZ,
            ]);
          }
        }
      }
      for (const r of [1.5, 3.0, 4.5, 6.5, 9.0]) {
        for (const [sx, sz] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, 1], [1, -1], [-1, -1]] as const) {
          offsets.push([sx * r, sz * r]);
        }
      }
      for (const [dx, dz] of offsets) {
        const candidate = tryCandidate(dx, dz);
        if (candidate) {
          landed = candidate;
          break;
        }
      }
    }
    if (!landed) {
      // Last resort: drop vertically to sampled ground if not overlapping player
      const groundY = request.sampleGroundHeight ? (request.sampleGroundHeight(centerX, centerZ) ?? 0) : 0;
      const dyCells = Math.round(groundY / cellSizeMeters) - currentCells.min[1];
      const fallback = shiftStructureCells(working, [0, dyCells, 0]);
      if ('ok' in fallback) return fallback;
      if (request.playerBoundsMeters && validPlayerBounds(request.playerBoundsMeters) &&
          intersectsPlayer(fallback.ops, request.playerBoundsMeters)) {
        return failure('UNSAFE_PLAYER_POSITION', '降落位置太靠近玩家，请稍微走开一点再试。');
      }
      landed = fallback;
    }
    working = landed;
  } else if (wantsFlight || request.altitudeMeters !== undefined) {
    // 7. Lift to target altitude (e.g. taking off again from ground to clear sky!)
    const currentCells = opsBoundsCells(working.ops);
    const centerX = ((currentCells.min[0] + currentCells.max[0]) * 0.5) * cellSizeMeters;
    const centerZ = ((currentCells.min[2] + currentCells.max[2]) * 0.5) * cellSizeMeters;
    const baseGroundY = request.sampleGroundHeight ? (request.sampleGroundHeight(centerX, centerZ) ?? 0) : 0;
    const desiredAlt = request.altitudeMeters !== undefined && Number.isFinite(request.altitudeMeters)
      ? Math.max(0, Math.min(24, request.altitudeMeters))
      : aircraftAltitudeMeters;
    const obstacles = (request.obstaclesMeters ?? []).filter(obs =>
      !(Math.abs(obs.min[0] - beforeBoundsMeters.min[0]) < 1e-3 &&
        Math.abs(obs.min[1] - beforeBoundsMeters.min[1]) < 1e-3 &&
        Math.abs(obs.min[2] - beforeBoundsMeters.min[2]) < 1e-3 &&
        Math.abs(obs.max[0] - beforeBoundsMeters.max[0]) < 1e-3 &&
        Math.abs(obs.max[1] - beforeBoundsMeters.max[1]) < 1e-3 &&
        Math.abs(obs.max[2] - beforeBoundsMeters.max[2]) < 1e-3));

    const climbExtras = working.mobility === 'flying' ? [0, 2, 4, 6, 9, 12, 16, 20] : [0];
    let chosen: StoredStructure | null = null;
    for (const extra of climbExtras) {
      const targetMinYCells = Math.round((baseGroundY + desiredAlt + extra) / cellSizeMeters);
      const dyCells = targetMinYCells - currentCells.min[1];
      const candidate = shiftStructureCells(working, [0, dyCells, 0]);
      if ('ok' in candidate) continue;
      if (working.mobility === 'flying') {
        const corridor = aircraftCorridorBounds(cellsToMetersAabb(opsBoundsCells(candidate.ops)));
        const hitsObstacle = obstacles.some(obs => aabbOverlapMeters(corridor, obs, 0.25));
        const hitsPlayer = Boolean(
          request.playerBoundsMeters && validPlayerBounds(request.playerBoundsMeters) &&
          aabbOverlapMeters(corridor, request.playerBoundsMeters, 0.25),
        );
        if (!hitsObstacle && !hitsPlayer) {
          chosen = candidate;
          break;
        }
      } else {
        chosen = candidate;
        break;
      }
    }
    if (!chosen) {
      const targetMinYCells = Math.round((baseGroundY + desiredAlt) / cellSizeMeters);
      const fallback = shiftStructureCells(working, [0, targetMinYCells - currentCells.min[1], 0]);
      if ('ok' in fallback) return fallback;
      chosen = fallback;
    }
    working = chosen;
  }

  // 8. Final player-clearance safeguard for non-flying structures
  if (working.mobility !== 'flying' && request.playerBoundsMeters && validPlayerBounds(request.playerBoundsMeters) &&
      intersectsPlayer(working.ops, request.playerBoundsMeters)) {
    // Try nudging away from player on XZ up to 3 m so scale/rotate near player succeeds cleanly
    const playerCx = (request.playerBoundsMeters.min[0] + request.playerBoundsMeters.max[0]) * 0.5;
    const playerCz = (request.playerBoundsMeters.min[2] + request.playerBoundsMeters.max[2]) * 0.5;
    const cells = opsBoundsCells(working.ops);
    const structCx = ((cells.min[0] + cells.max[0]) * 0.5) * cellSizeMeters;
    const structCz = ((cells.min[2] + cells.max[2]) * 0.5) * cellSizeMeters;
    const vx = structCx - playerCx;
    const vz = structCz - playerCz;
    const len = Math.hypot(vx, vz) || 1;
    const ux = vx / len, uz = vz / len;
    let nudged: StoredStructure | null = null;
    for (const dist of [0.75, 1.5, 2.25, 3.0]) {
      const dx = Math.round((ux * dist) / cellSizeMeters);
      const dz = Math.round((uz * dist) / cellSizeMeters);
      const candidate = shiftStructureCells(working, [dx, 0, dz]);
      if (!('ok' in candidate) && !intersectsPlayer(candidate.ops, request.playerBoundsMeters)) {
        nudged = candidate;
        break;
      }
    }
    if (!nudged) {
      return failure('UNSAFE_PLAYER_POSITION', '修改后的结构会占用玩家所在位置，请稍微走开一点再试。');
    }
    working = nudged;
  }

  if (sameStoredStructure(before, working)) {
    return failure('NO_CHANGE', '对象的属性没有发生变化。');
  }
  return { ok: true, after: working };
}
