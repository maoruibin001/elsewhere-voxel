import type {
  BrowserWorldState, DynamicPropsArchive, StoredDynamicPropPose,
} from '../contracts/services/world.ts';
import { isStructureRevision } from './stored-structure-data.ts';

const maxDynamicProps = 128;
const safeId = /^structure-[1-9][0-9]*(?:-(?:[2-9]|[1-9][0-9]+))?$/u;
const maxCoord = 10_000;

function isPlainRecord(value: unknown, required: readonly string[]): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' ||
      (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)) {
    return false;
  }
  return required.every(key => Object.hasOwn(value, key)) && Reflect.ownKeys(value).every(key => {
    if (typeof key !== 'string' || !required.includes(key)) return false;
    const desc = Object.getOwnPropertyDescriptor(value, key);
    return desc?.enumerable === true && 'value' in desc && desc.value !== undefined;
  });
}

function isStrictArray(value: unknown, maxLength: number): value is unknown[] {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype ||
      value.length > maxLength || Reflect.ownKeys(value).length !== value.length + 1) {
    return false;
  }
  for (let i = 0; i < value.length; i++) {
    const desc = Object.getOwnPropertyDescriptor(value, i);
    if (desc?.enumerable !== true || !('value' in desc)) return false;
  }
  return true;
}

function finiteInRange(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
}

function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function normalizePosition(value: unknown): [number, number, number] | null {
  if (!isStrictArray(value, 3) || value.length !== 3) return null;
  const [x, y, z] = value;
  if (!finiteInRange(x, -maxCoord, maxCoord) || !finiteInRange(y, -maxCoord, maxCoord) || !finiteInRange(z, -maxCoord, maxCoord)) {
    return null;
  }
  return [x || 0, y || 0, z || 0];
}

function normalizeRotation(value: unknown): [number, number, number, number] | null {
  if (!isStrictArray(value, 4) || value.length !== 4) return null;
  const [x, y, z, w] = value;
  if (!finiteInRange(x, -1.01, 1.01) || !finiteInRange(y, -1.01, 1.01) ||
      !finiteInRange(z, -1.01, 1.01) || !finiteInRange(w, -1.01, 1.01)) {
    return null;
  }
  const len = Math.hypot(x, y, z, w);
  if (!(len > 0.95 && len < 1.05)) return null;
  return [(x / len) || 0, (y / len) || 0, (z / len) || 0, (w / len) || 0];
}

function activePushableOpsMap(state: BrowserWorldState): Map<string, string> {
  const map = new Map<string, string>();
  for (const entry of state.structureState?.structures ?? []) {
    if (entry.mobility === 'pushable') {
      map.set(entry.id, JSON.stringify(entry.ops));
    }
  }
  return map;
}

/**
 * Validates and normalizes a settled dynamic-prop pose archive.
 * When `state` is provided, verifies `worldRevision === state.revision` and that every
 * entry matches an active `pushable` structure with identical `id` and `opsKey`.
 */
export function normalizeStoredDynamicPropsArchive(
  value: unknown,
  state?: BrowserWorldState,
): DynamicPropsArchive | null {
  if (!isPlainRecord(value, ['schemaVersion', 'worldRevision', 'props']) ||
      value.schemaVersion !== 1 || !isStructureRevision(value.worldRevision) ||
      !isStrictArray(value.props, maxDynamicProps)) {
    return null;
  }
  if (state && value.worldRevision !== state.revision) return null;

  const activeOps = state ? activePushableOpsMap(state) : undefined;
  const props: StoredDynamicPropPose[] = [];
  let previousId = '';
  for (const row of value.props) {
    if (!isPlainRecord(row, ['id', 'opsKey', 'position', 'rotation'])) return null;
    if (typeof row.id !== 'string' || !safeId.test(row.id) || compareStrings(previousId, row.id) >= 0) return null;
    if (typeof row.opsKey !== 'string' || row.opsKey.length === 0 || row.opsKey.length > 65_536) return null;
    const position = normalizePosition(row.position);
    const rotation = normalizeRotation(row.rotation);
    if (!position || !rotation) return null;
    if (activeOps) {
      const expectedOpsKey = activeOps.get(row.id);
      if (expectedOpsKey === undefined || expectedOpsKey !== row.opsKey) return null;
    }
    previousId = row.id;
    props.push({ id: row.id as StoredDynamicPropPose['id'], opsKey: row.opsKey, position, rotation });
  }
  return { schemaVersion: 1, worldRevision: value.worldRevision, props };
}

/**
 * Carries forward settled poses for pushable props whose `id` and `ops` remain unchanged
 * across a normal world revision commit, while dropping props that were deleted, undone, or edited.
 */
export function carryForwardDynamicPropsArchive(
  previous: DynamicPropsArchive | undefined,
  nextState: BrowserWorldState,
): DynamicPropsArchive | undefined {
  if (!previous) return undefined;
  const activeOps = activePushableOpsMap(nextState);
  if (activeOps.size === 0) return undefined;
  const kept: StoredDynamicPropPose[] = [];
  for (const entry of previous.props) {
    if (activeOps.get(entry.id) === entry.opsKey) {
      kept.push({
        id: entry.id,
        opsKey: entry.opsKey,
        position: [entry.position[0], entry.position[1], entry.position[2]],
        rotation: [entry.rotation[0], entry.rotation[1], entry.rotation[2], entry.rotation[3]],
      });
    }
  }
  if (kept.length === 0) return undefined;
  return { schemaVersion: 1, worldRevision: nextState.revision, props: kept };
}
