import type { PlayerInputEpisodeMetadata } from '../contracts/replay.ts';
import type { PlayerInputLog, PlayerInputSample } from '../contracts/services/player-input.ts';

export type { PlayerInputEpisodeMetadata } from '../contracts/replay.ts';

export interface PlayerInputEpisode {
  readonly metadata: PlayerInputEpisodeMetadata;
  readonly log: PlayerInputLog;
}

// EWPI, followed by a LE uint16 version, a LE uint16 JSON header length and UTF-8 metadata.
// Each row is a LE Float64 simTick, seven button bits plus a pause flag, a byte count
// of look values, and the ordered LE Float64 dx,dy pairs.
const magic = 0x45575049;
const archiveVersion = 1;
const prefixBytes = 8;
const rowBytes = 10;
const floatBytes = Float64Array.BYTES_PER_ELEMENT;
const maxLookValues = 128;
const validButtons = 127;
const pausedFlag = 128;

export function validatePlayerInputEpisodeMetadata(value: unknown): PlayerInputEpisodeMetadata {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new TypeError('Invalid player input episode metadata');
  }
  const { candidateId, seed, tickRateHz, firstTick, endTick } = value as Record<string, unknown>;
  if (typeof candidateId !== 'string' || !candidateId.trim().length || candidateId.length > 256 ||
      typeof seed !== 'number' || !Number.isInteger(seed) || seed < 0 || seed >= 2 ** 32 ||
      typeof tickRateHz !== 'number' || !Number.isSafeInteger(tickRateHz) || tickRateHz <= 0 ||
      typeof firstTick !== 'number' || !Number.isSafeInteger(firstTick) || firstTick <= 0 ||
      typeof endTick !== 'number' || !Number.isSafeInteger(endTick) || endTick < firstTick) {
    throw new RangeError('Invalid candidate, seed, tick rate or tick range for player input episode');
  }
  return { candidateId, seed: seed >>> 0, tickRateHz, firstTick, endTick };
}

function validateSample(sample: PlayerInputSample, expectedTick: number): void {
  if (!sample || sample.simTick !== expectedTick) {
    throw new RangeError('Nonconsecutive player input sample at tick ' + expectedTick);
  }
  const { buttons, paused, look } = sample;
  if (!Number.isInteger(buttons) || buttons < 0 || buttons > validButtons ||
      typeof paused !== 'boolean' || !Array.isArray(look) || look.length > maxLookValues || look.length % 2 !== 0 ||
      (paused && (buttons !== 0 || look.length !== 0))) {
    throw new RangeError('Invalid player input at tick ' + expectedTick);
  }
  for (const value of look) {
    if (!Number.isFinite(value)) throw new RangeError('Invalid look delta at tick ' + expectedTick);
  }
}

export function validatePlayerInputEpisode(metadata: PlayerInputEpisodeMetadata, log: PlayerInputLog): PlayerInputEpisodeMetadata {
  const header = validatePlayerInputEpisodeMetadata(metadata);
  if (!log || log.schemaVersion !== 1 || log.discardedTicks !== 0 || log.discardedLookEvents !== 0 ||
      !Array.isArray(log.samples) || log.samples.length !== header.endTick - header.firstTick + 1) {
    throw new RangeError('Player input episode does not cover the declared ticks without data loss');
  }

  for (const [index, sample] of log.samples.entries()) validateSample(sample, header.firstTick + index);
  return header;
}

export function encodePlayerInputEpisode(metadata: PlayerInputEpisodeMetadata, log: PlayerInputLog): Blob {
  const header = validatePlayerInputEpisode(metadata, log);
  const headerBytes = new TextEncoder().encode(JSON.stringify(header));
  let size = prefixBytes + headerBytes.length;
  for (const sample of log.samples) size += rowBytes + sample.look.length * floatBytes;
  const bytes = new Uint8Array(size);
  const data = new DataView(bytes.buffer);
  data.setUint32(0, magic);
  data.setUint16(4, archiveVersion, true);
  data.setUint16(6, headerBytes.length, true);
  bytes.set(headerBytes, prefixBytes);

  let offset = prefixBytes + headerBytes.length;
  for (const sample of log.samples) {
    data.setFloat64(offset, sample.simTick, true);
    data.setUint8(offset + 8, sample.buttons | (sample.paused ? pausedFlag : 0));
    data.setUint8(offset + 9, sample.look.length);
    offset += rowBytes;
    for (const value of sample.look) {
      data.setFloat64(offset, value, true);
      offset += floatBytes;
    }
  }
  return new Blob([bytes], { type: 'application/x-elsewhere-player-input' });
}

export async function decodePlayerInputEpisode(blob: Blob): Promise<PlayerInputEpisode> {
  if (blob.size < prefixBytes) throw new RangeError('Truncated player input episode header');
  const data = new DataView(await blob.arrayBuffer());
  if (data.getUint32(0) !== magic) throw new TypeError('Not a player input episode');
  if (data.getUint16(4, true) !== archiveVersion) throw new RangeError('Unsupported player input episode version');

  const headerBytes = data.getUint16(6, true);
  let offset = prefixBytes + headerBytes;
  if (offset > data.byteLength) throw new RangeError('Truncated player input episode metadata');
  let parsed: unknown;
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array(data.buffer, prefixBytes, headerBytes));
    parsed = JSON.parse(text);
  } catch (error) {
    throw new TypeError('Malformed player input episode metadata', { cause: error });
  }
  const metadata = validatePlayerInputEpisodeMetadata(parsed);
  const sampleCount = metadata.endTick - metadata.firstTick + 1;
  if (sampleCount > Math.floor((data.byteLength - offset) / rowBytes)) {
    throw new RangeError('Truncated player input episode samples');
  }

  const samples: PlayerInputSample[] = [];
  for (let index = 0; index < sampleCount; index++) {
    const expectedTick = metadata.firstTick + index;
    if (offset + rowBytes > data.byteLength) throw new RangeError('Missing player input rows at tick ' + expectedTick);
    const simTick = data.getFloat64(offset, true);
    const flags = data.getUint8(offset + 8);
    const lookCount = data.getUint8(offset + 9);
    offset += rowBytes;
    if (lookCount > maxLookValues || offset + lookCount * floatBytes > data.byteLength) {
      throw new RangeError('Invalid player input look span at tick ' + expectedTick);
    }
    const look: number[] = [];
    for (let value = 0; value < lookCount; value++) {
      look.push(data.getFloat64(offset, true));
      offset += floatBytes;
    }
    const sample = { simTick, buttons: flags & validButtons, paused: (flags & pausedFlag) !== 0, look };
    validateSample(sample, expectedTick);
    samples.push(sample);
  }
  if (offset !== data.byteLength) throw new RangeError('Unexpected bytes after player input episode');
  return { metadata, log: { schemaVersion: 1, discardedTicks: 0, discardedLookEvents: 0, samples } };
}
