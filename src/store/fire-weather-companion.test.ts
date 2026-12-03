import assert from 'node:assert/strict';
import test from 'node:test';
import { validateFireWeatherCompanion } from './internal/fire-weather-companion.ts';

test('I-04 fire-weather sparse companion validates boundaries, surface bindings, and wet water proof', () => {
  const valid = validateFireWeatherCompanion(
    {
      schemaVersion: 1,
      candidateId: 'cand-1',
      engineSha: 'aca315b7e93a',
      worldId: 'prairie',
      slot: 'prairie',
      sessionEpoch: 1,
      worldLogSha256: 'a'.repeat(64),
      seed: 0,
      firstTick: 10,
      lastTick: 60,
      initialArchive: { schemaVersion: 1, worldRevision: 1, localTick: 4, ages: [{ id: 'fire-1', ageTicks: 4 }] },
      restores: [{
        sequence: 1,
        kind: 'checkpoint-restore',
        requestId: 'req-cp',
        worldRevision: 2,
        admitTick: 30,
        archive: null,
      }],
      surfaceRoster: [{ kind: 'fire-source', sourceId: 'fire-1', instanceId: 101, partId: 201, semanticId: 14 }],
      prepareReceipts: [
        { frameId: 1, simTick: 10, worldRevision: 1, bindingCount: 1, sampled: false },
        { frameId: 2, simTick: 12, worldRevision: 1, bindingCount: 1, sampled: true },
      ],
      waterCompanionSha256: null,
    },
    { slot: 'prairie', worldLogSha256: 'a'.repeat(64), requiresWetField: false },
  );
  assert.equal(valid.ok, true);

  const wetFail = validateFireWeatherCompanion(
    valid.ok ? valid.companion : (null as never),
    { slot: 'prairie', worldLogSha256: 'a'.repeat(64), requiresWetField: true },
  );
  assert.equal(wetFail.ok, false);
  if (!wetFail.ok) assert.equal(wetFail.code, 'MISSING_WATER_COMPANION');
});
