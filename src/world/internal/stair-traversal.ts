import type { LggModule, LggPlan } from '../../contracts/command.ts';
import type { Aabb, JsonObject, Vec3 } from '../../contracts/world.ts';

/**
 * General voxel stair-traversal validation and deterministic bounded repair
 * grounded in the fixed player capsule physics (radius 0.23 m, height 0.98 m,
 * max auto-step 0.30 m, 1 cell = 0.25 m).
 */
export const STAIR_CELL_METERS = 0.25;
export const MAX_STAIR_RISER_CELLS = 1; // 0.25 m <= 0.30 m capsule auto-step
export const MIN_STAIR_TREAD_DEPTH_CELLS = 2; // 0.50 m
export const MIN_STAIR_CLEAR_WIDTH_CELLS = 3; // 0.75 m
export const MIN_STAIR_HEADROOM_CELLS = 5; // 1.25 m > 0.98 m capsule height

const axes = [0, 1, 2] as const;
const MAX_ANALYSIS_VOXELS = 262_144;
const MAX_MODULES = 64;
const MAX_CUTOUTS_PER_MODULE = 24;
const MAX_COMPILED_BOXES = 256;
const STAIR_ID_PATTERN = /(?:^|-)(?:stair|stairs|step|steps|riser|tread|landing|staircase|stairway)(?:-|\d|$)/i;
const NON_BUILDING_ENTITY_PATTERN = /(?:怪兽|巨兽|猛兽|神兽|野兽|怪|恐龙|巨龙|飞龙|小马|飞马|骏马|动物|生物|雕像|雕塑|机甲|机器人|飞船|飞机|战机|直升机|汽车|卡车|坦克|轮船|帆船|山|小山|山丘|高山|山峰|丘陵|悬崖|峭壁|岩石|巨石|瀑布|海岛|小岛|树|大树|树木|森林|树林|花园|公园|草坪|水池|池塘|湖泊|小河|拱桥|球场|足球场|篮球场|体育场|运动场|看台|广场|舞台|泳池|游泳池|喷泉|monster|beast|creature|dragon|dino|dinosaur|pony|horse|animal|statue|sculpture|mech|mecha|robot|golem|aircraft|airplane|plane|helicopter|spaceship|vehicle|car|truck|tank|ship|boat|hill|mountain|peak|cliff|rock|boulder|waterfall|island|tree|forest|woods|garden|park|pond|lake|river|bridge|terrain|landscape|mound|slope|stadium|pitch|soccer|football|field|court|arena|bleacher|plaza|stage|pool|fountain)/iu;
const NON_STAIR_NAMED_PREFIX_PATTERN = /(?:bleacher|stand|seating|seat|bench|porch|terrace|tier|pool|deck|stage|podium)/i;
const NON_STAIR_PART_PATTERN = /(?:^|-)(?:leg|legs|arm|arms|claw|claws|hand|hands|foot|feet|head|jaw|mouth|eye|eyes|horn|horns|tail|wing|wings|tooth|teeth|fang|fangs|pillar|pillars|column|columns|arch|arches|gate|door|doorway|window|wall|walls|roof|eave|eaves|beam|railing|balustrade|table|chair|sofa|couch|bed|desk|shelf|bookshelf|lamp|lantern|sign|banner|portrait|tree|trees|trunk|canopy|foliage|crown|leaf|leaves|bush|rock|boulder|hill|mound|slope|ridge|cliff|terrace|tier|body|torso|neck|chest|belly|shoulder|knee|ear|snout|wheel|propeller|fuselage|cabin|cockpit)(?:-|\d|$)/i;

function isNonWalkableBuildingCandidate(plan: LggPlan): boolean {
  if (plan.mobility === 'flying' || plan.mobility === 'pushable') return true;
  if (plan.motionIntent && plan.motionIntent.kind !== 'static') return true;
  const label = `${plan.planId ?? ''} ${plan.title ?? ''}`;
  if (NON_BUILDING_ENTITY_PATTERN.test(label)) return true;
  return false;
}

export type StairTraversalIssueCode =
  | 'RISER_TOO_HIGH'
  | 'HEADROOM_BLOCKED'
  | 'TREAD_TOO_SHALLOW'
  | 'WIDTH_TOO_NARROW'
  | 'UPPER_FLOOR_UNREACHABLE';

export interface StairTraversalIssue {
  readonly code: StairTraversalIssueCode;
  readonly moduleId?: string;
  readonly detail: string;
}

export interface StairTraversalReport {
  readonly hasStairs: boolean;
  readonly ok: boolean;
  readonly lowerFloorY: number | null;
  readonly upperFloorY: number | null;
  readonly maxObservedRiserCells: number;
  readonly minObservedHeadroomCells: number | null;
  readonly reachableUpperFloor: boolean;
  readonly issues: readonly StairTraversalIssue[];
}

export type StairRepairResult =
  | {
      readonly ok: true;
      readonly repaired: boolean;
      readonly plan: LggPlan;
      readonly modules: readonly LggModule[];
      readonly report: StairTraversalReport;
      readonly repairedModuleIds: readonly string[];
    }
  | {
      readonly ok: false;
      readonly report: StairTraversalReport;
    };

function isValidBox(value: Aabb | undefined | null): value is Aabb {
  return Boolean(
    value &&
    Array.isArray(value.min) && value.min.length === 3 &&
    Array.isArray(value.max) && value.max.length === 3 &&
    axes.every(a => Number.isInteger(value.min[a]) && Number.isInteger(value.max[a]) && value.min[a] < value.max[a]),
  );
}

function containsBox(outer: Aabb, inner: Aabb): boolean {
  return axes.every(a => outer.min[a] <= inner.min[a] && inner.max[a] <= outer.max[a]);
}

function intersectBox(a: Aabb, b: Aabb): Aabb | null {
  const min: Vec3 = [Math.max(a.min[0], b.min[0]), Math.max(a.min[1], b.min[1]), Math.max(a.min[2], b.min[2])];
  const max: Vec3 = [Math.min(a.max[0], b.max[0]), Math.min(a.max[1], b.max[1]), Math.min(a.max[2], b.max[2])];
  if (min[0] >= max[0] || min[1] >= max[1] || min[2] >= max[2]) return null;
  return { min, max };
}

function cutSingleBox(bounds: Aabb, cutout: Aabb): Aabb[] {
  const min: [number, number, number] = [...bounds.min];
  const max: [number, number, number] = [...bounds.max];
  const pieces: Aabb[] = [];
  for (const axis of axes) {
    if (min[axis] < cutout.min[axis]) {
      const face: [number, number, number] = [...max];
      face[axis] = cutout.min[axis];
      pieces.push({ min: [...min], max: face });
      min[axis] = face[axis];
    }
    if (cutout.max[axis] < max[axis]) {
      const face: [number, number, number] = [...min];
      face[axis] = cutout.max[axis];
      pieces.push({ min: face, max: [...max] });
      max[axis] = face[axis];
    }
  }
  return pieces;
}

function subtractCutouts(bounds: Aabb, cutouts: readonly Aabb[]): Aabb[] | null {
  let pieces: Aabb[] = [bounds];
  for (const cut of cutouts) {
    const next: Aabb[] = [];
    for (const piece of pieces) {
      const sub = intersectBox(piece, cut);
      if (!sub) next.push(piece);
      else next.push(...cutSingleBox(piece, sub));
    }
    pieces = next;
    if (pieces.length > MAX_COMPILED_BOXES) return null;
  }
  return pieces;
}

function readModuleCutouts(bounds: Aabb, detail: LggModule | undefined): Aabb[] | null {
  const desc = detail?.description;
  if (!desc || desc.kind !== 'grid-box-v1') return null;
  if (Object.hasOwn(desc, 'cutout')) {
    const cut = desc.cutout as unknown as Aabb;
    if (!isValidBox(cut) || !containsBox(bounds, cut)) return null;
    return [cut];
  }
  if (Object.hasOwn(desc, 'cutouts') && Array.isArray(desc.cutouts)) {
    const cuts = desc.cutouts as unknown as readonly Aabb[];
    if (cuts.some(c => !isValidBox(c) || !containsBox(bounds, c))) return null;
    return [...cuts];
  }
  return [];
}

function moduleSolidPieces(bounds: Aabb, detail: LggModule | undefined): Aabb[] | null {
  const cuts = readModuleCutouts(bounds, detail);
  if (cuts === null) return null;
  if (cuts.length === 0) return [bounds];
  return subtractCutouts(bounds, cuts);
}

interface VoxelGrid {
  readonly ox: number;
  readonly oy: number;
  readonly oz: number;
  readonly sx: number;
  readonly sy: number;
  readonly sz: number;
  readonly occ: Uint8Array;
  isSolid(x: number, y: number, z: number): boolean;
  hasHeadroom(x: number, y: number, z: number, height?: number): boolean;
  topAt(x: number, z: number, maxY: number, minY: number): number | null;
}

function buildVoxelGrid(plan: LggPlan, modules: readonly LggModule[]): VoxelGrid | null {
  if (!isValidBox(plan.bounds)) return null;
  const ox = plan.bounds.min[0];
  const oy = plan.bounds.min[1];
  const oz = plan.bounds.min[2];
  const sx = plan.bounds.max[0] - ox;
  const sy = plan.bounds.max[1] - oy;
  const sz = plan.bounds.max[2] - oz;
  if (sx < 3 || sy < 6 || sz < 3 || sx * sy * sz > MAX_ANALYSIS_VOXELS) return null;

  const occ = new Uint8Array(sx * sy * sz);
  const detailMap = new Map(modules.map(m => [m.moduleId, m]));
  for (const mod of plan.modules) {
    if (!isValidBox(mod.bounds)) return null;
    const pieces = moduleSolidPieces(mod.bounds, detailMap.get(mod.moduleId));
    if (!pieces) return null;
    for (const p of pieces) {
      for (let y = p.min[1]; y < p.max[1]; y++) {
        const yOff = (y - oy) * sz;
        for (let z = p.min[2]; z < p.max[2]; z++) {
          const zOff = (yOff + (z - oz)) * sx;
          for (let x = p.min[0]; x < p.max[0]; x++) {
            occ[zOff + (x - ox)] = 1;
          }
        }
      }
    }
  }

  function isSolid(x: number, y: number, z: number): boolean {
    if (x < ox || x >= ox + sx || y < oy || y >= oy + sy || z < oz || z >= oz + sz) return false;
    return occ[((y - oy) * sz + (z - oz)) * sx + (x - ox)] === 1;
  }

  function hasHeadroom(x: number, y: number, z: number, height = MIN_STAIR_HEADROOM_CELLS): boolean {
    for (let dy = 0; dy < height; dy++) {
      if (isSolid(x, y + dy, z)) return false;
    }
    return true;
  }

  function topAt(x: number, z: number, maxY: number, minY: number): number | null {
    for (let y = Math.min(maxY, oy + sy); y >= Math.max(minY, oy); y--) {
      if ((y === oy || isSolid(x, y - 1, z)) && !isSolid(x, y, z)) {
        return y;
      }
    }
    return null;
  }

  return { ox, oy, oz, sx, sy, sz, occ, isSolid, hasHeadroom, topAt };
}

function detectFloorDecks(grid: VoxelGrid): number[] {
  const decks: number[] = [];
  const maxDeckY = grid.oy + grid.sy - MIN_STAIR_HEADROOM_CELLS;
  for (let y = grid.oy; y <= maxDeckY; y++) {
    let standable = 0;
    for (let z = grid.oz; z < grid.oz + grid.sz; z++) {
      for (let x = grid.ox; x < grid.ox + grid.sx; x++) {
        const supported = y === grid.oy || grid.isSolid(x, y - 1, z);
        if (supported && grid.hasHeadroom(x, y, z, MIN_STAIR_HEADROOM_CELLS)) {
          standable++;
        }
      }
    }
    if (standable >= 9) {
      decks.push(y);
    }
  }
  return decks;
}

function findPrimaryStoreyPair(plan: LggPlan, grid: VoxelGrid): { lowerFloorY: number; upperFloorY: number } | null {
  const decks = detectFloorDecks(grid);
  if (decks.length < 2) return null;

  // Prefer the lowest substantial deck as lowerFloorY.
  // If ground y=0 has a 1-cell foundation slab covering most of the footprint, y=1 is the lower floor.
  let lowerFloorY = decks[0]!;
  let bestLowerArea = 0;
  for (const y of decks) {
    if (y > grid.oy + 2) break;
    let solidSupport = 0;
    for (let z = grid.oz; z < grid.oz + grid.sz; z++) {
      for (let x = grid.ox; x < grid.ox + grid.sx; x++) {
        if (grid.isSolid(x, y - 1, z) && grid.hasHeadroom(x, y, z, MIN_STAIR_HEADROOM_CELLS)) {
          solidSupport++;
        }
      }
    }
    if (solidSupport >= 9 && solidSupport >= bestLowerArea) {
      bestLowerArea = solidSupport;
      lowerFloorY = y;
    }
  }

  // Find the first upper deck at least 4 cells (1.0 m) above lowerFloorY that has real solid floor slabs
  // (excluding roofs at the very top of plan.bounds unless there are walls above them or stairs reaching them).
  let upperFloorY: number | null = null;
  let bestUpperScore = -1;
  for (const y of decks) {
    if (y - lowerFloorY < 4) continue;
    // Count solid-supported cells at y that also have walls or roof above, or match an upper-floor slab module.
    let solidSupport = 0;
    let enclosedAbove = 0;
    for (let z = grid.oz; z < grid.oz + grid.sz; z++) {
      for (let x = grid.ox; x < grid.ox + grid.sx; x++) {
        if (grid.isSolid(x, y - 1, z) && grid.hasHeadroom(x, y, z, MIN_STAIR_HEADROOM_CELLS)) {
          solidSupport++;
          for (let cy = y + MIN_STAIR_HEADROOM_CELLS; cy < grid.oy + grid.sy; cy++) {
            if (grid.isSolid(x, cy, z)) {
              enclosedAbove++;
              break;
            }
          }
        }
      }
    }
    if (solidSupport < 9) continue;
    // Also check if any module is a horizontal slab ending at y.
    const hasSlabModule = plan.modules.some(
      m => m.bounds.max[1] === y && (m.bounds.max[1] - m.bounds.min[1]) <= 2 &&
        (m.bounds.max[0] - m.bounds.min[0]) * (m.bounds.max[2] - m.bounds.min[2]) >= 9,
    );
    // Require real enclosed upper-storey space (walls/roof overhead) so open-air decks,
    // stadium bleachers, terraces, and roofs are never misclassified as an enclosed 2F building.
    if (enclosedAbove < 9) continue;
    const score = solidSupport + enclosedAbove * 2 + (hasSlabModule ? 500 : 0);
    if (score > bestUpperScore) {
      bestUpperScore = score;
      upperFloorY = y;
    }
  }

  if (upperFloorY === null) return null;
  return { lowerFloorY, upperFloorY };
}

function areAdjacentAscendingSteps(
  lower: LggPlan['modules'][number],
  upper: LggPlan['modules'][number],
): boolean {
  const riser = upper.bounds.max[1] - lower.bounds.max[1];
  if (riser < 1 || riser > 3) return false;
  // Next step must not float disconnectedly above the previous step's top surface.
  if (upper.bounds.min[1] > lower.bounds.max[1]) return false;

  const overlapX = Math.min(lower.bounds.max[0], upper.bounds.max[0]) - Math.max(lower.bounds.min[0], upper.bounds.min[0]);
  const overlapZ = Math.min(lower.bounds.max[2], upper.bounds.max[2]) - Math.max(lower.bounds.min[2], upper.bounds.min[2]);
  const touchX = lower.bounds.min[0] <= upper.bounds.max[0] && upper.bounds.min[0] <= lower.bounds.max[0];
  const touchZ = lower.bounds.min[2] <= upper.bounds.max[2] && upper.bounds.min[2] <= lower.bounds.max[2];
  return (touchX && overlapZ >= 2) || (touchZ && overlapX >= 2);
}

function classifyStairModules(
  plan: LggPlan,
  lowerFloorY: number,
  upperFloorY: number,
): readonly LggPlan['modules'][number][] {
  const byName = plan.modules.filter(
    m => STAIR_ID_PATTERN.test(m.moduleId) && !NON_STAIR_NAMED_PREFIX_PATTERN.test(m.moduleId) &&
      m.bounds.max[1] > lowerFloorY && m.bounds.min[1] < upperFloorY,
  );
  if (byName.length > 0) return byName;

  // Geometric fallback: only classify unnamed intermediate boxes as a staircase when they form
  // a horizontally adjacent, monotonically ascending flight of >= 3 steps climbing from
  // lowerFloorY to near upperFloorY (never arbitrary decorative/anatomical parts or furniture).
  const totalFootprint = (plan.bounds.max[0] - plan.bounds.min[0]) * (plan.bounds.max[2] - plan.bounds.min[2]);
  const candidates = plan.modules.filter(m => {
    if (NON_STAIR_PART_PATTERN.test(m.moduleId)) return false;
    const minY = m.bounds.min[1];
    const maxY = m.bounds.max[1];
    const dx = m.bounds.max[0] - m.bounds.min[0];
    const dz = m.bounds.max[2] - m.bounds.min[2];
    const area = dx * dz;
    const strictlyInterior =
      m.bounds.min[0] > plan.bounds.min[0] && m.bounds.max[0] < plan.bounds.max[0] &&
      m.bounds.min[2] > plan.bounds.min[2] && m.bounds.max[2] < plan.bounds.max[2];
    return strictlyInterior && minY >= lowerFloorY && maxY > lowerFloorY && maxY < upperFloorY &&
      area >= 2 && area < totalFootprint * 0.35 && (dx >= 2 || dz >= 2);
  });
  if (candidates.length < 3) return [];

  const sorted = [...candidates].sort((a, b) => a.bounds.max[1] - b.bounds.max[1] || a.moduleId.localeCompare(b.moduleId));
  const n = sorted.length;
  const bestLen = new Array<number>(n).fill(1);
  const prevIdx = new Array<number>(n).fill(-1);
  const startsAtLower = sorted.map(m => m.bounds.min[1] === lowerFloorY && m.bounds.max[1] - lowerFloorY <= 3);
  const reachesLower = [...startsAtLower];

  for (let i = 0; i < n; i++) {
    for (let j = 0; j < i; j++) {
      if (!reachesLower[j]) continue;
      if (!areAdjacentAscendingSteps(sorted[j]!, sorted[i]!)) continue;
      if (bestLen[j]! + 1 > bestLen[i]!) {
        bestLen[i] = bestLen[j]! + 1;
        prevIdx[i] = j;
        reachesLower[i] = true;
      }
    }
  }

  let bestEnd = -1;
  for (let i = 0; i < n; i++) {
    if (!reachesLower[i]) continue;
    if (bestLen[i]! < 3) continue;
    if (upperFloorY - sorted[i]!.bounds.max[1] > 3) continue;
    if (bestEnd === -1 || bestLen[i]! > bestLen[bestEnd]!) {
      bestEnd = i;
    }
  }
  if (bestEnd === -1) return [];

  const chain: LggPlan['modules'][number][] = [];
  for (let cur = bestEnd; cur !== -1; cur = prevIdx[cur]!) {
    chain.push(sorted[cur]!);
  }
  return chain.reverse();
}

/**
 * Exact 2x2 capsule-footprint BFS over the voxel grid.
 * A 2x2 footprint (0.50 m x 0.50 m) safely bounds the 0.46 m-diameter player capsule.
 * Every step up is strictly <= MAX_STAIR_RISER_CELLS (1 cell = 0.25 m <= 0.30 m)
 * and requires >= MIN_STAIR_HEADROOM_CELLS (5 cells = 1.25 m) clear air above the footprint.
 */
function canReachUpperFloorByCapsuleBfs(
  grid: VoxelGrid,
  lowerFloorY: number,
  upperFloorY: number,
): boolean {
  const xStart = grid.ox;
  const xEnd = grid.ox + grid.sx - 1;
  const zStart = grid.oz;
  const zEnd = grid.oz + grid.sz - 1;

  function footprintSupportY(x: number, z: number, refY: number): number | null {
    // Evaluate the highest walkable surface in [refY - 1, refY + 1] for each of the 4 cells in [x, x+2) x [z, z+2).
    let maxTop = -Infinity;
    let minTop = Infinity;
    for (let dx = 0; dx < 2; dx++) {
      for (let dz = 0; dz < 2; dz++) {
        let cellTop: number | null = null;
        for (let y = refY + MAX_STAIR_RISER_CELLS; y >= Math.max(grid.oy, refY - MAX_STAIR_RISER_CELLS); y--) {
          const supported = y === grid.oy || grid.isSolid(x + dx, y - 1, z + dz);
          if (supported && !grid.isSolid(x + dx, y, z + dz)) {
            cellTop = y;
            break;
          }
        }
        if (cellTop === null) return null;
        if (cellTop > maxTop) maxTop = cellTop;
        if (cellTop < minTop) minTop = cellTop;
      }
    }
    if (maxTop - minTop > MAX_STAIR_RISER_CELLS) return null;
    // Full standing headroom above the higher surface across the entire 2x2 footprint.
    const clearBase = Math.max(refY, maxTop);
    for (let dx = 0; dx < 2; dx++) {
      for (let dz = 0; dz < 2; dz++) {
        if (!grid.hasHeadroom(x + dx, clearBase, z + dz, MIN_STAIR_HEADROOM_CELLS)) return null;
      }
    }
    return maxTop;
  }

  function isFlatStandable(x: number, z: number, y: number): boolean {
    for (let dx = 0; dx < 2; dx++) {
      for (let dz = 0; dz < 2; dz++) {
        const supported = y === grid.oy || grid.isSolid(x + dx, y - 1, z + dz);
        if (!supported || !grid.hasHeadroom(x + dx, y, z + dz, MIN_STAIR_HEADROOM_CELLS)) return false;
      }
    }
    return true;
  }

  const visited = new Set<number>();
  const queueX: number[] = [];
  const queueZ: number[] = [];
  const queueY: number[] = [];

  const encode = (x: number, z: number, y: number) =>
    ((y - grid.oy) * grid.sz + (z - grid.oz)) * grid.sx + (x - grid.ox);

  for (let z = zStart; z < zEnd; z++) {
    for (let x = xStart; x < xEnd; x++) {
      if (isFlatStandable(x, z, lowerFloorY)) {
        const key = encode(x, z, lowerFloorY);
        if (!visited.has(key)) {
          visited.add(key);
          queueX.push(x);
          queueZ.push(z);
          queueY.push(lowerFloorY);
        }
      }
    }
  }

  const dirs: readonly [number, number][] = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  let head = 0;
  while (head < queueX.length) {
    const cx = queueX[head]!;
    const cz = queueZ[head]!;
    const cy = queueY[head]!;
    head++;

    if (cy >= upperFloorY && isFlatStandable(cx, cz, upperFloorY)) {
      return true;
    }

    for (const [dx, dz] of dirs) {
      const nx = cx + dx;
      const nz = cz + dz;
      if (nx < xStart || nx >= xEnd || nz < zStart || nz >= zEnd) continue;
      const ny = footprintSupportY(nx, nz, cy);
      if (ny === null) continue;
      if (ny - cy > MAX_STAIR_RISER_CELLS) continue;
      // Ensure transition headroom across the union of current and next footprints when stepping up.
      if (ny > cy) {
        let transitionClear = true;
        const minTx = Math.min(cx, nx);
        const maxTx = Math.max(cx, nx) + 2;
        const minTz = Math.min(cz, nz);
        const maxTz = Math.max(cz, nz) + 2;
        for (let tx = minTx; tx < maxTx && transitionClear; tx++) {
          for (let tz = minTz; tz < maxTz; tz++) {
            if (!grid.hasHeadroom(tx, ny, tz, MIN_STAIR_HEADROOM_CELLS)) {
              transitionClear = false;
              break;
            }
          }
        }
        if (!transitionClear) continue;
      }
      const key = encode(nx, nz, ny);
      if (!visited.has(key)) {
        visited.add(key);
        queueX.push(nx);
        queueZ.push(nz);
        queueY.push(ny);
      }
    }
  }
  return false;
}

/**
 * Validate stair traversal on a local-space LggPlan + LggModule[] structure.
 * Non-stair structures immediately return `{ hasStairs: false, ok: true }`.
 */
export function validateStairTraversal(
  plan: LggPlan,
  modules: readonly LggModule[],
): StairTraversalReport {
  if (isNonWalkableBuildingCandidate(plan)) {
    return {
      hasStairs: false,
      ok: true,
      lowerFloorY: null,
      upperFloorY: null,
      maxObservedRiserCells: 0,
      minObservedHeadroomCells: null,
      reachableUpperFloor: false,
      issues: [],
    };
  }
  const grid = buildVoxelGrid(plan, modules);
  if (!grid) {
    return {
      hasStairs: false,
      ok: true,
      lowerFloorY: null,
      upperFloorY: null,
      maxObservedRiserCells: 0,
      minObservedHeadroomCells: null,
      reachableUpperFloor: false,
      issues: [],
    };
  }

  const storey = findPrimaryStoreyPair(plan, grid);
  const namedStairs = plan.modules.filter(m => STAIR_ID_PATTERN.test(m.moduleId));
  if (!storey) {
    return {
      hasStairs: namedStairs.length > 0,
      ok: true,
      lowerFloorY: null,
      upperFloorY: null,
      maxObservedRiserCells: 0,
      minObservedHeadroomCells: null,
      reachableUpperFloor: false,
      issues: [],
    };
  }

  const { lowerFloorY, upperFloorY } = storey;
  const stairMods = classifyStairModules(plan, lowerFloorY, upperFloorY);
  if (stairMods.length === 0) {
    return {
      hasStairs: false,
      ok: true,
      lowerFloorY,
      upperFloorY,
      maxObservedRiserCells: 0,
      minObservedHeadroomCells: null,
      reachableUpperFloor: false,
      issues: [],
    };
  }

  const issues: StairTraversalIssue[] = [];
  const sortedStairs = [...stairMods].sort((a, b) => a.bounds.max[1] - b.bounds.max[1] || a.moduleId.localeCompare(b.moduleId));
  const treadTops = [...new Set(sortedStairs.map(m => m.bounds.max[1]))].sort((a, b) => a - b);

  let maxRiser = 0;
  let prevTop = lowerFloorY;
  for (const top of treadTops) {
    const riser = top - prevTop;
    if (riser > maxRiser) maxRiser = riser;
    if (riser > MAX_STAIR_RISER_CELLS) {
      const offending = sortedStairs.find(m => m.bounds.max[1] === top);
      issues.push({
        code: 'RISER_TOO_HIGH',
        moduleId: offending?.moduleId,
        detail: `Riser from Y=${prevTop} to Y=${top} is ${(riser * STAIR_CELL_METERS).toFixed(2)}m (max ${(MAX_STAIR_RISER_CELLS * STAIR_CELL_METERS).toFixed(2)}m).`,
      });
    }
    prevTop = top;
  }
  const finalRiser = upperFloorY - prevTop;
  if (finalRiser > maxRiser) maxRiser = finalRiser;
  if (finalRiser > MAX_STAIR_RISER_CELLS) {
    issues.push({
      code: 'RISER_TOO_HIGH',
      moduleId: sortedStairs.at(-1)?.moduleId,
      detail: `Final riser from Y=${prevTop} to upper floor Y=${upperFloorY} is ${(finalRiser * STAIR_CELL_METERS).toFixed(2)}m (max ${(MAX_STAIR_RISER_CELLS * STAIR_CELL_METERS).toFixed(2)}m).`,
    });
  }

  let minHeadroom = Infinity;
  for (const stair of sortedStairs) {
    const { min, max } = stair.bounds;
    const dx = max[0] - min[0];
    const dz = max[2] - min[2];
    const shortHoriz = Math.min(dx, dz);
    const longHoriz = Math.max(dx, dz);
    if (shortHoriz < MIN_STAIR_TREAD_DEPTH_CELLS) {
      issues.push({
        code: 'TREAD_TOO_SHALLOW',
        moduleId: stair.moduleId,
        detail: `Tread ${stair.moduleId} depth ${(shortHoriz * STAIR_CELL_METERS).toFixed(2)}m < ${(MIN_STAIR_TREAD_DEPTH_CELLS * STAIR_CELL_METERS).toFixed(2)}m.`,
      });
    }
    if (longHoriz < MIN_STAIR_CLEAR_WIDTH_CELLS) {
      issues.push({
        code: 'WIDTH_TOO_NARROW',
        moduleId: stair.moduleId,
        detail: `Tread ${stair.moduleId} width ${(longHoriz * STAIR_CELL_METERS).toFixed(2)}m < ${(MIN_STAIR_CLEAR_WIDTH_CELLS * STAIR_CELL_METERS).toFixed(2)}m.`,
      });
    }

    // Measure headroom directly above this tread's top surface.
    let treadBestClearance = 0;
    let treadMinClearance = Infinity;
    for (let x = min[0]; x < max[0]; x++) {
      for (let z = min[2]; z < max[2]; z++) {
        let clear = 0;
        for (let y = max[1]; y < grid.oy + grid.sy; y++) {
          if (grid.isSolid(x, y, z)) break;
          clear++;
        }
        if (clear > treadBestClearance) treadBestClearance = clear;
        if (clear < treadMinClearance) treadMinClearance = clear;
      }
    }
    if (treadMinClearance < minHeadroom) minHeadroom = treadMinClearance;
    if (treadBestClearance < MIN_STAIR_HEADROOM_CELLS) {
      issues.push({
        code: 'HEADROOM_BLOCKED',
        moduleId: stair.moduleId,
        detail: `Tread ${stair.moduleId} at Y=${max[1]} has only ${(treadBestClearance * STAIR_CELL_METERS).toFixed(2)}m headroom (min ${(MIN_STAIR_HEADROOM_CELLS * STAIR_CELL_METERS).toFixed(2)}m).`,
      });
    }
  }

  const overlap1D = (a0: number, a1: number, b0: number, b1: number) => Math.min(a1, b1) - Math.max(a0, b0);
  const reportedPinches = new Set<string>();
  for (const approach of sortedStairs) {
    const aMin = approach.bounds.min;
    const aMax = approach.bounds.max;
    const aTop = aMax[1];
    for (const landing of sortedStairs) {
      if (landing.moduleId === approach.moduleId) continue;
      const lMin = landing.bounds.min;
      const lMax = landing.bounds.max;
      if (lMax[1] !== aTop + MAX_STAIR_RISER_CELLS) continue;
      for (const stepAxis of [0, 2] as const) {
        const turnAxis = stepAxis === 0 ? 2 : 0;
        const touchesNeg = aMin[stepAxis] === lMax[stepAxis];
        const touchesPos = aMax[stepAxis] === lMin[stepAxis];
        if (!touchesNeg && !touchesPos) continue;
        if (overlap1D(aMin[turnAxis], aMax[turnAxis], lMin[turnAxis], lMax[turnAxis]) < 2) continue;
        const entryPlane = touchesNeg ? lMax[stepAxis] : lMin[stepAxis];
        for (const nextTread of sortedStairs) {
          if (nextTread.moduleId === approach.moduleId || nextTread.moduleId === landing.moduleId) continue;
          const nMin = nextTread.bounds.min;
          const nMax = nextTread.bounds.max;
          if (nMax[1] < aTop + 2) continue;
          const flushOnEntry = touchesNeg
            ? (nMax[stepAxis] >= entryPlane && nMin[stepAxis] < entryPlane)
            : (nMin[stepAxis] <= entryPlane && nMax[stepAxis] > entryPlane);
          if (!flushOnEntry) continue;
          const abutsInnerEdge = nMax[turnAxis] === aMin[turnAxis] || nMin[turnAxis] === aMax[turnAxis];
          if (!abutsInnerEdge) continue;
          const pinchKey = `${approach.moduleId}->${landing.moduleId}:${nextTread.moduleId}`;
          if (reportedPinches.has(pinchKey)) continue;
          reportedPinches.add(pinchKey);
          issues.push({
            code: 'RISER_TOO_HIGH',
            moduleId: nextTread.moduleId,
            detail: `Inner-corner pinch: ${nextTread.moduleId} (top Y=${nMax[1]}) sits flush with ${landing.moduleId}'s entry plane beside ${approach.moduleId} (top Y=${aTop}), blocking an inner-lane 0.23m capsule with a ${((nMax[1] - aTop) * STAIR_CELL_METERS).toFixed(2)}m step.`,
          });
        }
      }
    }
  }

  const reachableUpperFloor = canReachUpperFloorByCapsuleBfs(grid, lowerFloorY, upperFloorY);
  if (!reachableUpperFloor) {
    issues.push({
      code: 'UPPER_FLOOR_UNREACHABLE',
      detail: `Capsule traversal with <=0.25m risers and >=1.25m headroom cannot reach upper floor Y=${upperFloorY} from Y=${lowerFloorY}.`,
    });
  }

  return {
    hasStairs: true,
    ok: issues.length === 0,
    lowerFloorY,
    upperFloorY,
    maxObservedRiserCells: maxRiser,
    minObservedHeadroomCells: Number.isFinite(minHeadroom) ? minHeadroom : null,
    reachableUpperFloor,
    issues,
  };
}

interface TreadSpec {
  readonly bounds: Aabb;
  readonly topY: number;
}

interface StairRouteCandidate {
  readonly treads: readonly TreadSpec[];
  readonly exitLandingZone: Aabb; // 2F cells directly receiving the player from the top tread
  readonly approachZone: Aabb; // 1F cells before the first tread
  readonly score: number;
}

function findInteriorCavity(
  plan: LggPlan,
  lowerFloorY: number,
  upperFloorY: number,
  upperSlabMods: readonly LggPlan['modules'][number][],
  stairMods: readonly LggPlan['modules'][number][],
): { ixMin: number; ixMax: number; izMin: number; izMax: number; ySlabBottom: number } | null {
  if (upperSlabMods.length === 0) return null;
  let ixMin = Infinity;
  let ixMax = -Infinity;
  let izMin = Infinity;
  let izMax = -Infinity;
  let ySlabBottom = upperFloorY - 1;

  for (const slab of upperSlabMods) {
    if (slab.bounds.min[0] < ixMin) ixMin = slab.bounds.min[0];
    if (slab.bounds.max[0] > ixMax) ixMax = slab.bounds.max[0];
    if (slab.bounds.min[2] < izMin) izMin = slab.bounds.min[2];
    if (slab.bounds.max[2] > izMax) izMax = slab.bounds.max[2];
    if (slab.bounds.min[1] < ySlabBottom) ySlabBottom = slab.bounds.min[1];
  }
  for (const stair of stairMods) {
    if (stair.bounds.min[0] < ixMin) ixMin = stair.bounds.min[0];
    if (stair.bounds.max[0] > ixMax) ixMax = stair.bounds.max[0];
    if (stair.bounds.min[2] < izMin) izMin = stair.bounds.min[2];
    if (stair.bounds.max[2] > izMax) izMax = stair.bounds.max[2];
  }
  if (!Number.isFinite(ixMin) || ixMax - ixMin < 6 || izMax - izMin < 6) return null;
  // Clamp against any solid exterior wall modules occupying [lowerFloorY, ySlabBottom).
  const slabSet = new Set(upperSlabMods.map(m => m.moduleId));
  const stairSet = new Set(stairMods.map(m => m.moduleId));
  for (const mod of plan.modules) {
    if (slabSet.has(mod.moduleId) || stairSet.has(mod.moduleId)) continue;
    if (mod.bounds.min[1] <= lowerFloorY && mod.bounds.max[1] >= ySlabBottom) {
      const dx = mod.bounds.max[0] - mod.bounds.min[0];
      const dz = mod.bounds.max[2] - mod.bounds.min[2];
      // Thin wall slab along X or Z
      if (dx <= 2 && dz >= 4) {
        if (mod.bounds.max[0] <= ixMin + 2 && mod.bounds.max[0] > ixMin) ixMin = mod.bounds.max[0];
        if (mod.bounds.min[0] >= ixMax - 2 && mod.bounds.min[0] < ixMax) ixMax = mod.bounds.min[0];
      } else if (dz <= 2 && dx >= 4) {
        if (mod.bounds.max[2] <= izMin + 2 && mod.bounds.max[2] > izMin) izMin = mod.bounds.max[2];
        if (mod.bounds.min[2] >= izMax - 2 && mod.bounds.min[2] < izMax) izMax = mod.bounds.min[2];
      }
    }
  }
  if (ixMax - ixMin < 6 || izMax - izMin < 6) return null;
  return { ixMin, ixMax, izMin, izMax, ySlabBottom };
}

function findDoorwayBuffers(
  plan: LggPlan,
  modules: readonly LggModule[],
  lowerFloorY: number,
  ixMin: number,
  ixMax: number,
  izMin: number,
  izMax: number,
): Aabb[] {
  const detailMap = new Map(modules.map(m => [m.moduleId, m]));
  const buffers: Aabb[] = [];
  for (const mod of plan.modules) {
    const cuts = readModuleCutouts(mod.bounds, detailMap.get(mod.moduleId));
    if (!cuts) continue;
    for (const cut of cuts) {
      if (cut.min[1] > lowerFloorY || cut.max[1] < lowerFloorY + MIN_STAIR_HEADROOM_CELLS) continue;
      // Front/back wall doorway
      if (mod.bounds.min[2] >= izMax && cut.min[2] === mod.bounds.min[2]) {
        buffers.push({ min: [cut.min[0], lowerFloorY, izMax - 2], max: [cut.max[0], lowerFloorY + 2, izMax] });
      } else if (mod.bounds.max[2] <= izMin && cut.max[2] === mod.bounds.max[2]) {
        buffers.push({ min: [cut.min[0], lowerFloorY, izMin], max: [cut.max[0], lowerFloorY + 2, izMin + 2] });
      } else if (mod.bounds.min[0] >= ixMax && cut.min[0] === mod.bounds.min[0]) {
        buffers.push({ min: [ixMax - 2, lowerFloorY, cut.min[2]], max: [ixMax, lowerFloorY + 2, cut.max[2]] });
      } else if (mod.bounds.max[0] <= ixMin && cut.max[0] === mod.bounds.max[0]) {
        buffers.push({ min: [ixMin, lowerFloorY, cut.min[2]], max: [ixMin + 2, lowerFloorY + 2, cut.max[2]] });
      }
    }
  }
  return buffers;
}

function generateRouteCandidates(
  ixMin: number,
  ixMax: number,
  izMin: number,
  izMax: number,
  lowerFloorY: number,
  upperFloorY: number,
  preferredStart: readonly [number, number],
  doorwayBuffers: readonly Aabb[],
): StairRouteCandidate[] {
  const totalRise = upperFloorY - lowerFloorY;
  const numTreads = totalRise - 1;
  if (numTreads < 3 || numTreads > 24) return [];

  const candidates: StairRouteCandidate[] = [];
  const W = MIN_STAIR_CLEAR_WIDTH_CELLS; // 3 cells = 0.75 m
  const D = MIN_STAIR_TREAD_DEPTH_CELLS; // 2 cells = 0.50 m
  const roomW = ixMax - ixMin;
  const roomD = izMax - izMin;

  const overlapsDoor = (b: Aabb) => doorwayBuffers.some(d => intersectBox(b, d) !== null);
  const distToPref = (b: Aabb) => {
    const cx = (b.min[0] + b.max[0]) / 2;
    const cz = (b.min[2] + b.max[2]) / 2;
    return Math.hypot(cx - preferredStart[0], cz - preferredStart[1]);
  };

  // 1. L-turn routes along all 4 corners x 2 travel directions (8 deterministic variants).
  // Variant A: Flight 1 along xSide (right or left) toward zCorner (back or front), then Flight 2 along zCorner.
  for (const xSide of ['right', 'left'] as const) {
    for (const zCorner of ['back', 'front'] as const) {
      const f1XMin = xSide === 'right' ? ixMax - W : ixMin;
      const f1XMax = xSide === 'right' ? ixMax : ixMin + W;
      const f2ZMin = zCorner === 'back' ? izMin : izMax - W;
      const f2ZMax = zCorner === 'back' ? izMin + W : izMax;
      const zStepDir = zCorner === 'back' ? -1 : 1;
      const xStepDir = xSide === 'right' ? -1 : 1;

      const availF1 = roomD - W - 1; // leave at least 1 cell clear approach before Tread 1
      const maxF1Treads = Math.floor(availF1 / D);
      const availF2 = roomW - W;
      const maxF2Treads = Math.floor(availF2 / D);
      // Corner landing counts as 1 tread between F1 and F2.
      if (maxF1Treads < 1 || maxF2Treads < 1 || maxF1Treads + 1 + maxF2Treads < numTreads) continue;

      const f1Count = Math.min(maxF1Treads, Math.max(1, numTreads - 1 - maxF2Treads));
      const f2Count = numTreads - 1 - f1Count;
      if (f2Count < 1 || f2Count > maxF2Treads) continue;

      const treads: TreadSpec[] = [];
      let topY = lowerFloorY + 1;

      // Flight 1 treads walking toward the corner
      const cornerEdgeZ = zCorner === 'back' ? f2ZMax : f2ZMin;
      for (let i = 0; i < f1Count; i++) {
        const stepsFromCorner = f1Count - i;
        const z0 = zCorner === 'back'
          ? cornerEdgeZ + (stepsFromCorner - 1) * D
          : cornerEdgeZ - stepsFromCorner * D;
        const z1 = z0 + D;
        treads.push({ bounds: { min: [f1XMin, lowerFloorY, z0], max: [f1XMax, topY, z1] }, topY });
        topY++;
      }

      // Extend the corner landing 1 cell (0.25 m > 0.23 m capsule radius) toward Flight 2 when width allows,
      // so an inner-lane capsule climbing Flight 1 never collides with Flight 2's first tread at the corner.
      const cornerExtraX = (availF2 - f2Count * D) >= 1 ? 1 : 0;
      const cornerXMin = xSide === 'right' ? f1XMin - cornerExtraX : f1XMin;
      const cornerXMax = xSide === 'right' ? f1XMax : f1XMax + cornerExtraX;

      // Corner landing ((W + cornerExtraX) x W)
      treads.push({ bounds: { min: [cornerXMin, lowerFloorY, f2ZMin], max: [cornerXMax, topY, f2ZMax] }, topY });
      topY++;

      // Flight 2 treads walking along the corner wall
      const cornerEdgeX = xSide === 'right' ? cornerXMin : cornerXMax;
      for (let j = 0; j < f2Count; j++) {
        const isLast = j === f2Count - 1;
        let x0: number;
        let x1: number;
        if (xStepDir < 0) {
          x1 = cornerEdgeX - j * D;
          x0 = isLast && x1 - D - ixMin <= 1 ? ixMin : x1 - D;
        } else {
          x0 = cornerEdgeX + j * D;
          x1 = isLast && ixMax - (x0 + D) <= 1 ? ixMax : x0 + D;
        }
        treads.push({ bounds: { min: [x0, lowerFloorY, f2ZMin], max: [x1, topY, f2ZMax] }, topY });
        topY++;
      }

      const first = treads[0]!;
      const last = treads[treads.length - 1]!;
      const approachZone: Aabb = zStepDir < 0
        ? { min: [f1XMin, lowerFloorY, first.bounds.max[2]], max: [f1XMax, lowerFloorY + 2, Math.min(izMax, first.bounds.max[2] + 2)] }
        : { min: [f1XMin, lowerFloorY, Math.max(izMin, first.bounds.min[2] - 2)], max: [f1XMax, lowerFloorY + 2, first.bounds.min[2]] };
      // Exit from top tread inward onto 2F deck (perpendicular to wall2, or straight if room remains).
      const exitLandingZone: Aabb = zCorner === 'back'
        ? { min: [last.bounds.min[0], upperFloorY - 1, f2ZMax], max: [last.bounds.max[0], upperFloorY, Math.min(izMax, f2ZMax + 2)] }
        : { min: [last.bounds.min[0], upperFloorY - 1, Math.max(izMin, f2ZMin - 2)], max: [last.bounds.max[0], upperFloorY, f2ZMin] };

      const doorPenalty = (treads.some(t => overlapsDoor(t.bounds)) ? 1000 : 0) + (overlapsDoor(approachZone) ? 200 : 0);
      const cornerClearanceBonus = cornerExtraX >= 1 ? -30 : 0;
      const exitWidthBonus = (last.bounds.max[0] - last.bounds.min[0]) >= W ? -20 : 0;
      candidates.push({
        treads,
        exitLandingZone,
        approachZone,
        score: distToPref(first.bounds) + doorPenalty + cornerClearanceBonus + exitWidthBonus,
      });
    }
  }

  // 2. Straight flight along X or Z walls if room is long enough.
  if (roomW >= numTreads * D + 4) {
    for (const zSide of ['back', 'front'] as const) {
      for (const dir of [-1, 1] as const) {
        const z0 = zSide === 'back' ? izMin : izMax - W;
        const z1 = z0 + W;
        const startX = dir > 0 ? ixMin + 2 : ixMax - 2;
        const treads: TreadSpec[] = [];
        for (let i = 0; i < numTreads; i++) {
          const x0 = dir > 0 ? startX + i * D : startX - (i + 1) * D;
          const x1 = x0 + D;
          const topY = lowerFloorY + 1 + i;
          treads.push({ bounds: { min: [x0, lowerFloorY, z0], max: [x1, topY, z1] }, topY });
        }
        const first = treads[0]!;
        const last = treads[treads.length - 1]!;
        const approachZone: Aabb = dir > 0
          ? { min: [ixMin, lowerFloorY, z0], max: [first.bounds.min[0], lowerFloorY + 2, z1] }
          : { min: [first.bounds.max[0], lowerFloorY, z0], max: [ixMax, lowerFloorY + 2, z1] };
        const exitLandingZone: Aabb = dir > 0
          ? { min: [last.bounds.max[0], upperFloorY - 1, z0], max: [Math.min(ixMax, last.bounds.max[0] + 2), upperFloorY, z1] }
          : { min: [Math.max(ixMin, last.bounds.min[0] - 2), upperFloorY - 1, z0], max: [last.bounds.min[0], upperFloorY, z1] };
        const doorPenalty = (treads.some(t => overlapsDoor(t.bounds)) ? 1000 : 0) + (overlapsDoor(approachZone) ? 200 : 0);
        candidates.push({
          treads,
          exitLandingZone,
          approachZone,
          score: distToPref(first.bounds) + doorPenalty - 5,
        });
      }
    }
  }
  if (roomD >= numTreads * D + 4) {
    for (const xSide of ['right', 'left'] as const) {
      for (const dir of [-1, 1] as const) {
        const x0 = xSide === 'right' ? ixMax - W : ixMin;
        const x1 = x0 + W;
        const startZ = dir > 0 ? izMin + 2 : izMax - 2;
        const treads: TreadSpec[] = [];
        for (let i = 0; i < numTreads; i++) {
          const z0 = dir > 0 ? startZ + i * D : startZ - (i + 1) * D;
          const z1 = z0 + D;
          const topY = lowerFloorY + 1 + i;
          treads.push({ bounds: { min: [x0, lowerFloorY, z0], max: [x1, topY, z1] }, topY });
        }
        const first = treads[0]!;
        const last = treads[treads.length - 1]!;
        const approachZone: Aabb = dir > 0
          ? { min: [x0, lowerFloorY, izMin], max: [x1, lowerFloorY + 2, first.bounds.min[2]] }
          : { min: [x0, lowerFloorY, first.bounds.max[2]], max: [x1, lowerFloorY + 2, izMax] };
        const exitLandingZone: Aabb = dir > 0
          ? { min: [x0, upperFloorY - 1, last.bounds.max[2]], max: [x1, upperFloorY, Math.min(izMax, last.bounds.max[2] + 2)] }
          : { min: [x0, upperFloorY - 1, Math.max(izMin, last.bounds.min[2] - 2)], max: [x1, upperFloorY, last.bounds.min[2]] };
        const doorPenalty = (treads.some(t => overlapsDoor(t.bounds)) ? 1000 : 0) + (overlapsDoor(approachZone) ? 200 : 0);
        candidates.push({
          treads,
          exitLandingZone,
          approachZone,
          score: distToPref(first.bounds) + doorPenalty - 5,
        });
      }
    }
  }

  candidates.sort((a, b) => a.score - b.score);
  return candidates;
}

function mergeAdjacentBoxes(boxes: readonly Aabb[]): Aabb[] {
  const result: Aabb[] = boxes.map(b => ({ min: [...b.min], max: [...b.max] }));
  let merged = true;
  while (merged) {
    merged = false;
    outer: for (let i = 0; i < result.length; i++) {
      for (let j = i + 1; j < result.length; j++) {
        const a = result[i]!;
        const b = result[j]!;
        for (const axis of axes) {
          const other1 = axis === 0 ? 1 : 0;
          const other2 = axis === 2 ? 1 : 2;
          if (
            a.min[other1] === b.min[other1] && a.max[other1] === b.max[other1] &&
            a.min[other2] === b.min[other2] && a.max[other2] === b.max[other2] &&
            a.max[axis] >= b.min[axis] && b.max[axis] >= a.min[axis]
          ) {
            const min: [number, number, number] = [...a.min];
            const max: [number, number, number] = [...a.max];
            min[axis] = Math.min(a.min[axis], b.min[axis]);
            max[axis] = Math.max(a.max[axis], b.max[axis]);
            result[i] = { min, max };
            result.splice(j, 1);
            merged = true;
            break outer;
          }
        }
      }
    }
  }
  return result;
}

function carveStairwellFromSlab(
  slabCoarse: LggPlan['modules'][number],
  slabDetail: LggModule,
  openings: readonly Aabb[],
): { coarse: LggPlan['modules'][number]; detail: LggModule; modified: boolean } | 'removed' | null {
  const desc = slabDetail.description;
  if (!desc || desc.kind !== 'grid-box-v1' || typeof desc.materialId !== 'string') return null;
  let curBounds: Aabb = { min: [...slabCoarse.bounds.min], max: [...slabCoarse.bounds.max] };
  let baseCutouts = readModuleCutouts(curBounds, slabDetail);
  if (baseCutouts === null) return null;

  let modified = false;
  // Coalesce adjacent tread openings into maximal boxes so full-span stairwells trim the slab cleanly
  // instead of fragmenting it into per-tread cutout strips.
  let pendingOpenings = mergeAdjacentBoxes(
    openings.map(open => intersectBox(curBounds, open)).filter((ov): ov is Aabb => ov !== null),
  );

  // Phase 1: Prefer clean full-face trims whenever a merged opening spans the slab's full cross-section along X or Z.
  let trimmedAny = true;
  while (trimmedAny && pendingOpenings.length > 0) {
    trimmedAny = false;
    const nextPending: Aabb[] = [];
    for (const open of pendingOpenings) {
      const ov = intersectBox(curBounds, open);
      if (!ov) continue;
      let trimmed = false;
      if (ov.min[1] === curBounds.min[1] && ov.max[1] === curBounds.max[1]) {
        for (const axis of [0, 2] as const) {
          const other = axis === 0 ? 2 : 0;
          if (ov.min[other] === curBounds.min[other] && ov.max[other] === curBounds.max[other]) {
            if (ov.min[axis] === curBounds.min[axis] && ov.max[axis] === curBounds.max[axis]) {
              return 'removed';
            }
            let nextBounds: Aabb | null = null;
            if (ov.min[axis] === curBounds.min[axis] && ov.max[axis] < curBounds.max[axis]) {
              const nextMin: [number, number, number] = [...curBounds.min];
              nextMin[axis] = ov.max[axis];
              nextBounds = { min: nextMin, max: [...curBounds.max] };
            } else if (ov.max[axis] === curBounds.max[axis] && ov.min[axis] > curBounds.min[axis]) {
              const nextMax: [number, number, number] = [...curBounds.max];
              nextMax[axis] = ov.min[axis];
              nextBounds = { min: [...curBounds.min], max: nextMax };
            }
            if (nextBounds && isValidBox(nextBounds)) {
              curBounds = nextBounds;
              baseCutouts = baseCutouts
                .map(c => intersectBox(curBounds, c))
                .filter((c): c is Aabb => c !== null);
              modified = true;
              trimmed = true;
              trimmedAny = true;
              break;
            }
          }
        }
      }
      if (!trimmed) {
        nextPending.push(ov);
      }
    }
    pendingOpenings = trimmedAny ? mergeAdjacentBoxes(nextPending) : nextPending;
  }

  const remainingOpenings = pendingOpenings;

  // Phase 2: Subtract any remaining partial openings via cutout / cutouts.
  const extraCuts: Aabb[] = [];
  for (const open of remainingOpenings) {
    const ov = intersectBox(curBounds, open);
    if (!ov) continue;
    const dup = [...baseCutouts, ...extraCuts].some(c =>
      c.min[0] === ov.min[0] && c.min[1] === ov.min[1] && c.min[2] === ov.min[2] &&
      c.max[0] === ov.max[0] && c.max[1] === ov.max[1] && c.max[2] === ov.max[2]);
    if (!dup) {
      extraCuts.push(ov);
      modified = true;
    }
  }

  if (!modified) return { coarse: slabCoarse, detail: slabDetail, modified: false };

  const allCuts = [...baseCutouts, ...extraCuts];
  if (allCuts.length > MAX_CUTOUTS_PER_MODULE) return null;
  const pieces = subtractCutouts(curBounds, allCuts);
  if (!pieces) return null;
  if (pieces.length === 0) return 'removed';

  let nextDesc: JsonObject;
  if (allCuts.length === 0) {
    nextDesc = { kind: 'grid-box-v1', materialId: desc.materialId };
  } else if (allCuts.length === 1) {
    const c = allCuts[0]!;
    nextDesc = { kind: 'grid-box-v1', materialId: desc.materialId, cutout: { min: [...c.min], max: [...c.max] } };
  } else {
    nextDesc = {
      kind: 'grid-box-v1',
      materialId: desc.materialId,
      cutouts: allCuts.map(c => ({ min: [...c.min], max: [...c.max] })),
    };
  }

  return {
    coarse: { ...slabCoarse, bounds: curBounds, dependsOn: [...slabCoarse.dependsOn] },
    detail: { moduleId: slabDetail.moduleId, revision: slabDetail.revision, description: nextDesc },
    modified: true,
  };
}

function chooseUniqueModuleIds(existingIds: ReadonlySet<string>, count: number): string[] {
  const ids: string[] = [];
  let seq = 1;
  while (ids.length < count) {
    const candidate = `stair-step-${seq++}`;
    if (!existingIds.has(candidate)) ids.push(candidate);
  }
  return ids;
}

/**
 * Deterministic bounded repair for multi-storey structures whose stairs violate
 * capsule traversal constraints (riser > 0.25 m, tread < 0.50 m, clear width < 0.75 m,
 * headroom < 1.25 m, or closed stairwell).
 *
 * Non-stair structures and already-valid stair structures are returned untouched (`repaired: false`).
 */
export function repairStairTraversalBounded(
  plan: LggPlan,
  modules: readonly LggModule[],
): StairRepairResult {
  const initial = validateStairTraversal(plan, modules);
  if (!initial.hasStairs || initial.ok) {
    return { ok: true, repaired: false, plan, modules, report: initial, repairedModuleIds: [] };
  }
  if (initial.lowerFloorY === null || initial.upperFloorY === null) {
    return { ok: false, report: initial };
  }

  const { lowerFloorY, upperFloorY } = initial;
  const stairMods = classifyStairModules(plan, lowerFloorY, upperFloorY);
  if (stairMods.length === 0) return { ok: false, report: initial };

  const stairIdSet = new Set(stairMods.map(m => m.moduleId));
  const detailMap = new Map(modules.map(m => [m.moduleId, m]));
  const upperSlabMods = plan.modules.filter(
    m => !stairIdSet.has(m.moduleId) &&
      m.bounds.max[1] === upperFloorY &&
      (m.bounds.max[1] - m.bounds.min[1]) <= 2 &&
      (m.bounds.max[0] - m.bounds.min[0]) * (m.bounds.max[2] - m.bounds.min[2]) >= 9,
  );
  if (upperSlabMods.length === 0) return { ok: false, report: initial };
  const upperSlabIdSet = new Set(upperSlabMods.map(m => m.moduleId));

  // Fast path: if all risers/treads/widths are already valid and ONLY headroom/stairwell is blocked,
  // carve the stairwell out of the blocking upper floor slabs while keeping all authored stair modules.
  const onlyHeadroomBlocked = initial.issues.every(
    i => i.code === 'HEADROOM_BLOCKED' || i.code === 'UPPER_FLOOR_UNREACHABLE',
  );
  if (onlyHeadroomBlocked) {
    const ySlabBottom = Math.min(...upperSlabMods.map(m => m.bounds.min[1]));
    const openings: Aabb[] = [];
    for (const stair of stairMods) {
      if (ySlabBottom - stair.bounds.max[1] <= MIN_STAIR_HEADROOM_CELLS) {
        openings.push({
          min: [stair.bounds.min[0], ySlabBottom, stair.bounds.min[2]],
          max: [stair.bounds.max[0], upperFloorY, stair.bounds.max[2]],
        });
      }
    }
    if (openings.length > 0) {
      const nextCoarse: LggPlan['modules'][number][] = [];
      const nextDetails: LggModule[] = [];
      const removedIds = new Set<string>();
      const modifiedIds: string[] = [];
      let failed = false;
      for (const mod of plan.modules) {
        const det = detailMap.get(mod.moduleId)!;
        if (!upperSlabIdSet.has(mod.moduleId)) {
          nextCoarse.push({ ...mod, dependsOn: [...mod.dependsOn] });
          nextDetails.push(det);
          continue;
        }
        const carved = carveStairwellFromSlab(mod, det, openings);
        if (carved === null) { failed = true; break; }
        if (carved === 'removed') { removedIds.add(mod.moduleId); modifiedIds.push(mod.moduleId); continue; }
        nextCoarse.push(carved.coarse);
        nextDetails.push(carved.detail);
        if (carved.modified) modifiedIds.push(mod.moduleId);
      }
      if (!failed && modifiedIds.length > 0 && nextCoarse.length > 0) {
        const cleanedCoarse = nextCoarse.map(m => ({
          ...m,
          dependsOn: m.dependsOn.filter(dep => !removedIds.has(dep)),
        }));
        const candidatePlan: LggPlan = { ...plan, modules: cleanedCoarse };
        const verified = validateStairTraversal(candidatePlan, nextDetails);
        if (verified.ok) {
          return {
            ok: true,
            repaired: true,
            plan: candidatePlan,
            modules: nextDetails,
            report: verified,
            repairedModuleIds: Object.freeze(modifiedIds),
          };
        }
      }
    }
  }

  // General bounded stair synthesis path.
  const cavity = findInteriorCavity(plan, lowerFloorY, upperFloorY, upperSlabMods, stairMods);
  if (!cavity) return { ok: false, report: initial };

  const sortedOldStairs = [...stairMods].sort((a, b) => a.bounds.max[1] - b.bounds.max[1]);
  const lowestOld = sortedOldStairs[0]!;
  const preferredStart: readonly [number, number] = [
    (lowestOld.bounds.min[0] + lowestOld.bounds.max[0]) / 2,
    (lowestOld.bounds.min[2] + lowestOld.bounds.max[2]) / 2,
  ];
  const stairMaterial = (() => {
    const desc = detailMap.get(lowestOld.moduleId)?.description;
    return typeof desc?.materialId === 'string' ? desc.materialId : 'wood';
  })();
  const doorwayBuffers = findDoorwayBuffers(
    plan, modules, lowerFloorY, cavity.ixMin, cavity.ixMax, cavity.izMin, cavity.izMax,
  );
  const routes = generateRouteCandidates(
    cavity.ixMin, cavity.ixMax, cavity.izMin, cavity.izMax,
    lowerFloorY, upperFloorY, preferredStart, doorwayBuffers,
  );

  // Pick a base foundation dependency (lowest module touching lowerFloorY) so dependencies remain valid and acyclic.
  const baseDeps = lowestOld.dependsOn.filter(dep => !stairIdSet.has(dep));
  const keptCoarseBase = plan.modules.filter(m => !stairIdSet.has(m.moduleId));
  const keptIdSet = new Set(keptCoarseBase.map(m => m.moduleId));

  for (const route of routes) {
    if (keptCoarseBase.length + route.treads.length > MAX_MODULES) continue;

    // Build stairwell openings above treads that need headroom clearance through the upper floor slab.
    const openings: Aabb[] = [];
    for (const tread of route.treads) {
      if (cavity.ySlabBottom - tread.topY <= MIN_STAIR_HEADROOM_CELLS) {
        openings.push({
          min: [tread.bounds.min[0], cavity.ySlabBottom, tread.bounds.min[2]],
          max: [tread.bounds.max[0], upperFloorY, tread.bounds.max[2]],
        });
      }
    }

    const nextCoarse: LggPlan['modules'][number][] = [];
    const nextDetails: LggModule[] = [];
    const removedSlabs = new Set<string>();
    const modifiedIds: string[] = [];
    let slabFailed = false;

    for (const mod of keptCoarseBase) {
      const det = detailMap.get(mod.moduleId)!;
      if (!upperSlabIdSet.has(mod.moduleId)) {
        nextCoarse.push({ ...mod, dependsOn: [...mod.dependsOn] });
        nextDetails.push(det);
        continue;
      }
      const carved = carveStairwellFromSlab(mod, det, openings);
      if (carved === null) { slabFailed = true; break; }
      if (carved === 'removed') { removedSlabs.add(mod.moduleId); modifiedIds.push(mod.moduleId); continue; }
      nextCoarse.push(carved.coarse);
      nextDetails.push(carved.detail);
      if (carved.modified) modifiedIds.push(mod.moduleId);
    }
    if (slabFailed) continue;

    // Synthesize tread modules.
    const newIds = chooseUniqueModuleIds(keptIdSet, route.treads.length);
    const treadCoarse: LggPlan['modules'][number][] = [];
    const treadDetails: LggModule[] = [];
    for (let i = 0; i < route.treads.length; i++) {
      const moduleId = newIds[i]!;
      const tread = route.treads[i]!;
      const dependsOn = i === 0 ? baseDeps.filter(d => !removedSlabs.has(d)) : [newIds[i - 1]!];
      treadCoarse.push({ moduleId, bounds: tread.bounds, dependsOn });
      treadDetails.push({
        moduleId,
        revision: 1,
        description: { kind: 'grid-box-v1', materialId: stairMaterial },
      });
      modifiedIds.push(moduleId);
    }

    // Rewire any kept module that depended on an old stair module to depend on the last synthesized tread.
    const lastNewId = newIds[newIds.length - 1]!;
    const finalCoarse = [
      ...nextCoarse.map(m => {
        const deps = new Set<string>();
        for (const dep of m.dependsOn) {
          if (removedSlabs.has(dep)) continue;
          if (stairIdSet.has(dep)) deps.add(lastNewId);
          else deps.add(dep);
        }
        return { ...m, dependsOn: [...deps] };
      }),
      ...treadCoarse,
    ];
    const finalDetails = [...nextDetails, ...treadDetails];

    // Check that new treads don't overlap any kept non-stair module.
    const keptPieces: Aabb[] = [];
    for (let i = 0; i < nextCoarse.length; i++) {
      const pieces = moduleSolidPieces(nextCoarse[i]!.bounds, nextDetails[i]);
      if (!pieces) { slabFailed = true; break; }
      keptPieces.push(...pieces);
    }
    if (slabFailed) continue;
    const hasTreadOverlap = route.treads.some(t => keptPieces.some(p => intersectBox(t.bounds, p) !== null));
    if (hasTreadOverlap) continue;

    const candidatePlan: LggPlan = { ...plan, modules: finalCoarse };
    const verified = validateStairTraversal(candidatePlan, finalDetails);
    if (verified.ok) {
      return {
        ok: true,
        repaired: true,
        plan: candidatePlan,
        modules: finalDetails,
        report: verified,
        repairedModuleIds: Object.freeze(modifiedIds),
      };
    }
  }

  return { ok: false, report: initial };
}
