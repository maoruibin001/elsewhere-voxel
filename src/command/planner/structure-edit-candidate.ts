import type { ModelEditContext, ModelStructureEdit, ModelStructureEditDestination } from '../../contracts/services/planner.ts';
import { isRecord } from './json.ts';

const maxContextBytes = 3_000;
const maxReferencesPerKind = 32;
const referencePattern = /^[A-Za-z][A-Za-z0-9._:-]{0,63}$/u;
const encoder = new TextEncoder();

function readReferences(value: unknown): ModelEditContext['objects'] | undefined {
  if (!Array.isArray(value) || value.length > maxReferencesPerKind) return undefined;
  const entries: { ref: string; label: string }[] = [];
  const seen = new Set<string>();
  for (const entry of value) {
    if (!isRecord(entry) || Object.keys(entry).length !== 2 ||
        typeof entry.ref !== 'string' || !referencePattern.test(entry.ref) || seen.has(entry.ref) ||
        typeof entry.label !== 'string' || !entry.label.trim() || entry.label.length > 80) return undefined;
    seen.add(entry.ref);
    entries.push({ ref: entry.ref, label: entry.label });
  }
  return entries;
}

export function readModelEditContext(value: unknown): ModelEditContext | undefined {
  if (!isRecord(value) || Object.keys(value).length !== 2) return undefined;
  const objects = readReferences(value.objects);
  const anchors = readReferences(value.anchors);
  if (!objects || !anchors) return undefined;
  const context = { objects, anchors };
  return encoder.encode(JSON.stringify(context)).byteLength <= maxContextBytes ? context : undefined;
}

function readDestination(value: unknown, context: ModelEditContext): ModelStructureEditDestination | null | undefined {
  if (value === null) return null;
  if (!isRecord(value)) return undefined;
  if (value.kind === 'absolute' && Object.keys(value).length === 2) {
    const position = value.positionMeters;
    if (!Array.isArray(position) || position.length !== 3) return undefined;
    const [x, y, z] = position;
    if (typeof x !== 'number' || typeof y !== 'number' || typeof z !== 'number' ||
        !Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return undefined;
    return { kind: 'absolute', positionMeters: [x, y, z] };
  }
  if (value.kind !== 'view-relative' || Object.keys(value).length !== 4) return undefined;
  const { anchorRef, side, offsetMeters } = value;
  if (typeof anchorRef !== 'string' || !context.anchors.some(entry => entry.ref === anchorRef) ||
      (side !== 'left' && side !== 'right') || typeof offsetMeters !== 'number' || !Number.isFinite(offsetMeters) ||
      offsetMeters <= 0) return undefined;
  return { kind: 'view-relative', anchorRef, side, offsetMeters };
}

const allowedMotionModes = new Set(['static', 'walk', 'trot', 'orbit', 'figure8'] as const);

export function readModelStructureEdit(value: unknown, context: ModelEditContext | undefined): ModelStructureEdit | undefined {
  if (!context || !isRecord(value)) return undefined;
  const { objectRef, quarterTurns } = value;
  if (typeof objectRef !== 'string' || !context.objects.some(entry => entry.ref === objectRef)) return undefined;
  if (value.operation === 'delete' && Object.keys(value).length === 2) return { operation: 'delete', objectRef };
  if (value.operation === 'motion' && Object.keys(value).length === 3 &&
      typeof value.motion === 'string' && allowedMotionModes.has(value.motion as 'static' | 'walk' | 'trot' | 'orbit' | 'figure8')) {
    return { operation: 'motion', objectRef, motion: value.motion as 'static' | 'walk' | 'trot' | 'orbit' | 'figure8' };
  }
  if (value.operation !== 'pose' || Object.keys(value).length !== 4 ||
      (quarterTurns !== -1 && quarterTurns !== 0 && quarterTurns !== 1)) return undefined;
  const destination = readDestination(value.destination, context);
  if (destination === undefined || (destination === null && quarterTurns === 0)) return undefined;
  return { operation: 'pose', objectRef, quarterTurns, destination };
}
