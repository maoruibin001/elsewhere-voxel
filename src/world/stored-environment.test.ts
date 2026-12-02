import assert from 'node:assert/strict';
import test from 'node:test';
import { StoredEnvironmentService } from '../contracts/services/environment.ts';
import { StoredStructureService } from '../contracts/services/stored-structures.ts';
import type { BrowserWorldState, CheckpointPlan } from '../contracts/services/world.ts';
import type { EnvironmentState } from '../contracts/world.ts';
import { bootstrap, createStoredWorldEpisodeRecorder, isStoredEnvironmentSnapshot, replayStoredWorldEpisode,
  validStoredEnvironmentTransition, validStoredStructureTransition } from '../kernel/index.ts';
import { module } from './index.ts';

const initial: BrowserWorldState = { schemaVersion: 1, revision: 0, houses: [], lastHouseId: null, undo: [] };
const evening: EnvironmentState = {
  preset: 'custom', sky: 'atmosphere', sunAzimuth: 1.5, sunElevation: 0.22, sunIntensity: 2,
  sunColor: [1, 0.5, 0.3], fog: { density: 0.018, height: 1.5, color: [0.5, 0.3, 0.2] }, exposure: -1,
};

function accepted(before: BrowserWorldState, plan: CheckpointPlan | null) {
  assert.ok(plan?.ok);
  assert.ok(validStoredEnvironmentTransition(before, plan.nextState, plan.receipt));
  assert.ok(validStoredStructureTransition(before, plan.nextState, plan.receipt));
  return plan.nextState;
}

test('apply and name persist in one revision, and undo both with the exact old snapshot shape', async () => {
  const runtime = await bootstrap([module]);
  try {
    const service = runtime.read(StoredEnvironmentService);
    const bytes = JSON.stringify(initial);
    const apply = service.planEdit(initial, { kind: 'apply', expectedRevision: 0, environment: evening, saveAs: '庭院黄昏' });
    const saved = accepted(initial, apply);
    assert.equal(saved.revision, 1);
    assert.equal(JSON.stringify(initial), bytes);
    assert.deepEqual(saved.environmentState?.current, evening);
    assert.deepEqual(saved.environmentState?.presets, [{ name: '庭院黄昏', environment: evening }]);
    const reopened = JSON.parse(JSON.stringify(saved)) as BrowserWorldState;
    assert.ok(isStoredEnvironmentSnapshot(reopened));
    const undo = accepted(reopened, service.planUndo(reopened));
    assert.equal(JSON.stringify({ ...undo, revision: 0 }), bytes);
    assert.equal(service.planUndo(undo), null);
  } finally {
    runtime.dispose();
  }
});

test('name-only save, structure edits and house edits follow one undo order', async () => {
  const runtime = await bootstrap([module]);
  try {
    const environment = runtime.read(StoredEnvironmentService);
    const structures = runtime.read(StoredStructureService);
    const applied = accepted(initial, environment.planEdit(initial, { kind: 'apply', expectedRevision: 0, environment: evening }));
    const added = accepted(applied, structures.planAdd(applied, { dependencies: { worldRevision: 1 },
      ops: [{ type: 'fillBox', aabb: { min: [0, 0, 0], max: [2, 2, 2] }, materialId: 'stone' }],
      touchedChunks: ['0,0,0'], touchedEntities: [] }));
    assert.equal(environment.planUndo(added), null);
    const saved = accepted(added, environment.planEdit(added, { kind: 'save', expectedRevision: 2, name: '夜景候选' }));
    assert.equal(structures.planUndo(saved), null);
    const wrong = validStoredStructureTransition(saved, { ...saved, revision: 4 }, { revision: 4, type: 'undo' });
    assert.equal(wrong, false);
    const house = { ...saved, revision: 4, undo: ['house-fixture'] };
    assert.ok(validStoredStructureTransition(saved, house, { revision: 4 }));
    assert.equal(environment.planUndo(house), null);
    const houseUndone = { ...house, revision: 5, undo: [] };
    assert.ok(validStoredStructureTransition(house, houseUndone, { revision: 5, type: 'undo' }));
    const unnamed = accepted(houseUndone, environment.planUndo(houseUndone));
    assert.deepEqual(unnamed, { ...added, revision: 6 });
    const noStructure = accepted(unnamed, structures.planUndo(unnamed));
    assert.deepEqual(noStructure, { ...applied, revision: 7 });
    assert.deepEqual(accepted(noStructure, environment.planUndo(noStructure)), { ...initial, revision: 8 });
  } finally {
    runtime.dispose();
  }
});

test('invalid environment, stale revision and duplicate preset name cannot change the world', async () => {
  const runtime = await bootstrap([module]);
  try {
    const service = runtime.read(StoredEnvironmentService);
    const plan = service.planEdit(initial, { kind: 'apply', expectedRevision: 0, environment: evening, saveAs: '庭院黄昏' });
    assert.ok(plan.ok);
    for (const setting of [
      { ...evening, fog: { density: 0.03, height: 950, falloff: 2 } },
      { ...evening, exposure: Infinity }, { ...evening, sky: 'unknown' },
    ]) {
      const invalid = service.planEdit(initial, { kind: 'apply', expectedRevision: 0, environment: setting });
      assert.ok(!invalid.ok && invalid.reason === 'INVALID_INPUT');
    }
    const stale = service.planEdit(plan.nextState, { kind: 'save', expectedRevision: 0, name: '新名称' });
    assert.ok(!stale.ok && stale.reason === 'CONFLICT');
    const duplicated = service.planEdit(plan.nextState, { kind: 'save', expectedRevision: 1, name: '庭院黄昏' });
    assert.ok(!duplicated.ok && duplicated.reason === 'PRESET_EXISTS');
    const wrong = validStoredEnvironmentTransition(initial, plan.nextState, { revision: 1, type: 'build' });
    assert.equal(wrong, false);
    const forged = { ...plan.nextState, environmentState: { ...plan.nextState.environmentState!, current: { ...evening, exposure: 2 } } };
    assert.equal(isStoredEnvironmentSnapshot(forged), false);
    assert.equal(validStoredEnvironmentTransition(initial, forged, plan.receipt), false);
    const presets = Object.assign([...plan.nextState.environmentState!.presets], { hiddenNote: 'not a setting' });
    const malformed = { ...plan.nextState, environmentState: { ...plan.nextState.environmentState!, presets } };
    assert.equal(isStoredEnvironmentSnapshot(malformed), false);
  } finally {
    runtime.dispose();
  }
});

test('environment changes and checkpoints survive the authoritative episode codec and replay', async () => {
  const runtime = await bootstrap([module]);
  try {
    const service = runtime.read(StoredEnvironmentService);
    const apply = service.planEdit(initial, { kind: 'apply', expectedRevision: 0, environment: evening, saveAs: '雾景' });
    assert.ok(apply.ok);
    const undo = service.planUndo(apply.nextState);
    assert.ok(undo?.ok);
    const recorder = createStoredWorldEpisodeRecorder({ candidateId: 'environment-fixture', seed: 7, tickRateHz: 60, firstTick: 1, endTick: 2 },
      { state: initial, head: { slot: 'fixture', schemaVersion: 2, writerEpoch: 1, worldRevision: 0, checkpointId: null, logTail: 0, seed: 7 },
        checkpoints: [] });
    recorder.recordCommit({ admittedTick: 1, requestId: 'evening', origin: 'panel', result: {
      duplicate: false, state: apply.nextState, receipt: apply.receipt,
    } });
    recorder.recordCheckpoint({ admittedTick: 1, requestId: 'evening-checkpoint', checkpoint: { revision: 1, name: '批准的灯光' } });
    recorder.recordCommit({ admittedTick: 2, requestId: 'undo-evening', origin: 'panel', result: {
      duplicate: false, state: undo.nextState, receipt: undo.receipt,
    } });
    const blob = await recorder.finish({ schemaVersion: 1, discardedTicks: 0, discardedLookEvents: 0,
      samples: [1, 2].map(simTick => ({ simTick, buttons: 0, paused: false, look: [] })) });
    const first = await replayStoredWorldEpisode(blob);
    assert.deepEqual(await replayStoredWorldEpisode(blob), first);
    assert.equal(new Set(first.map(row => row.sha256)).size, 3);
  } finally {
    runtime.dispose();
  }
});
