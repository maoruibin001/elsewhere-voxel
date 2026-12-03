import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import type { PlayerTeleportEpisodeCompanion, PlayerTeleportReplayEvent, PlayerTeleportReplayIdentity } from '../contracts/player-teleport-episode.ts';
import type { ModelPlanSuccess } from '../contracts/services/planner.ts';
import type { BrowserWorldState } from '../contracts/services/world.ts';
import { createStoredWorldEpisodeRecorder } from './stored-world-episode.ts';
import { capturePlayerTeleportPlanning, decodePlayerTeleportEpisodeCompanion, encodePlayerTeleportEpisodeCompanion,
  validatePlayerTeleportEpisodeCompanion } from './player-teleport-episode.ts';

const identity: PlayerTeleportReplayIdentity = { candidateId: 'fixed-teleport-fixture', worldId: 'prairie', sessionEpoch: 7, sdkSha256: 'b'.repeat(64) };
const metadata = { candidateId: identity.candidateId, seed: 43, tickRateHz: 60 as const, firstTick: 10, endTick: 12 };
const event: PlayerTeleportReplayEvent = { simTick: 11, requestId: 'teleport-1', worldRevision: 1,
  target: { worldId: identity.worldId, entityId: 'structure-1', partId: 'entrance' },
  centerMeters: [Math.fround(0.42), Math.fround(0.49), Math.fround(-3.8)],
  landedFeetMeters: [Math.fround(0.42), Math.fround(0.49) - 0.49, Math.fround(-3.8)], rotation: [-0, 0, 0, 1], grounded: true };

async function digest(blob: Blob) { return createHash('sha256').update(new Uint8Array(await blob.arrayBuffer())).digest('hex'); }

function poseTrace(changedCenter = false): Blob {
  const { firstTick, endTick } = metadata;
  const start = firstTick - 1;
  const data = new DataView(new ArrayBuffer(24 + (endTick - start + 1) * 81));
  data.setUint32(0, 0x45575053);
  data.setUint16(4, 1, true);
  data.setUint16(6, 81, true);
  data.setFloat64(8, start, true);
  data.setFloat64(16, endTick, true);
  const offset = 24 + (event.simTick - start) * 81;
  const actor = [...event.centerMeters, ...event.rotation];
  if (changedCenter) actor[0] = 18;
  actor.forEach((value, index) => { data.setFloat64(offset + 8 * index, value, true); });
  data.setUint8(offset + 80, 1);
  return new Blob([data.buffer]);
}

async function fixture() {
  const initial: BrowserWorldState = { schemaVersion: 1, revision: 0, houses: [], lastHouseId: null, undo: [] };
  const recorder = createStoredWorldEpisodeRecorder(metadata, { state: initial, checkpoints: [],
    head: { slot: identity.worldId, writerEpoch: identity.sessionEpoch, schemaVersion: 2, worldRevision: 0,
      checkpointId: null, logTail: 0, seed: metadata.seed } });
  recorder.recordCommit({ admittedTick: 11, requestId: 'scene-edit', origin: 'fixture', result: {
    duplicate: false, state: { ...initial, revision: 1 }, receipt: { revision: 1 },
  } });
  const world = await recorder.finish({ schemaVersion: 1, discardedTicks: 0, discardedLookEvents: 0,
    samples: [10, 11, 12].map(simTick => ({ simTick, buttons: 0, paused: false, look: [] })) });
  const poses = poseTrace();
  const companion: PlayerTeleportEpisodeCompanion = { kind: 'player-teleport-episode', schemaVersion: 1,
    metadata: { ...metadata, ...identity, sourceWorldSha256: await digest(world), sourcePoseSha256: await digest(poses) }, events: [event] };
  return { world, poses, companion };
}

test('teleport companion roundtrips absolute ticks and validates same-tick world and native pose synchronization', async () => {
  const { world, poses, companion } = await fixture();
  const before = await world.arrayBuffer();
  const shot = await decodePlayerTeleportEpisodeCompanion(encodePlayerTeleportEpisodeCompanion(companion));
  assert.deepEqual(shot, companion);
  assert.deepEqual(await validatePlayerTeleportEpisodeCompanion(shot, { identity, world, poses }), companion);
  assert.deepEqual(await world.arrayBuffer(), before);
});

test('teleport companion refuses duplicate or reversed ticks, temporary fields and non-native readings', async () => {
  const { companion } = await fixture();
  for (const mutated of [
    [{ ...event }, { ...event, requestId: 'next' }],
    [{ ...event }, { ...event, simTick: 12 }],
    [{ ...event }, { ...event, requestId: 'prior', simTick: 10 }],
    [{ ...event, target: { ...event.target, worldId: 'other' } }],
    [{ ...event, target: { ...event.target, targetRef: 't1' } }],
    [{ ...event, centerMeters: [0.42, event.centerMeters[1], event.centerMeters[2]] }],
    [{ ...event, rotation: [1, 0, 0, 1] }],
    [{ ...event, landedFeetMeters: [event.centerMeters[0], 70, event.centerMeters[2]] }],
  ]) assert.throws(() => encodePlayerTeleportEpisodeCompanion({ ...companion, events: mutated as readonly PlayerTeleportReplayEvent[] }), /teleport/u);
});

test('teleport replay rejects mismatched SDK, scene, exact bytes, EWPS row and world revision at the recorded tick', async () => {
  const { world, poses, companion } = await fixture();
  for (const different of [{ ...identity, candidateId: 'other' }, { ...identity, sdkSha256: 'd'.repeat(64) },
    { ...identity, sessionEpoch: 8 }, { ...identity, worldId: 'other' }]) {
    await assert.rejects(validatePlayerTeleportEpisodeCompanion(companion, { identity: different, world, poses }), /different candidate/u);
  }
  await assert.rejects(validatePlayerTeleportEpisodeCompanion(companion, { identity, world: new Blob(['elsewhere']), poses }), /source SHA/u);
  const otherPoses = poseTrace(true);
  await assert.rejects(validatePlayerTeleportEpisodeCompanion(companion, { identity, world, poses: otherPoses }), /source SHA/u);
  const falsePoseHash = { ...companion, metadata: { ...companion.metadata, sourcePoseSha256: await digest(otherPoses) } };
  await assert.rejects(validatePlayerTeleportEpisodeCompanion(falsePoseHash, { identity, world, poses: otherPoses }), /recorded pose at tick 11/u);
  const stale = { ...companion, events: [{ ...event, worldRevision: 0 }] };
  await assert.rejects(validatePlayerTeleportEpisodeCompanion(stale, { identity, world, poses }), /wrong world revision at tick 11/u);
});

test('teleport planning source preserves the actual request and reply bytes through the validated companion', async () => {
  const { world, poses, companion } = await fixture();
  const input = ' 传送到门口\r\n';
  const rawOutput = ' \r\n{"action":"teleport","teleport":{"targetRef":"t1"}}\n';
  const reply: ModelPlanSuccess = { ok: true, requestId: event.requestId,
    route: { kind: 'codex', provider: 'openai', model: 'fixture', threadId: 'fixture-thread', turnId: 'fixture-turn' },
    result: { kind: 'teleport', teleport: { targetRef: 't1' } }, rawOutput };
  const planning = capturePlayerTeleportPlanning(event.requestId, input, reply);
  const archived = { ...companion, events: [{ ...event, planning }] };
  const parsed = await decodePlayerTeleportEpisodeCompanion(encodePlayerTeleportEpisodeCompanion(archived));
  const checked = await validatePlayerTeleportEpisodeCompanion(parsed, { world, poses, identity });
  assert.deepEqual(checked, archived);
  const captured = checked.events[0]?.planning;
  assert.ok(captured);
  assert.deepEqual(Buffer.from(captured.input), Buffer.from(input));
  assert.deepEqual(Buffer.from(captured.rawOutput), Buffer.from(rawOutput));
  assert.deepEqual(captured.route, reply.route);
  assert.throws(() => capturePlayerTeleportPlanning('other-request', input, reply), /does not match/u);
  assert.throws(() => capturePlayerTeleportPlanning(event.requestId, input, { ...reply, result: { kind: 'clarification', message: 'Which door?' } }), /does not match/u);
  assert.throws(() => capturePlayerTeleportPlanning(event.requestId, input, { ...reply, rawOutput: ' ' }), /route or source text/u);
  const unknownField = { ...planning, targetRef: 't1' };
  assert.throws(() => encodePlayerTeleportEpisodeCompanion({ ...companion, events: [{ ...event, planning: unknownField }] }), /planning proof/u);
});
