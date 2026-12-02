import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { StoredWorldEpisode } from '../../src/contracts/stored-world-episode.ts';
import type { BrowserWorldState } from '../../src/contracts/services/world.ts';
import { createWorldRenderTimeline } from './replay-world-timeline.ts';

const state = (revision: number): BrowserWorldState => ({ schemaVersion: 1, revision, houses: [], lastHouseId: null, undo: [] });
const input: StoredWorldEpisode = {
  kind: 'world-edit-episode', schemaVersion: 1,
  metadata: { candidateId: 'synthetic', projection: 'authoritative-world', initialRevision: 2, firstTick: 19, endTick: 30, seed: 0, tickRateHz: 60 },
  initialState: { world: state(2), checkpoints: [] },
  playerInput: { schemaVersion: 1, discardedLookEvents: 0, discardedTicks: 0, samples: [] }, hashes: [],
  transactions: [
    { kind: 'commit', sequence: 0, admittedTick: 23, requestId: 'floor', baseRevision: 2, worldRevision: 3,
      payload: { state: state(3), origin: 'fixture', receipt: { revision: 3 } } },
    { kind: 'checkpoint', sequence: 1, admittedTick: 23, requestId: 'named', baseRevision: 3, worldRevision: 3,
      payload: { checkpoint: { name: 'floor', revision: 3 } } },
    { kind: 'commit', sequence: 2, admittedTick: 28, requestId: 'paint', baseRevision: 3, worldRevision: 4,
      payload: { state: state(4), origin: 'fixture', receipt: { revision: 4 } } },
  ],
};

test('offline world schedules publications before their input tick and holds checkpoint state across further edits', async () => {
  const trace: string[] = [];
  let sceneRevision = 2;
  let nextTick = 19;
  const timeline = createWorldRenderTimeline(input, {
    stepTo(tick) { while (nextTick <= tick) trace.push(`input ${nextTick++}/${sceneRevision}`); },
    async apply(before, after) {
      await Promise.resolve();
      assert.equal(before.revision, sceneRevision);
      trace.push(`scene ${nextTick}/${after.revision}`);
      sceneRevision = after.revision;
    },
  });
  assert.equal(await timeline.stepTo(20), 2);
  assert.equal(await timeline.stepTo(24), 3);
  assert.equal(await timeline.stepTo(30), 4);
  assert.deepEqual(trace, ['input 19/2', 'input 20/2', 'input 21/2', 'input 22/2', 'scene 23/3', 'input 23/3',
    'input 24/3', 'input 25/3', 'input 26/3', 'input 27/3', 'scene 28/4', 'input 28/4', 'input 29/4', 'input 30/4']);
  assert.deepEqual(timeline.current, { world: state(4), checkpoints: [{ name: 'floor', state: state(3) }] });
  await assert.rejects(timeline.stepTo(31), /Cannot advance/);
});

test('offline world stops at the first failed scene publication and cannot resume past it', async () => {
  const stepped: number[] = [];
  const timeline = createWorldRenderTimeline(input, { stepTo(tick) { stepped.push(tick); }, async apply() { throw new Error('GPU busy'); } });
  await assert.rejects(timeline.stepTo(24), /Scene apply failed for floor at admitted tick 23/);
  assert.deepEqual(stepped, [22]);
  assert.equal(timeline.current.world.revision, 2);
  await assert.rejects(timeline.stepTo(23), /Cannot advance/);
});
