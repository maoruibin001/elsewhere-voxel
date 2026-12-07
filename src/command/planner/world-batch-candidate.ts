import type {
  ModelEditContext, ModelStructureMotionMode, ModelStructureResult, ModelWindToward,
  ModelWorldBatchOp, ModelWorldBatchPatchDestination, ModelWorldBatchRecolor,
} from '../../contracts/services/planner.ts';
import { isRecord } from './json.ts';

const maxBatchOperations = 6;
const bindRefPattern = /^\$[A-Za-z][A-Za-z0-9_-]{0,31}$/u;
const allowedMobilities = new Set(['static', 'pushable', 'flying'] as const);
const allowedMotionModes = new Set<ModelStructureMotionMode>(['static', 'walk', 'trot', 'orbit', 'figure8']);
const allowedWaterPlacements = new Set(['top', 'center', 'player-feet'] as const);
const allowedEnvPresets = new Set(['day', 'dusk', 'night', 'fog'] as const);
const allowedWindToward = new Set<ModelWindToward>(['east', 'south', 'west', 'north']);

function readOptionalNumber(value: unknown, min: number, max: number): number | undefined | null {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) return null;
  return value;
}

function readPatchDestination(
  value: unknown,
  editContext: ModelEditContext | undefined,
): ModelWorldBatchPatchDestination | undefined | null {
  if (value === undefined || value === null) return undefined;
  if (!isRecord(value)) return null;
  if (value.kind === 'absolute' && Object.keys(value).length === 2) {
    const pos = value.positionMeters;
    if (!Array.isArray(pos) || pos.length !== 3) return null;
    const [x, y, z] = pos;
    if (typeof x !== 'number' || typeof y !== 'number' || typeof z !== 'number' ||
        !Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return null;
    return { kind: 'absolute', positionMeters: [x, y, z] };
  }
  if (value.kind === 'player-relative' && Object.keys(value).length === 3) {
    const { forwardMeters, rightMeters } = value;
    if (typeof forwardMeters !== 'number' || !Number.isFinite(forwardMeters) || Math.abs(forwardMeters) > 48 ||
        typeof rightMeters !== 'number' || !Number.isFinite(rightMeters) || Math.abs(rightMeters) > 48) return null;
    return { kind: 'player-relative', forwardMeters, rightMeters };
  }
  if (value.kind === 'view-relative' && Object.keys(value).length === 4) {
    const { anchorRef, side, offsetMeters } = value;
    if (!editContext || typeof anchorRef !== 'string' || !editContext.anchors.some(entry => entry.ref === anchorRef) ||
        (side !== 'left' && side !== 'right') || typeof offsetMeters !== 'number' || !Number.isFinite(offsetMeters) ||
        offsetMeters <= 0 || offsetMeters > 48) return null;
    return { kind: 'view-relative', anchorRef, side, offsetMeters };
  }
  return null;
}

function readRecolor(
  value: unknown,
  allowedMaterials: ReadonlySet<string>,
): ModelWorldBatchRecolor | undefined | null {
  if (value === undefined || value === null) return undefined;
  if (!isRecord(value)) return null;
  const keys = Object.keys(value);
  if (keys.some(key => key !== 'fromMaterialId' && key !== 'toMaterialId')) return null;
  if (typeof value.toMaterialId !== 'string' || !allowedMaterials.has(value.toMaterialId)) return null;
  if (value.fromMaterialId !== undefined && value.fromMaterialId !== null) {
    if (typeof value.fromMaterialId !== 'string') return null;
    const from = value.fromMaterialId.trim();
    if (!from || (from !== '*' && !allowedMaterials.has(from))) return null;
    return { fromMaterialId: from, toMaterialId: value.toMaterialId };
  }
  return { toMaterialId: value.toMaterialId };
}

export function readModelWorldBatch(
  value: unknown,
  editContext: ModelEditContext | undefined,
  allowedMaterials: ReadonlySet<string>,
  parseStructure: (raw: unknown) => ModelStructureResult | undefined,
): readonly ModelWorldBatchOp[] | undefined {
  if (!Array.isArray(value) || value.length === 0 || value.length > maxBatchOperations) return undefined;
  const knownObjects = new Set((editContext?.objects ?? []).map(entry => entry.ref));
  const boundRefs = new Set<string>();
  const ops: ModelWorldBatchOp[] = [];

  for (const raw of value) {
    if (!isRecord(raw) || typeof raw.op !== 'string') return undefined;

    if (raw.op === 'spawn') {
      const keys = Object.keys(raw);
      if (keys.some(k => k !== 'op' && k !== 'bindRef' && k !== 'structure')) return undefined;
      let bindRef: string | undefined;
      if (raw.bindRef !== undefined && raw.bindRef !== null) {
        if (typeof raw.bindRef !== 'string' || !bindRefPattern.test(raw.bindRef) || boundRefs.has(raw.bindRef)) return undefined;
        bindRef = raw.bindRef;
        boundRefs.add(bindRef);
      }
      const structure = parseStructure(raw.structure);
      if (!structure) return undefined;
      ops.push({ op: 'spawn', ...(bindRef ? { bindRef } : {}), structure });
      continue;
    }

    if (raw.op === 'patch') {
      const allowedKeys = new Set([
        'op', 'objectRef', 'mobility', 'motion', 'snapToGround', 'altitudeMeters',
        'quarterTurns', 'destination', 'scaleFactor', 'recolor', 'rename',
      ]);
      if (Object.keys(raw).some(k => !allowedKeys.has(k))) return undefined;
      if (typeof raw.objectRef !== 'string' || (!knownObjects.has(raw.objectRef) && !boundRefs.has(raw.objectRef))) {
        return undefined;
      }
      const mobility = raw.mobility === undefined || raw.mobility === null ? undefined
        : (typeof raw.mobility === 'string' && allowedMobilities.has(raw.mobility as 'static' | 'pushable' | 'flying')
            ? raw.mobility as 'static' | 'pushable' | 'flying' : null);
      if (mobility === null) return undefined;

      const motion = raw.motion === undefined || raw.motion === null ? undefined
        : (typeof raw.motion === 'string' && allowedMotionModes.has(raw.motion as ModelStructureMotionMode)
            ? raw.motion as ModelStructureMotionMode : null);
      if (motion === null) return undefined;

      const snapToGround = raw.snapToGround === undefined || raw.snapToGround === null ? undefined
        : (typeof raw.snapToGround === 'boolean' ? raw.snapToGround : null);
      if (snapToGround === null) return undefined;

      const altitudeMeters = readOptionalNumber(raw.altitudeMeters, 0, 24);
      if (altitudeMeters === null) return undefined;

      const quarterTurns = raw.quarterTurns === undefined || raw.quarterTurns === null ? undefined
        : (raw.quarterTurns === -1 || raw.quarterTurns === 0 || raw.quarterTurns === 1 ? raw.quarterTurns : null);
      if (quarterTurns === null) return undefined;

      const destination = readPatchDestination(raw.destination, editContext);
      if (destination === null) return undefined;

      const scaleFactor = readOptionalNumber(raw.scaleFactor, 0.25, 4);
      if (scaleFactor === null) return undefined;

      const recolor = readRecolor(raw.recolor, allowedMaterials);
      if (recolor === null) return undefined;

      let rename: string | undefined;
      if (raw.rename !== undefined && raw.rename !== null) {
        if (typeof raw.rename !== 'string') return undefined;
        const trimmed = raw.rename.trim();
        if (!trimmed || trimmed.length > 80) return undefined;
        rename = trimmed;
      }

      if (mobility === undefined && motion === undefined && snapToGround === undefined &&
          altitudeMeters === undefined && (quarterTurns === undefined || quarterTurns === 0) &&
          destination === undefined && scaleFactor === undefined && recolor === undefined &&
          rename === undefined) {
        return undefined;
      }

      ops.push({
        op: 'patch',
        objectRef: raw.objectRef,
        ...(mobility !== undefined ? { mobility } : {}),
        ...(motion !== undefined ? { motion } : {}),
        ...(snapToGround !== undefined ? { snapToGround } : {}),
        ...(altitudeMeters !== undefined ? { altitudeMeters } : {}),
        ...(quarterTurns !== undefined ? { quarterTurns } : {}),
        ...(destination !== undefined ? { destination } : {}),
        ...(scaleFactor !== undefined ? { scaleFactor } : {}),
        ...(recolor !== undefined ? { recolor } : {}),
        ...(rename !== undefined ? { rename } : {}),
      });
      continue;
    }

    if (raw.op === 'delete') {
      if (Object.keys(raw).some(k => k !== 'op' && k !== 'objectRef')) return undefined;
      if (typeof raw.objectRef !== 'string' || (!knownObjects.has(raw.objectRef) && !boundRefs.has(raw.objectRef))) {
        return undefined;
      }
      ops.push({ op: 'delete', objectRef: raw.objectRef });
      continue;
    }

    if (raw.op === 'water') {
      const allowedKeys = new Set(['op', 'mode', 'targetRef', 'placement', 'depthMeters', 'inletMetersPerSecond']);
      if (Object.keys(raw).some(k => !allowedKeys.has(k))) return undefined;
      if (raw.mode !== 'place' && raw.mode !== 'remove') return undefined;
      let targetRef: string | undefined;
      if (raw.targetRef !== undefined && raw.targetRef !== null) {
        if (typeof raw.targetRef !== 'string' || (!knownObjects.has(raw.targetRef) && !boundRefs.has(raw.targetRef))) {
          return undefined;
        }
        targetRef = raw.targetRef;
      }
      const placement = raw.placement === undefined || raw.placement === null ? undefined
        : (typeof raw.placement === 'string' && allowedWaterPlacements.has(raw.placement as 'top' | 'center' | 'player-feet')
            ? raw.placement as 'top' | 'center' | 'player-feet' : null);
      if (placement === null) return undefined;
      const depthMeters = readOptionalNumber(raw.depthMeters, 0.05, 2.0);
      if (depthMeters === null) return undefined;
      const inletMetersPerSecond = readOptionalNumber(raw.inletMetersPerSecond, 0.1, 3.0);
      if (inletMetersPerSecond === null) return undefined;
      ops.push({
        op: 'water',
        mode: raw.mode,
        ...(targetRef ? { targetRef } : {}),
        ...(placement ? { placement } : {}),
        ...(depthMeters !== undefined ? { depthMeters } : {}),
        ...(inletMetersPerSecond !== undefined ? { inletMetersPerSecond } : {}),
      });
      continue;
    }

    if (raw.op === 'environment') {
      const allowedKeys = new Set(['op', 'preset', 'rain', 'windToward']);
      if (Object.keys(raw).some(k => !allowedKeys.has(k))) return undefined;
      const preset = raw.preset === undefined || raw.preset === null ? undefined
        : (typeof raw.preset === 'string' && allowedEnvPresets.has(raw.preset as 'day' | 'dusk' | 'night' | 'fog')
            ? raw.preset as 'day' | 'dusk' | 'night' | 'fog' : null);
      if (preset === null) return undefined;
      const rain = raw.rain === undefined || raw.rain === null ? undefined
        : (raw.rain === 'start' || raw.rain === 'stop' ? raw.rain : null);
      if (rain === null) return undefined;
      const windToward = raw.windToward === undefined || raw.windToward === null ? undefined
        : (typeof raw.windToward === 'string' && allowedWindToward.has(raw.windToward as ModelWindToward)
            ? raw.windToward as ModelWindToward : null);
      if (windToward === null) return undefined;
      if (preset === undefined && rain === undefined && windToward === undefined) return undefined;
      ops.push({
        op: 'environment',
        ...(preset !== undefined ? { preset } : {}),
        ...(rain !== undefined ? { rain } : {}),
        ...(windToward !== undefined ? { windToward } : {}),
      });
      continue;
    }

    return undefined;
  }

  return ops;
}
