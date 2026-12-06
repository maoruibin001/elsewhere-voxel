export interface Vec3Tuple {
  readonly 0: number;
  readonly 1: number;
  readonly 2: number;
}

export interface WorldBoxMeters {
  readonly min: readonly [number, number, number];
  readonly max: readonly [number, number, number];
}

export interface HouseFootprint {
  readonly x: number;
  readonly z: number;
}

export interface RaycastHitMeters {
  readonly distanceMeters: number;
}

export type CameraRaycastFn = (
  origin: readonly [number, number, number],
  direction: readonly [number, number, number],
  maxDistanceMeters: number,
) => RaycastHitMeters | null;

export interface FollowCameraInput {
  readonly player: { readonly x: number; readonly y: number; readonly z: number };
  readonly lookingYaw: number;
  readonly pointerPitch: number;
  readonly indoors: boolean;
  readonly interiorBounds?: WorldBoxMeters | null;
  readonly raycast?: CameraRaycastFn;
}

export interface FollowCameraPose {
  readonly pos: [number, number, number];
  readonly yaw: number;
  readonly pitch: number;
  readonly usedLateralFallback: boolean;
  readonly clearDistanceMeters: number;
}

export interface IndoorLightLevels {
  readonly fillAIntensity: number;
  readonly fillBIntensity: number;
}

const CELL_METERS = 0.25;
const CAMERA_WALL_MARGIN = 0.20;
const CAMERA_CEILING_MARGIN = 0.18;
const MIN_STRAIGHT_BACK_CLEARANCE = 0.78;
const MIN_FALLBACK_CLEARANCE = 0.65;
const OUTDOOR_DISTANCE = 3.25;
const OUTDOOR_HEIGHT = 1.46;
const OUTDOOR_PITCH = -0.27;
const INDOOR_DISTANCE = 1.48;
const INDOOR_HEIGHT = 0.86;
const INDOOR_PITCH = -0.26;
const PIVOT_HEIGHT_OFFSET = 0.56;

export const INDOOR_FILL_A_DIRECTION: readonly [number, number, number] = [-0.55, -0.42, -0.72];
export const INDOOR_FILL_B_DIRECTION: readonly [number, number, number] = [0.35, 0.82, -0.45];
export const INDOOR_FILL_A_COLOR: readonly [number, number, number] = [1.0, 0.95, 0.88];
export const INDOOR_FILL_B_COLOR: readonly [number, number, number] = [0.92, 0.90, 0.86];

export function indoorLightLevels(indoors: boolean): IndoorLightLevels {
  return indoors
    ? { fillAIntensity: 0.85, fillBIntensity: 0.55 }
    : { fillAIntensity: 0, fillBIntensity: 0 };
}

export function computeStructureInteriorBounds(
  structures: readonly { readonly ops: readonly { readonly aabb: WorldBoxMeters }[] }[] | undefined,
): WorldBoxMeters[] {
  if (!structures?.length) return [];
  const result: WorldBoxMeters[] = [];
  for (const structure of structures) {
    if (!structure.ops?.length) continue;
    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    for (const op of structure.ops) {
      if (op.aabb.min[0] < minX) minX = op.aabb.min[0];
      if (op.aabb.min[1] < minY) minY = op.aabb.min[1];
      if (op.aabb.min[2] < minZ) minZ = op.aabb.min[2];
      if (op.aabb.max[0] > maxX) maxX = op.aabb.max[0];
      if (op.aabb.max[1] > maxY) maxY = op.aabb.max[1];
      if (op.aabb.max[2] > maxZ) maxZ = op.aabb.max[2];
    }
    const widthM = (maxX - minX) * CELL_METERS;
    const heightM = (maxY - minY) * CELL_METERS;
    const depthM = (maxZ - minZ) * CELL_METERS;
    if (widthM >= 1.5 && depthM >= 1.5 && heightM >= 1.75) {
      result.push({
        min: [minX * CELL_METERS, minY * CELL_METERS, minZ * CELL_METERS],
        max: [maxX * CELL_METERS, maxY * CELL_METERS, maxZ * CELL_METERS],
      });
    }
  }
  return result;
}

export function isWithinHouse(point: { readonly x: number; readonly z: number }, house: HouseFootprint): boolean {
  return Math.abs(point.x - house.x) < 2.5 && Math.abs(point.z - house.z) < 2.65;
}

export function isWithinStructureInterior(
  point: { readonly x: number; readonly y: number; readonly z: number },
  bounds: WorldBoxMeters,
): boolean {
  const inset = 0.08;
  return point.x > bounds.min[0] + inset && point.x < bounds.max[0] - inset &&
    point.z > bounds.min[2] + inset && point.z < bounds.max[2] - inset &&
    point.y >= bounds.min[1] - 0.1 && point.y <= bounds.max[1] - 0.35;
}

export function isPlayerIndoors(
  point: { readonly x: number; readonly y: number; readonly z: number },
  houses: readonly HouseFootprint[],
  structureBounds: readonly WorldBoxMeters[],
): boolean {
  if (houses.some(house => isWithinHouse(point, house))) return true;
  return structureBounds.some(bounds => isWithinStructureInterior(point, bounds));
}

function normalize3(x: number, y: number, z: number): [number, number, number] {
  const len = Math.hypot(x, y, z) || 1;
  return [x / len, y / len, z / len];
}

function clampPitch(value: number): number {
  return Math.max(-0.82, Math.min(0.45, value));
}

function maxInteriorRayDistance(
  origin: readonly [number, number, number],
  dir: readonly [number, number, number],
  maxDist: number,
  bounds: WorldBoxMeters | null | undefined,
): number {
  if (!bounds) return maxDist;
  const wallInset = 0.37;
  const minB: readonly [number, number, number] = [bounds.min[0] + wallInset, bounds.min[1] + 0.25, bounds.min[2] + wallInset];
  const maxB: readonly [number, number, number] = [bounds.max[0] - wallInset, bounds.max[1] - 0.35, bounds.max[2] - wallInset];
  let limit = maxDist;
  for (let i = 0; i < 3; i++) {
    const o = origin[i]!;
    const d = dir[i]!;
    if (d > 1e-6) {
      const t = (maxB[i]! - o) / d;
      if (t < limit) limit = Math.max(0, t);
    } else if (d < -1e-6) {
      const t = (minB[i]! - o) / d;
      if (t < limit) limit = Math.max(0, t);
    }
  }
  return limit;
}

function clearRayDistance(
  origin: readonly [number, number, number],
  dir: readonly [number, number, number],
  maxDist: number,
  raycast: CameraRaycastFn,
  interiorLimit?: WorldBoxMeters | null,
): number {
  const boundedMax = maxInteriorRayDistance(origin, dir, maxDist, interiorLimit);
  if (boundedMax <= 0) return 0;
  let minHit = boundedMax;
  const check = (o: readonly [number, number, number], d: readonly [number, number, number]) => {
    const hit = raycast(o, d, minHit);
    if (hit && Number.isFinite(hit.distanceMeters) && hit.distanceMeters < minHit) {
      minHit = hit.distanceMeters;
    }
  };
  check(origin, dir);
  const sideLen = Math.hypot(dir[2], dir[0]) || 1;
  const sx = -dir[2] / sideLen;
  const sz = dir[0] / sideLen;
  const ux = -dir[1] * sz;
  const uy = sideLen;
  const uz = dir[1] * sx;
  const offsets: readonly [number, number, number][] = [
    [sx * 0.22, 0, sz * 0.22],
    [-sx * 0.22, 0, -sz * 0.22],
    [ux * 0.16, uy * 0.16, uz * 0.16],
    [-ux * 0.16, -uy * 0.16, -uz * 0.16],
  ];
  for (const [ox, oy, oz] of offsets) {
    const dx = dir[0] * boundedMax + ox;
    const dy = dir[1] * boundedMax + oy;
    const dz = dir[2] * boundedMax + oz;
    const len = Math.hypot(dx, dy, dz) || 1;
    check(origin, [dx / len, dy / len, dz / len]);
  }
  return minHit < boundedMax ? Math.max(0, minHit - CAMERA_WALL_MARGIN) : boundedMax;
}

function adjustCeilingClearance(
  pos: [number, number, number],
  minY: number,
  raycast: CameraRaycastFn,
): [number, number, number] {
  const upHit = raycast(pos, [0, 1, 0], CAMERA_CEILING_MARGIN);
  if (upHit && Number.isFinite(upHit.distanceMeters) && upHit.distanceMeters < CAMERA_CEILING_MARGIN) {
    const lowered = Math.max(minY, pos[1] - (CAMERA_CEILING_MARGIN - upHit.distanceMeters));
    return [pos[0], lowered, pos[2]];
  }
  return pos;
}

function hasClearSight(
  from: readonly [number, number, number],
  to: readonly [number, number, number],
  raycast: CameraRaycastFn,
): boolean {
  const dx = to[0] - from[0];
  const dy = to[1] - from[1];
  const dz = to[2] - from[2];
  const dist = Math.hypot(dx, dy, dz);
  if (dist < 0.05) return true;
  const hit = raycast(from, [dx / dist, dy / dist, dz / dist], dist - 0.12);
  return hit === null;
}

/**
 * Computes the third-person follow camera pose.
 * - Outdoors with clear line-of-sight: preserves exact original outdoor framing.
 * - Indoors (both procedural houses and model structures): prevents wall/ceiling clipping
 *   and switches smoothly to an unobstructed lateral/over-shoulder angle when the player's
 *   back is pressed against a wall or corner so the player, floor, and path remain visible.
 */
export function resolveFollowCameraPose(input: FollowCameraInput): FollowCameraPose {
  const { player, lookingYaw, pointerPitch, indoors, interiorBounds, raycast } = input;
  const sinYaw = Math.sin(lookingYaw);
  const cosYaw = Math.cos(lookingYaw);
  const backX = sinYaw;
  const backZ = cosYaw;
  const rightX = cosYaw;
  const rightZ = -sinYaw;

  const targetDist = indoors ? INDOOR_DISTANCE : OUTDOOR_DISTANCE;
  const targetHeight = indoors ? INDOOR_HEIGHT : OUTDOOR_HEIGHT;
  const basePitch = indoors ? INDOOR_PITCH : OUTDOOR_PITCH;
  const defaultPos: [number, number, number] = [
    player.x + backX * targetDist,
    player.y + targetHeight,
    player.z + backZ * targetDist,
  ];

  if (!raycast) {
    return {
      pos: defaultPos,
      yaw: lookingYaw,
      pitch: basePitch + pointerPitch,
      usedLateralFallback: false,
      clearDistanceMeters: targetDist,
    };
  }

  const upperFloorInterior = interiorBounds && player.y > interiorBounds.min[1] + 1.4 ? interiorBounds : null;
  const pivot: [number, number, number] = [player.x, player.y + PIVOT_HEIGHT_OFFSET, player.z];
  const primaryVecX = defaultPos[0] - pivot[0];
  const primaryVecY = defaultPos[1] - pivot[1];
  const primaryVecZ = defaultPos[2] - pivot[2];
  const primaryLen = Math.hypot(primaryVecX, primaryVecY, primaryVecZ);
  const primaryDir = normalize3(primaryVecX, primaryVecY, primaryVecZ);
  const primaryClear = clearRayDistance(pivot, primaryDir, primaryLen, raycast, upperFloorInterior);

  if (!indoors && primaryClear >= primaryLen - 0.01) {
    return {
      pos: defaultPos,
      yaw: lookingYaw,
      pitch: basePitch + pointerPitch,
      usedLateralFallback: false,
      clearDistanceMeters: primaryLen,
    };
  }

  if (primaryClear >= MIN_STRAIGHT_BACK_CLEARANCE) {
    const pos = adjustCeilingClearance(
      [
        pivot[0] + primaryDir[0] * primaryClear,
        pivot[1] + primaryDir[1] * primaryClear,
        pivot[2] + primaryDir[2] * primaryClear,
      ],
      player.y + 0.45,
      raycast,
    );
    return {
      pos,
      yaw: lookingYaw,
      pitch: basePitch + pointerPitch,
      usedLateralFallback: false,
      clearDistanceMeters: primaryClear,
    };
  }

  // Player's back is close to a wall or corner: search unobstructed lateral/oblique angles
  // around the player while keeping the player, floor, and forward path clearly framed.
  const lateralAnglesRad = [
    0.55, -0.55,
    1.00, -1.00,
    1.45, -1.45,
    1.85, -1.85,
    2.25, -2.25,
  ];
  const playerEye: [number, number, number] = [player.x, player.y + 0.25, player.z];
  let bestScore = -Infinity;
  let bestPos: [number, number, number] | null = null;
  let bestDist = primaryClear;

  for (const offsetAngle of lateralAnglesRad) {
    const ca = Math.cos(offsetAngle);
    const sa = Math.sin(offsetAngle);
    const dirX = backX * ca + rightX * sa;
    const dirZ = backZ * ca + rightZ * sa;
    const dir = normalize3(dirX, 0.26, dirZ);
    const clear = clearRayDistance(pivot, dir, INDOOR_DISTANCE, raycast, interiorBounds);
    if (clear < MIN_FALLBACK_CLEARANCE) continue;

    let candidate = adjustCeilingClearance(
      [
        pivot[0] + dir[0] * clear,
        pivot[1] + dir[1] * clear,
        pivot[2] + dir[2] * clear,
      ],
      player.y + 0.48,
      raycast,
    );

    // Ensure candidate is not pressed right against the back wall when sliding laterally
    const wallBackHit = raycast(candidate, [backX, 0, backZ], 0.28);
    if (wallBackHit && wallBackHit.distanceMeters < 0.28) {
      const nudge = 0.28 - wallBackHit.distanceMeters;
      const nudged: [number, number, number] = [
        candidate[0] - backX * nudge,
        candidate[1],
        candidate[2] - backZ * nudge,
      ];
      if (hasClearSight(pivot, nudged, raycast)) candidate = nudged;
    }

    if (!hasClearSight(candidate, playerEye, raycast)) continue;

    // Score prefers >= 1.15m distance and smaller deviation from straight behind
    const distScore = Math.min(clear, INDOOR_DISTANCE) * 2.2;
    const alignBonus = ca * 0.45;
    const score = distScore + alignBonus;
    if (score > bestScore) {
      bestScore = score;
      bestPos = candidate;
      bestDist = clear;
    }
  }

  if (bestPos) {
    // Frame both the player and the immediate floor/path ahead in lookingYaw
    const focusX = player.x - backX * 0.45;
    const focusY = player.y + 0.08;
    const focusZ = player.z - backZ * 0.45;
    const toX = focusX - bestPos[0];
    const toY = focusY - bestPos[1];
    const toZ = focusZ - bestPos[2];
    const horiz = Math.hypot(toX, toZ) || 1;
    const yaw = Math.atan2(-toX, -toZ);
    const pitch = clampPitch(Math.atan2(toY, horiz) + pointerPitch * 0.65);
    return {
      pos: bestPos,
      yaw,
      pitch,
      usedLateralFallback: true,
      clearDistanceMeters: bestDist,
    };
  }

  const fallbackDist = Math.max(0.28, primaryClear);
  const fallbackPos = adjustCeilingClearance(
    [
      pivot[0] + primaryDir[0] * fallbackDist,
      pivot[1] + primaryDir[1] * fallbackDist,
      pivot[2] + primaryDir[2] * fallbackDist,
    ],
    player.y + 0.45,
    raycast,
  );
  return {
    pos: fallbackPos,
    yaw: lookingYaw,
    pitch: basePitch + pointerPitch,
    usedLateralFallback: false,
    clearDistanceMeters: fallbackDist,
  };
}
