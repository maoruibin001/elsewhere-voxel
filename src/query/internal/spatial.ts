import type { Aabb, Vec3 } from '../../contracts/world.ts';
import type { WorldEntityRow } from '../../contracts/services/world-entities.ts';

const binMetres = 8;
const maxEntityBins = 64;
const maxQueryBins = 512;

function bins(bounds: Aabb, limit: number) {
  const min = bounds.min.map(value => Math.floor(value / binMetres));
  const max = bounds.max.map(value => Math.floor(value / binMetres));
  if (![...min, ...max].every(Number.isSafeInteger)) return undefined;
  const count = (max[0] - min[0] + 1) * (max[1] - min[1] + 1) * (max[2] - min[2] + 1);
  return count <= limit ? { min, max } : undefined;
}

function visitBins(range: NonNullable<ReturnType<typeof bins>>, visit: (key: string) => void) {
  const { min, max } = range;
  for (let x = min[0]; x <= max[0]; x++) {
    for (let y = min[1]; y <= max[1]; y++) {
      for (let z = min[2]; z <= max[2]; z++) visit(`${x},${y},${z}`);
    }
  }
}

export function spatialIndex(rows: readonly WorldEntityRow[]) {
  const cells = new Map<string, WorldEntityRow[]>();
  const large: WorldEntityRow[] = [];
  for (const row of rows) {
    if (!row.bounds) continue;
    const range = bins(row.bounds, maxEntityBins);
    if (!range) { large.push(row); continue; }
    visitBins(range, key => {
      const occupants = cells.get(key);
      if (occupants) occupants.push(row);
      else cells.set(key, [row]);
    });
  }
  return (box: Aabb): ReadonlySet<WorldEntityRow> | undefined => {
    const range = bins(box, maxQueryBins);
    if (!range) return undefined;
    const found = new Set(large);
    visitBins(range, key => {
      const occupants = cells.get(key);
      if (occupants) for (const row of occupants) found.add(row);
    });
    return found;
  };
}

export function overlaps(left: Aabb, right: Aabb): boolean {
  return left.min[0] <= right.max[0] && left.max[0] >= right.min[0] &&
    left.min[1] <= right.max[1] && left.max[1] >= right.min[1] &&
    left.min[2] <= right.max[2] && left.max[2] >= right.min[2];
}

export function distanceToBounds(origin: Vec3, { min, max }: Aabb): number {
  return Math.hypot(Math.max(0, min[0] - origin[0], origin[0] - max[0]),
    Math.max(0, min[1] - origin[1], origin[1] - max[1]), Math.max(0, min[2] - origin[2], origin[2] - max[2]));
}

export function distanceToEntity(origin: Vec3, entity: WorldEntityRow): number | null {
  const center = entity.origin ?? (entity.bounds ? [
    entity.bounds.min[0] / 2 + entity.bounds.max[0] / 2,
    entity.bounds.min[1] / 2 + entity.bounds.max[1] / 2,
    entity.bounds.min[2] / 2 + entity.bounds.max[2] / 2,
  ] as const : null);
  if (!center) return null;
  const distance = Math.hypot(center[0] - origin[0], center[1] - origin[1], center[2] - origin[2]);
  return Number.isFinite(distance) ? distance : null;
}
