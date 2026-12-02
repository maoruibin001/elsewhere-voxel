import assert from 'node:assert/strict';
import test from 'node:test';
import type { WorldEditEpisodeMetadata, WorldEditRecord } from '../contracts/index.ts';
import type { PlayerInputLog } from '../contracts/services/player-input.ts';
import {
  createWorldEditEpisodeRecorder, decodePlayerInputEpisode, decodeWorldEditEpisode, encodePlayerInputEpisode,
  encodeWorldEditEpisode, hashWorldEditProjection, hashWorldEditTimeline, replayWorldEditEpisode,
  type WorldEditReplaySimulation,
} from './index.ts';

const metadata: WorldEditEpisodeMetadata = {
  candidateId: 'fixture-build', seed: 71, tickRateHz: 60, firstTick: 21, endTick: 24,
  projection: 'authoritative-world', initialRevision: 4,
};
const playerInput: PlayerInputLog = {
  schemaVersion: 1, discardedTicks: 0, discardedLookEvents: 0,
  samples: [
    { simTick: 21, buttons: 1, paused: false, look: [-0, 0.5] },
    { simTick: 22, buttons: 0, paused: true, look: [] },
    { simTick: 23, buttons: 1, paused: false, look: [] },
    { simTick: 24, buttons: 0, paused: false, look: [] },
  ],
};

const initial = { revision: 4, value: 0, checkpoint: null as number | null };
const edit: WorldEditRecord<number> = { kind: 'commit', requestId: 'edit', admittedTick: 21,
  baseRevision: 4, worldRevision: 5, payload: 6,
  planning: {
    route: { kind: 'codex', provider: 'openai', model: 'fixture-model', threadId: 'thread', turnId: 'turn' },
    rawOutput: '{"fixture":true}',
  } };
const save: WorldEditRecord<number> = {
  kind: 'checkpoint', requestId: 'checkpoint-a', admittedTick: 21,
  baseRevision: 5, worldRevision: 5, payload: 6,
};
const restore: WorldEditRecord<number> = {
  kind: 'commit', requestId: 'restore', admittedTick: 23, baseRevision: 5, worldRevision: 6, payload: 6,
};

async function expectedHashes() {
  const expected = [
    [20, 4, 0, null],
    [21, 5, 6, 6],
    [22, 5, 6, 6],
    [23, 6, 6, 6],
    [24, 6, 6, 6],
  ] as const;
  return Promise.all(expected.map(([tick, worldRevision, value, checkpoint]) =>
    hashWorldEditProjection(tick, { worldRevision, state: { value, checkpoint } }, metadata.seed)));
}

async function fixture(log = playerInput) {
  const recorder = createWorldEditEpisodeRecorder<typeof initial, number>(metadata, initial);
  recorder.append(edit);
  recorder.append(save);
  recorder.append(restore);
  return recorder.finish(log, await expectedHashes());
}

function simulation(state: typeof initial, trace: string[] = []): WorldEditReplaySimulation<number> {
  return {
    worldRevision: () => state.revision,
    async applyTransaction(tx) {
      await Promise.resolve(); // Persistence or asset preparation resolves while logical replay is stopped.
      if (tx.kind === 'checkpoint') state.checkpoint = tx.payload;
      else state.value = tx.payload;
      state.revision = tx.worldRevision;
      trace.push(tx.requestId);
    },
    advance(step, sample) {
      assert.equal(step.simTick, sample.simTick);
      assert.equal(step.deltaSeconds, 1 / metadata.tickRateHz);
      trace.push('tick-' + step.simTick);
    },
    projectState: () => ({ worldRevision: state.revision, state: { value: state.value, checkpoint: state.checkpoint } }),
  };
}

test('legacy input Blob survives world JSON round-trip and same-tick durable operations replay in order', async () => {
  const legacy = await decodePlayerInputEpisode(encodePlayerInputEpisode(metadata, playerInput));
  const source = await fixture(legacy.log);
  const blob = encodeWorldEditEpisode(source);
  const episode = await decodeWorldEditEpisode<typeof initial, number>(blob);
  assert.equal(blob.type, 'application/x-elsewhere-world-edit-episode+json');
  assert.equal(episode.metadata.candidateId, metadata.candidateId);
  assert.deepEqual(episode.playerInput, legacy.log);
  assert.equal(Object.is(episode.playerInput.samples[0]?.look[0], -0), true); // IEEE -0 survives old and new codecs.
  assert.equal(episode.transactions[0]?.planning?.rawOutput, '{"fixture":true}');
  assert.deepEqual(episode.transactions.map((item) => item.sequence), [0, 1, 2]);
  assert.equal(episode.hashes[1]?.sha256, episode.hashes[2]?.sha256); // Tick numbers are alignment metadata.

  for (let pass = 0; pass < 2; pass++) {
    const trace: string[] = [];
    const hashes = await replayWorldEditEpisode(episode, (state) => simulation(state, trace));
    assert.deepEqual(hashes, await expectedHashes());
    assert.deepEqual(trace, ['edit', 'checkpoint-a', 'tick-21', 'tick-22', 'restore', 'tick-23', 'tick-24']);
  }
});

test('swapped recording order and backwards admitted ticks are rejected instead of repaired', async () => {
  const episode = await fixture();
  const first = episode.transactions[0]!;
  const second = episode.transactions[1]!;
  const third = episode.transactions[2]!;
  await assert.rejects(replayWorldEditEpisode({
    ...episode, transactions: [second, first, third],
  }, (state) => simulation(state)), /match recording order/);
  await assert.rejects(replayWorldEditEpisode({
    ...episode, transactions: [{ ...first, admittedTick: 22 }, second, third],
  }, (state) => simulation(state)), /ordered and inside/);
  await assert.rejects(replayWorldEditEpisode({
    ...episode, transactions: [{ ...second, sequence: 0 }, { ...first, sequence: 1 }, third],
  }, (state) => simulation(state)), /base or resulting revision/);
});

test('editing a valid payload or its expected world hash produces the first differing logical tick', async () => {
  const episode = await fixture();
  const changedPayload = { ...episode.transactions[0]!, payload: 7 };
  await assert.rejects(replayWorldEditEpisode({
    ...episode, transactions: [changedPayload, ...episode.transactions.slice(1)],
  }, (state) => simulation(state)), /hash mismatch at tick 21/);
  const initialHash = { ...episode.hashes[0]!, sha256: '0'.repeat(64) };
  await assert.rejects(replayWorldEditEpisode({
    ...episode, hashes: [initialHash, ...episode.hashes.slice(1)],
  }, (state) => simulation(state)), /hash mismatch at tick 20/);
});

test('legacy gaps, retries and writes with last-writer-wins revisions do not enter the log', async () => {
  const recorder = createWorldEditEpisodeRecorder<typeof initial, number>(metadata, initial);
  recorder.append(edit);
  assert.throws(() => recorder.append(edit), /Duplicate transaction/);
  assert.throws(() => recorder.append({ ...save, baseRevision: 4 }), /base or resulting revision/);
  assert.throws(() => recorder.append({ ...save, worldRevision: 6 }), /base or resulting revision/);
  assert.throws(() => recorder.append({ ...save, admittedTick: 25 }), /ordered and inside/);
  assert.throws(() => recorder.append({ ...save, kind: 'failed' } as unknown as WorldEditRecord<number>), /durable commits/);
  recorder.append(save);
  recorder.append(restore);
  const hashes = await expectedHashes();
  assert.throws(() => recorder.finish({ ...playerInput, discardedTicks: 1 }, hashes), /without data loss/);
  assert.throws(() => recorder.finish(playerInput, hashes.slice(1)), /initial and per-tick hashes/);
  recorder.finish(playerInput, hashes);
  assert.throws(() => recorder.append(save), /recording has ended/);
});

test('a replay adapter must check the real authority before input proceeds', async () => {
  const episode = await fixture();
  await assert.rejects(replayWorldEditEpisode(episode, (state) => ({
    ...simulation(state),
    applyTransaction() {},
  })), /revision mismatch at transaction edit/);
});

test('observed authoritative intervals produce per-tick rows without requiring per-tick snapshots', async () => {
  const intervals = [
    { fromTick: 20, projection: { worldRevision: 4, state: { value: 0, checkpoint: null } } },
    { fromTick: 21, projection: { worldRevision: 5, state: { value: 6, checkpoint: 6 } } },
    { fromTick: 23, projection: { worldRevision: 6, state: { value: 6, checkpoint: 6 } } },
  ] as const;
  assert.deepEqual(await hashWorldEditTimeline(metadata, intervals), await expectedHashes());
  await assert.rejects(hashWorldEditTimeline(metadata, intervals.slice(1)), /start at the initial boundary/);
  await assert.rejects(hashWorldEditTimeline(metadata, [...intervals, intervals[1]]), /strictly ordered/);
});
