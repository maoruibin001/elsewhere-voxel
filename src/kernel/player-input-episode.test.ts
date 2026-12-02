import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import type { PlayerInputLog } from '../contracts/services/player-input.ts';
import { decodePlayerInputEpisode, encodePlayerInputEpisode, hashWorldState } from './index.ts';

const metadata = { candidateId: '候选 alpha', seed: 0, tickRateHz: 60, firstTick: 4095, endTick: 4097 };
const log: PlayerInputLog = {
  schemaVersion: 1, discardedTicks: 0, discardedLookEvents: 0,
  samples: [
    { simTick: 4095, buttons: 31, paused: false, look: [-0, Number.MIN_VALUE, 12.25, -34.125] },
    { simTick: 4096, buttons: 96, paused: false, look: [3.125, -0.25] },
    { simTick: 4097, buttons: 0, paused: true, look: [] },
  ],
};

test('preserves episode metadata and exact ordered v1 key, mouse and pause data', async () => {
  const blob = encodePlayerInputEpisode(metadata, log);
  const bytes = await blob.arrayBuffer();
  assert.equal(new DataView(bytes).getUint16(4, true), 1);
  assert.equal(createHash('sha256').update(new Uint8Array(bytes)).digest('hex'),
    '354bfafc6749d84776bfe7490933e53e2e2360ce736343e778837a3ae57174d9');
  const episode = await decodePlayerInputEpisode(blob);
  assert.deepEqual(episode, { metadata, log });
  const originalLook = log.samples[0]!.look;
  const readLook = episode.log.samples[0]!.look;
  assert(Object.is(readLook[0], -0));
  const originalHash = await hashWorldState([...originalLook], metadata.seed);
  assert.equal(await hashWorldState([...readLook], episode.metadata.seed), originalHash);
  assert.notEqual(await hashWorldState([0, ...readLook.slice(1)], metadata.seed), originalHash);
});

test('refuses missing, reordered, repeated or lossy input and invalid metadata', () => {
  const missing = { ...log, samples: [log.samples[0]!, log.samples[2]!] };
  assert.throws(() => encodePlayerInputEpisode(metadata, missing), /does not cover the declared ticks/);
  const reordered = { ...log, samples: [log.samples[1]!, log.samples[0]!, log.samples[2]!] };
  const repeated = { ...log, samples: [log.samples[0]!, log.samples[0]!, log.samples[2]!] };
  for (const invalid of [reordered, repeated]) {
    assert.throws(() => encodePlayerInputEpisode(metadata, invalid), /Nonconsecutive/);
  }
  assert.throws(() => encodePlayerInputEpisode(metadata, { ...log, discardedTicks: 1 }), /without data loss/);
  assert.throws(() => encodePlayerInputEpisode(metadata, { ...log, discardedLookEvents: 1 }), /without data loss/);
  assert.throws(() => encodePlayerInputEpisode({ ...metadata, seed: 2 ** 32 }, log), /Invalid candidate/);
  assert.throws(() => encodePlayerInputEpisode({ ...metadata, tickRateHz: 0 }, log), /Invalid candidate/);
  assert.throws(() => encodePlayerInputEpisode({ ...metadata, candidateId: ' ' }, log), /Invalid candidate/);
});

test('rejects unsupported input bits, active controls while paused and invalid pointer values', () => {
  const [first, ...rest] = log.samples;
  assert(first);
  for (const sample of [{ ...first, buttons: 128 }, { ...first, paused: true }, { ...first, look: [0] }]) {
    assert.throws(() => encodePlayerInputEpisode(metadata, { ...log, samples: [sample, ...rest] }), /Invalid player input/);
  }
  const pointer = { ...first, look: [Infinity, 0] };
  assert.throws(() => encodePlayerInputEpisode(metadata, { ...log, samples: [pointer, ...rest] }), /Invalid look delta/);
});

test('rejects changed versions, truncated data, extra rows and altered tick numbers on decode', async () => {
  const blob = encodePlayerInputEpisode(metadata, log);
  await assert.rejects(decodePlayerInputEpisode(new Blob(['anything else'])), /Not a player input episode/);
  await assert.rejects(decodePlayerInputEpisode(blob.slice(0, blob.size - 1)), /Missing player input rows/);
  await assert.rejects(decodePlayerInputEpisode(new Blob([blob, Uint8Array.of(0)])), /Unexpected bytes/);

  const bytes = await blob.arrayBuffer();
  const data = new DataView(bytes);
  data.setUint16(4, 3, true);
  await assert.rejects(decodePlayerInputEpisode(new Blob([bytes])), /Unsupported player input episode version/);
  data.setUint16(4, 1, true);
  data.setFloat64(8 + data.getUint16(6, true), 4096, true);
  await assert.rejects(decodePlayerInputEpisode(new Blob([bytes])), /Nonconsecutive/);
});


const overviewLog: PlayerInputLog = {
  ...log,
  initialCamera: { mode: 'overview', horizontalFovDegrees: 72, positionMeters: [-0, 27.125, Number.MIN_VALUE], yawRadians: -0 },
  samples: [
    { ...log.samples[0]!, overviewToggle: true, overviewWheel: 64 },
    { ...log.samples[1]!, overviewWheel: -64 },
    log.samples[2]!,
  ],
};

test('EWPI v2 keeps exact initial camera, both wheel boundaries, and a same-tick F6', async () => {
  const blob = encodePlayerInputEpisode(metadata, overviewLog);
  assert.equal(new DataView(await blob.arrayBuffer()).getUint16(4, true), 2);
  const episode = await decodePlayerInputEpisode(blob);
  assert.deepEqual(episode, { metadata, log: overviewLog });
  const initial = episode.log.initialCamera;
  assert.equal(initial?.mode, 'overview');
  assert(initial && Object.is(initial.yawRadians, -0) && Object.is(initial.positionMeters[0], -0));
  assert.equal(Object.hasOwn(episode.log.samples[2]!, 'overviewToggle'), false);
  assert.equal(Object.hasOwn(episode.log.samples[2]!, 'overviewWheel'), false);
});

test('encodes v2 for a remembered follow-view FOV or camera inputs alone', async () => {
  const follow: PlayerInputLog = { ...log, initialCamera: { mode: 'player', horizontalFovDegrees: 96 } };
  const inputs: PlayerInputLog = { ...log, samples: [{ ...log.samples[0]!, overviewToggle: true }, ...log.samples.slice(1)] };
  for (const source of [follow, inputs]) {
    const blob = encodePlayerInputEpisode(metadata, source);
    assert.equal(new DataView(await blob.arrayBuffer()).getUint16(4, true), 2);
    assert.deepEqual(await decodePlayerInputEpisode(blob), { metadata, log: source });
  }
});

test('rejects unsupported camera values or actions on paused rows before encoding', () => {
  for (const sample of [
    { ...log.samples[0], overviewToggle: false },
    { ...log.samples[0], overviewWheel: 0 },
    { ...log.samples[0], overviewWheel: -65 },
    { ...log.samples[0], overviewWheel: 1.25 },
    { ...log.samples[0], overviewWheel: NaN },
    { ...log.samples[2], simTick: metadata.firstTick, overviewToggle: true },
    { ...log.samples[2], simTick: metadata.firstTick, overviewWheel: 1 },
  ]) {
    const malformed = { ...log, samples: [sample, ...log.samples.slice(1)] } as PlayerInputLog;
    assert.throws(() => encodePlayerInputEpisode(metadata, malformed), /Invalid player input/);
  }
  for (const initialCamera of [
    { mode: 'overview', horizontalFovDegrees: 48, positionMeters: [0, 3, Infinity], yawRadians: 0 },
    { mode: 'overview', horizontalFovDegrees: 48, positionMeters: [0, 3], yawRadians: 0 },
    { mode: 'overview', horizontalFovDegrees: 48, positionMeters: [0, 3, 4], yawRadians: Infinity },
    { mode: 'player', horizontalFovDegrees: 23 },
    { mode: 'player', horizontalFovDegrees: 48.25 },
    { mode: 'player', horizontalFovDegrees: 48, yawRadians: 0 },
  ]) {
    assert.throws(() => encodePlayerInputEpisode(metadata, { ...log, initialCamera } as PlayerInputLog),
      /Invalid initial camera snapshot/);
  }
});

test('rejects malformed v2 camera modes, flags, rows, and truncated blocks', async () => {
  const blob = encodePlayerInputEpisode(metadata, overviewLog);
  const bytes = await blob.arrayBuffer();
  const snapshotOffset = 8 + new DataView(bytes).getUint16(6, true);
  const rowOffset = snapshotOffset + 2 + 4 * Float64Array.BYTES_PER_ELEMENT;
  for (const [offset, value, error] of [
    [snapshotOffset, 3, /Invalid initial camera mode/],
    [snapshotOffset + 1, 109, /Invalid initial camera snapshot/],
    [rowOffset + 10, 2, /Invalid camera flags/],
    [rowOffset + 11, 65, /Invalid player input/],
  ] as const) {
    const altered = bytes.slice(0);
    new DataView(altered).setUint8(offset, value);
    await assert.rejects(decodePlayerInputEpisode(new Blob([altered])), error);
  }
  await assert.rejects(decodePlayerInputEpisode(blob.slice(0, snapshotOffset + 5)), /Truncated initial camera block/);
  await assert.rejects(decodePlayerInputEpisode(blob.slice(0, blob.size - 1)), /Missing player input rows/);
});
