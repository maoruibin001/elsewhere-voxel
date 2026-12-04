import type {
  FireWeatherCompanionValidation, FireWeatherReplayCompanion,
} from '../../contracts/fire-weather-episode.ts';

export interface CompanionExpectedBinding {
  readonly slot: string;
  readonly worldLogSha256: string;
  readonly requiresWetField?: boolean;
}

/** Deterministic validator for sparse `I-04` fire-weather replay companions. */
export function validateFireWeatherCompanion(
  companion: FireWeatherReplayCompanion,
  expected: CompanionExpectedBinding,
): FireWeatherCompanionValidation {
  if (companion.schemaVersion !== 1 || !companion.candidateId || !companion.engineSha || !companion.worldId) {
    return { ok: false, code: 'INVALID_SCHEMA', message: 'Invalid fire-weather companion schema or identity' };
  }
  if (companion.slot !== expected.slot) {
    return { ok: false, code: 'SLOT_MISMATCH', message: `Expected slot ${expected.slot}, got ${companion.slot}` };
  }
  if (companion.worldLogSha256 !== expected.worldLogSha256) {
    return { ok: false, code: 'WORLD_LOG_MISMATCH', message: 'World log SHA-256 mismatch' };
  }
  if (!Number.isInteger(companion.firstTick) || !Number.isInteger(companion.lastTick) ||
      companion.firstTick < 1 || companion.lastTick < companion.firstTick) {
    return { ok: false, code: 'TICK_WINDOW_INVALID', message: 'Invalid 60 Hz replay tick window' };
  }
  if (expected.requiresWetField && (!companion.waterCompanionSha256 || companion.waterCompanionSha256.length !== 64)) {
    return { ok: false, code: 'MISSING_WATER_COMPANION', message: 'Wet-field fire replay requires verified water companion SHA-256' };
  }

  let prevSeq = -1;
  let prevTick = companion.firstTick - 1;
  for (const restore of companion.restores) {
    if (restore.sequence <= prevSeq || restore.admitTick < prevTick || restore.admitTick > companion.lastTick) {
      return { ok: false, code: 'STALE_RESTORE', message: `Non-monotonic boundary restore at sequence ${restore.sequence}` };
    }
    if (restore.archive !== null && restore.archive.worldRevision !== restore.worldRevision) {
      return { ok: false, code: 'STALE_RESTORE', message: `Archive worldRevision mismatch at request ${restore.requestId}` };
    }
    prevSeq = restore.sequence;
    prevTick = restore.admitTick;
  }

  const seenInstances = new Set<number>();
  for (const entry of companion.surfaceRoster) {
    if (!entry.sourceId || entry.instanceId <= 0 || entry.semanticId <= 0 || seenInstances.has(entry.instanceId)) {
      return { ok: false, code: 'UNKNOWN_SURFACE_BINDING', message: `Invalid or duplicate surface binding ${entry.sourceId}` };
    }
    seenInstances.add(entry.instanceId);
  }

  let lastFrameId = -1;
  for (const receipt of companion.prepareReceipts) {
    if (receipt.frameId <= lastFrameId || receipt.simTick < companion.firstTick - 1 || receipt.simTick > companion.lastTick) {
      return { ok: false, code: 'PREPARE_RECEIPT_GAP', message: `Prepare frame receipt out of order at frame ${receipt.frameId}` };
    }
    lastFrameId = receipt.frameId;
  }

  return { ok: true, companion };
}
