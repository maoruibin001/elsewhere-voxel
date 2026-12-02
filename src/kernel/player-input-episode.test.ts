import assert from 'node:assert/strict';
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
  const episode = await decodePlayerInputEpisode(encodePlayerInputEpisode(metadata, log));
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
  data.setUint16(4, 2, true);
  await assert.rejects(decodePlayerInputEpisode(new Blob([bytes])), /Unsupported player input episode version/);
  data.setUint16(4, 1, true);
  data.setFloat64(8 + data.getUint16(6, true), 4096, true);
  await assert.rejects(decodePlayerInputEpisode(new Blob([bytes])), /Nonconsecutive/);
});
