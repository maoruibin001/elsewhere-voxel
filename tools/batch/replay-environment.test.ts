import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { StoredWorldEpisode } from '../../src/contracts/stored-world-episode.ts';
import type { BrowserWorldState } from '../../src/contracts/services/world.ts';
import type { EnvironmentState } from '../../src/contracts/world.ts';
import { storedEnvironment } from '../../src/kernel/index.ts';
import { replayUsesEnvironment, syncReplayEnvironment } from './replay-environment.ts';
import { createWorldRenderTimeline } from './replay-world-timeline.ts';

const pristine: BrowserWorldState = { schemaVersion: 1, revision: 0, houses: [], lastHouseId: null, undo: [] };
const setting: EnvironmentState = { preset: 'custom', sunAzimuth: -.1, sunElevation: .4, exposure: 1.75,
  sky: 'clear', fog: { density: .02, height: 3, falloff: .15 } };
const first = storedEnvironment.planEdit(pristine, { kind: 'apply', expectedRevision: 0, environment: setting });
assert(first.ok);
const undone = storedEnvironment.planUndo(first.nextState);
assert(undone?.ok);
const restored = { ...first.nextState, revision: 3 };
const preset = storedEnvironment.planEdit(restored, { kind: 'save', expectedRevision: 3, name: '雾中草原' });
assert(preset.ok);

const replay: StoredWorldEpisode = {
  kind: 'world-edit-episode', schemaVersion: 1,
  metadata: { candidateId: 'synthetic', firstTick: 19, endTick: 30, initialRevision: 1, projection: 'authoritative-world', seed: 0, tickRateHz: 60 },
  initialState: { world: first.nextState, checkpoints: [{ name: 'fog', state: first.nextState }] },
  playerInput: { schemaVersion: 1, discardedTicks: 0, discardedLookEvents: 0, samples: [] }, hashes: [],
  transactions: [
    { kind: 'commit', admittedTick: 21, baseRevision: 1, worldRevision: 2, requestId: 'undo', sequence: 0,
      payload: { origin: 'fixture', state: undone.nextState, receipt: undone.receipt } },
    { kind: 'commit', admittedTick: 23, baseRevision: 2, worldRevision: 3, requestId: 'restore', sequence: 1,
      payload: { origin: 'fixture', state: restored, receipt: { type: 'restore-checkpoint', revision: 3 } } },
    { kind: 'commit', admittedTick: 26, baseRevision: 3, worldRevision: 4, requestId: 'save', sequence: 2,
      payload: { origin: 'fixture', state: preset.nextState, receipt: preset.receipt } },
  ],
};

test('replay restores initial environment, undo defaults and checkpoint state before their fixed inputs', async () => {
  assert.equal(replayUsesEnvironment(replay), true);
  const trace: string[] = [];
  const scene = { syncEnvironment(current: EnvironmentState | undefined) { trace.push(`sync ${current?.exposure ?? 'default'}`); } };
  syncReplayEnvironment(scene, undefined, replay.initialState.world);
  trace.push('pre-roll');
  const timeline = createWorldRenderTimeline(replay, {
    stepTo(tick) { trace.push(`step ${tick}`); },
    async apply(before, after, commit) {
      assert('receipt' in commit.payload);
      trace.push(`apply ${commit.requestId}`);
      syncReplayEnvironment(scene, before, after, commit.payload.receipt);
    },
  });
  assert.equal(await timeline.stepTo(28), 4);
  assert.deepEqual(trace, ['sync 1.75', 'pre-roll', 'step 20', 'apply undo', 'sync default', 'step 21', 'step 22', 'apply restore',
    'sync 1.75', 'step 23', 'step 25', 'apply save', 'step 26', 'step 28']);
});

test('a change first introduced during replay needs the scene port and older unlit logs can omit it', () => {
  const old = { ...replay, initialState: { world: pristine, checkpoints: [] }, transactions: [] };
  assert.equal(replayUsesEnvironment(old), false);
  assert.doesNotThrow(() => syncReplayEnvironment({}, undefined, pristine));
  assert.doesNotThrow(() => syncReplayEnvironment({}, pristine, pristine));
  const apply = { ...replay.transactions[0], payload: { origin: 'fixture', state: first.nextState, receipt: first.receipt } };
  assert.equal(replayUsesEnvironment({ ...old, transactions: [apply] }), true);
  assert.throws(() => syncReplayEnvironment({}, pristine, first.nextState, first.receipt), /lacks committed environment/);
});
