import type { ModelWaterContext, ModelWaterIntent } from '../../contracts/services/planner.ts';
import { isRecord } from './json.ts';

const refPattern = /^w(?:[1-9]|[12]\d|3[0-2])$/u;
const rawSourcePattern = /\bwater-[A-Za-z0-9_.-]+/iu;
const unsafeLabel = /[\p{Cc}\p{Cf}\p{Cs}]/u;

function knownFields(value: Record<string, unknown>, fields: readonly string[]) {
  return Object.keys(value).every(key => fields.includes(key));
}

export function readModelWaterContext(value: unknown): ModelWaterContext | undefined {
  if (!isRecord(value) || !knownFields(value, ['sources']) || !Array.isArray(value.sources) || value.sources.length > 32) return undefined;
  const sources: ModelWaterContext['sources'][number][] = [];
  const seen = new Set<string>();
  for (const item of value.sources) {
    if (!isRecord(item) || !knownFields(item, ['ref', 'label']) || typeof item.ref !== 'string' || !refPattern.test(item.ref) ||
        seen.has(item.ref) || typeof item.label !== 'string' || !item.label.trim() || item.label.length > 80 ||
        unsafeLabel.test(item.label) || rawSourcePattern.test(item.label.normalize('NFKC'))) return undefined;
    seen.add(item.ref);
    sources.push({ ref: item.ref, label: item.label.trim() });
  }
  return { sources };
}

function validAmount(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
}

/** The provider uses nullable properties while the host result omits absent rates and moveHere. */
export function readModelWaterIntent(value: unknown, context: ModelWaterContext, wire = false): ModelWaterIntent | undefined {
  if (!isRecord(value)) return undefined;
  const { kind, sourceRef, depthMeters, inletMetersPerSecond, moveHere } = value;
  const place = kind === 'place-here';
  const update = kind === 'update';
  if (!place && !update && kind !== 'remove') return undefined;
  if (!place && (typeof sourceRef !== 'string' || !context.sources.some(source => source.ref === sourceRef))) return undefined;
  if (kind === 'remove') return knownFields(value, ['kind', 'sourceRef']) && typeof sourceRef === 'string' ? { kind, sourceRef } : undefined;

  const allowed = place ? ['kind', 'depthMeters', 'inletMetersPerSecond'] :
    ['kind', 'sourceRef', 'moveHere', 'depthMeters', 'inletMetersPerSecond'];
  if (!knownFields(value, allowed) || (wire && Object.keys(value).length !== allowed.length)) return undefined;
  const absent = wire ? null : undefined;
  if ((depthMeters !== absent && !validAmount(depthMeters, 0.05, 2)) ||
      (inletMetersPerSecond !== absent && !validAmount(inletMetersPerSecond, 0.1, 3))) return undefined;
  const rates = { ...(typeof depthMeters === 'number' && { depthMeters }),
    ...(typeof inletMetersPerSecond === 'number' && { inletMetersPerSecond }) };
  if (place) return { kind, ...rates };
  if (typeof sourceRef !== 'string' || (moveHere !== absent && moveHere !== true) ||
      (moveHere !== true && depthMeters === absent && inletMetersPerSecond === absent)) return undefined;
  return { kind, sourceRef, ...(moveHere === true && { moveHere }), ...rates };
}
