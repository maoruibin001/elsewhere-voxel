import type {
  FireWeatherCompanionValidation, FireWeatherReplayCompanion,
} from '../../src/contracts/fire-weather-episode.ts';
import type { FireWeatherArchive } from '../../src/contracts/services/fire-weather.ts';

export interface ReplaySolverTickLog {
  readonly kernelTick: number;
  readonly solverActive: boolean;
  readonly solverLocalTick: number;
  readonly worldRevision: number;
  readonly ages: Readonly<Record<string, number>>;
}

/**
 * Validates and orchestrates `I-04` fire-weather replay companions:
 * 1. Advances kernel pre-roll strictly to `firstTick - 1` BEFORE installing `initialArchive`
 *    so pre-roll ticks never inflate recorded fire source ages.
 * 2. Applies checkpoint-restore and undo-restore boundary replacements at exact `admitTick`.
 * 3. Filters out `sampled: false` prepare frames from 30 fps dataset verification.
 */
export function verifyAndReplayFireWeatherCompanion(
  companion: FireWeatherReplayCompanion,
  options: {
    readonly expectedSlot: string;
    readonly expectedWorldLogSha256: string;
    readonly wetFieldActive?: boolean;
    readonly visibleInstanceIds?: ReadonlySet<number>;
  },
): FireWeatherCompanionValidation & {
  readonly timeline?: readonly ReplaySolverTickLog[];
  readonly sampledFrameIds?: readonly number[];
} {
  if (companion.schemaVersion !== 1 || !companion.candidateId || !companion.engineSha) {
    return { ok: false, code: 'INVALID_SCHEMA', message: 'Companion schemaVersion or candidate identity invalid' };
  }
  if (companion.slot !== options.expectedSlot) {
    return { ok: false, code: 'SLOT_MISMATCH', message: `Slot mismatch: ${companion.slot} !== ${options.expectedSlot}` };
  }
  if (companion.worldLogSha256 !== options.expectedWorldLogSha256) {
    return { ok: false, code: 'WORLD_LOG_MISMATCH', message: 'Authoritative world log SHA-256 mismatch' };
  }
  if (!Number.isInteger(companion.firstTick) || !Number.isInteger(companion.lastTick) ||
      companion.firstTick < 1 || companion.lastTick < companion.firstTick) {
    return { ok: false, code: 'TICK_WINDOW_INVALID', message: 'Invalid [firstTick, lastTick] window' };
  }
  if (options.wetFieldActive && (!companion.waterCompanionSha256 || companion.waterCompanionSha256.length !== 64)) {
    return { ok: false, code: 'MISSING_WATER_COMPANION', message: 'Wet-field fire interaction requires verified water companion' };
  }

  const knownInstances = new Set<number>();
  for (const entry of companion.surfaceRoster) {
    if (entry.instanceId <= 0 || knownInstances.has(entry.instanceId)) {
      return { ok: false, code: 'UNKNOWN_SURFACE_BINDING', message: `Duplicate or invalid surface binding ${entry.sourceId}` };
    }
    knownInstances.add(entry.instanceId);
  }
  if (options.visibleInstanceIds) {
    for (const visId of options.visibleInstanceIds) {
      if (!knownInstances.has(visId)) {
        return { ok: false, code: 'UNKNOWN_SURFACE_BINDING', message: `Visible surface instance ${visId} missing from roster` };
      }
    }
  }

  let prevFrame = -1;
  const sampledFrameIds: number[] = [];
  for (const r of companion.prepareReceipts) {
    if (prevFrame !== -1 && r.frameId !== prevFrame + 1) {
      return { ok: false, code: 'PREPARE_RECEIPT_GAP', message: `Gap between frame ${prevFrame} and ${r.frameId}` };
    }
    prevFrame = r.frameId;
    if (r.sampled) sampledFrameIds.push(r.frameId);
  }

  const restoreByTick = new Map<number, FireWeatherArchive | null>();
  let lastSeq = -1;
  let lastTick = companion.firstTick - 1;
  for (const b of companion.restores) {
    if (b.sequence <= lastSeq || b.admitTick < lastTick || b.admitTick > companion.lastTick) {
      return { ok: false, code: 'STALE_RESTORE', message: `Out-of-order boundary restore ${b.requestId}` };
    }
    if (b.archive !== null && b.archive.worldRevision !== b.worldRevision) {
      return { ok: false, code: 'STALE_RESTORE', message: `World revision mismatch on restore ${b.requestId}` };
    }
    restoreByTick.set(b.admitTick, b.archive);
    lastSeq = b.sequence;
    lastTick = b.admitTick;
  }

  // Pre-roll phase `1 .. firstTick - 1` keeps solver unmounted so initialArchive ages are untouched
  let active = companion.initialArchive !== null;
  let solverLocalTick = companion.initialArchive?.localTick ?? 0;
  let worldRevision = companion.initialArchive?.worldRevision ?? 0;
  let ageMap = new Map<string, number>(
    (companion.initialArchive?.ages ?? []).map(({ id, ageTicks }) => [id, ageTicks]),
  );

  const timeline: ReplaySolverTickLog[] = [];
  for (let tick = companion.firstTick; tick <= companion.lastTick; tick++) {
    if (active) {
      solverLocalTick++;
      for (const [id, age] of ageMap) ageMap.set(id, age + 1);
    }
    // Admit-phase boundary restore replaces solver state at the end of `admitTick`
    if (restoreByTick.has(tick)) {
      const replacement = restoreByTick.get(tick)!;
      if (replacement === null) {
        active = false;
        solverLocalTick = 0;
        ageMap = new Map();
      } else {
        active = true;
        solverLocalTick = replacement.localTick;
        worldRevision = replacement.worldRevision;
        ageMap = new Map(replacement.ages.map(({ id, ageTicks }) => [id, ageTicks]));
      }
    }
    const agesRecord: Record<string, number> = {};
    for (const [k, v] of [...ageMap.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
      agesRecord[k] = v;
    }
    timeline.push({
      kernelTick: tick,
      solverActive: active,
      solverLocalTick,
      worldRevision,
      ages: agesRecord,
    });
  }

  return { ok: true, companion, timeline, sampledFrameIds };
}
