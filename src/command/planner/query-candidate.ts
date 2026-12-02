import type { ModelEntityQuery } from '../../contracts/services/planner.ts';
import { isRecord } from './json.ts';

const queryFields = new Set(['filters', 'order', 'limit']);
const filterFields = new Set(['name', 'role', 'area', 'source']);
const roleLabel = /^\p{L}[\p{L}\p{M}\p{N}]*(?:[ _-][\p{L}\p{M}\p{N}]+)*$/u;
const scopedIdentifier = /^(?:(?:house|structure)-\d+|(?:level|slot|world):\S+|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/iu;
const unsafeCodepoints = /[\p{Cc}\p{Cf}\p{Cs}]/u;

function semanticLabel(value: unknown, role = false): string | undefined {
  if (typeof value !== 'string' || value.length > 128 || unsafeCodepoints.test(value)) return undefined;
  const trimmed = value.trim();
  if (!trimmed || scopedIdentifier.test(trimmed) || (role && !roleLabel.test(trimmed.normalize('NFKC')))) return undefined;
  return trimmed;
}

function hasFields(value: Record<string, unknown>, fields: ReadonlySet<string>, wire: boolean) {
  const keys = Object.keys(value);
  return (!wire || keys.length === fields.size) && keys.every(key => fields.has(key));
}

/** The model wire uses required nullable values. The public result uses optional values. */
export function readModelEntityQuery(value: unknown, wire = false): ModelEntityQuery | undefined {
  if (!isRecord(value) || !hasFields(value, queryFields, wire)) return undefined;
  const absent = (field: unknown) => field === (wire ? null : undefined);
  const { filters, order, limit } = value;
  if (!absent(order) && order !== 'id' && order !== 'distance') return undefined;
  if (!absent(limit) && (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > 256)) return undefined;
  let cleanFilters: ModelEntityQuery['filters'];
  if (!absent(filters)) {
    if (!isRecord(filters) || !hasFields(filters, filterFields, wire)) return undefined;
    const name = semanticLabel(filters.name);
    const role = semanticLabel(filters.role, true);
    const area = semanticLabel(filters.area);
    const source = filters.source === 'house' || filters.source === 'structure' ? filters.source : undefined;
    if ((!absent(filters.name) && !name) || (!absent(filters.role) && !role) ||
        (!absent(filters.area) && !area) || (!absent(filters.source) && !source)) return undefined;
    if (name || role || area || source) {
      cleanFilters = { ...(name && { name }), ...(role && { role }), ...(area && { area }), ...(source && { source }) };
    }
  }
  return { ...(cleanFilters && { filters: cleanFilters }), ...((order === 'distance' || order === 'id') && { order }),
    ...(typeof limit === 'number' && { limit }) };
}
