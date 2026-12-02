import assert from 'node:assert/strict';
import test from 'node:test';
import type { StoredWorldEpisodePayload, StoredWorldEpisodeSnapshot } from '../contracts/index.ts';
import type { PlayerInputLog } from '../contracts/services/player-input.ts';
import type { AuthoritativeReplayBase } from '../contracts/services/world.ts';
import {
  createStoredWorldEpisodeRecorder, decodeWorldEditEpisode, encodeWorldEditEpisode, replayStoredWorldEpisode,
} from './index.ts';

const metadata = { candidateId: 'stored-world-fixture', seed: 47, tickRateHz: 60, firstTick: 10, endTick: 13 };
const playerInput: PlayerInputLog = {
  schemaVersion: 1, discardedTicks: 0, discardedLookEvents: 0,
  samples: [10, 11, 12, 13].map(simTick => ({ simTick, buttons: 0, paused: false, look: [] })),
};

function world(revision: number, doorColor: string) {
  return {
    schemaVersion: 1 as const, revision, houses: [{ id: 'house', x: 8, z: 8, floors: 1, doorColor }],
    lastHouseId: 'house', undo: [],
  };
}

function base() {
  return {
    state: world(3, '#123456'),
    head: { slot: 'fixture-slot', schemaVersion: 2 as const, writerEpoch: 9, worldRevision: 3,
      checkpointId: 'z-old', logTail: 3, seed: metadata.seed },
    checkpoints: [
      { name: 'z-old', state: world(2, '#652134') },
      { name: 'a-old', state: world(1, '#aa3a2b') },
    ],
  } satisfies AuthoritativeReplayBase;
}

function commit(requestId: string, revision: number, doorColor: string, admittedTick = 10, duplicate = false) {
  return {
    admittedTick, requestId, origin: 'text',
    result: { duplicate, state: world(revision, doorColor), receipt: { revision, type: 'paint-door', houseId: 'house' } },
  };
}

async function recordedFixture() {
  const replayBase = base();
  const recorder = createStoredWorldEpisodeRecorder(metadata, replayBase);
  const first = commit('paint-first', 4, '#315ebf');
  assert.equal(recorder.recordCommit(first), true);
  assert.equal(recorder.recordCheckpoint({
    admittedTick: 10, requestId: 'checkpoint', checkpoint: { name: 'm-new', revision: 4 },
  }), true);
  assert.equal(recorder.recordCommit(commit('paint-second', 5, '#aa3a2b')), true);
  assert.equal(recorder.recordCommit(commit('paint-first', 5, '#aa3a2b', 11, true)), false);
  assert.equal(recorder.recordCommit(commit('paint-late', 6, '#995d39', 14)), false);
  assert.equal(recorder.recordCheckpoint({
    admittedTick: 14, requestId: 'checkpoint-late', checkpoint: { name: 'late', revision: 6 },
  }), false);

  // Later caller mutations cannot alter the initial state, the committed effect, or the snapshot saved between both edits.
  replayBase.state.houses[0]!.doorColor = '#ffffff';
  replayBase.checkpoints[0]!.state.houses[0]!.doorColor = '#ffffff';
  first.result.state.houses[0]!.doorColor = '#eeeeee';
  return recorder.finish(playerInput);
}

test('the adapter preserves pre-existing checkpoints and two same-tick commits around a new checkpoint', async () => {
  const blob = await recordedFixture();
  const archive = await decodeWorldEditEpisode<StoredWorldEpisodeSnapshot, StoredWorldEpisodePayload>(blob);
  assert.deepEqual(archive.initialState, {
    world: world(3, '#123456'),
    checkpoints: [
      { name: 'a-old', state: world(1, '#aa3a2b') },
      { name: 'z-old', state: world(2, '#652134') },
    ],
  });
  assert.deepEqual(archive.transactions.map(tx => [tx.admittedTick, tx.requestId, tx.baseRevision, tx.worldRevision]), [
    [10, 'paint-first', 3, 4], [10, 'checkpoint', 4, 4], [10, 'paint-second', 4, 5],
  ]);
  assert.equal(archive.hashes.length, 5);
  assert.equal(archive.hashes[1]?.sha256, archive.hashes[4]?.sha256);
  assert.deepEqual(await replayStoredWorldEpisode(blob), archive.hashes);
});

test('an edited intermediate commit still diverges at the first tick because its checkpoint survives', async () => {
  const archive = await decodeWorldEditEpisode<StoredWorldEpisodeSnapshot, StoredWorldEpisodePayload>(await recordedFixture());
  const [first, ...rest] = archive.transactions;
  assert.ok(first && 'state' in first.payload);
  const changed = { ...first, payload: { ...first.payload, state: world(4, '#307e57') } };
  const tampered = encodeWorldEditEpisode({ ...archive, transactions: [changed, ...rest] });
  await assert.rejects(replayStoredWorldEpisode(tampered), /World projection hash mismatch at tick 10/);
});

test('storage routing identity and checkpoint head pointer do not change the archived world projection', async () => {
  const initial = base();
  const moved = {
    ...initial,
    head: { ...initial.head, slot: 'other-slot', writerEpoch: 500, checkpointId: 'a-old', logTail: 2 },
  };
  const [source, copy] = await Promise.all([
    createStoredWorldEpisodeRecorder(metadata, initial).finish(playerInput),
    createStoredWorldEpisodeRecorder(metadata, moved).finish(playerInput),
  ]);
  assert.equal(await source.text(), await copy.text());
});

test('invalid receipts, stale checkpoint versions and duplicate checkpoint names fail closed', async () => {
  const recorder = createStoredWorldEpisodeRecorder(metadata, base());
  const mismatch = commit('mismatch', 4, '#aa3a2b');
  mismatch.result.receipt.revision = 3;
  assert.throws(() => recorder.recordCommit(mismatch), /receipt and world revision/);
  assert.throws(() => recorder.recordCheckpoint({
    admittedTick: 10, requestId: 'stale', checkpoint: { name: 'fresh', revision: 2 },
  }), /match the current durable world/);
  assert.throws(() => recorder.recordCheckpoint({
    admittedTick: 10, requestId: 'old', checkpoint: { name: 'a-old', revision: 3 },
  }), /Invalid or duplicate checkpoint/);

  const finished = recorder.finish(playerInput);
  assert.throws(() => recorder.recordCommit(commit('after-finish', 4, '#aa3a2b')), /recording has ended/);
  const archive = await decodeWorldEditEpisode(await finished);
  assert.deepEqual(archive.transactions, []);
  await assert.rejects(recorder.finish(playerInput), /recording has ended/);
});
