import type { PlayerInputEpisodeMetadata } from '../contracts/replay.ts';
import type { PlayerCameraSnapshot } from '../contracts/services/player-camera.ts';
import type { PlayerInputLog, PlayerInputSample } from '../contracts/services/player-input.ts';

export type { PlayerInputEpisodeMetadata } from '../contracts/replay.ts';

export interface PlayerInputEpisode {
  readonly metadata: PlayerInputEpisodeMetadata;
  readonly log: PlayerInputLog;
}

// EWPI, LE uint16 version, LE uint16 JSON header length, then UTF-8 metadata.
// V2 adds a binary initial camera block after metadata. Rows have a LE Float64
// tick, buttons/pause, look count, optional V2 camera flags and signed wheel,
// then the ordered LE Float64 dx,dy pairs.
const magic = 0x45575049;
const legacyVersion = 1;
const cameraVersion = 2;
const prefixBytes = 8;
const legacyRowBytes = 10;
const cameraRowBytes = 12;
const floatBytes = Float64Array.BYTES_PER_ELEMENT;
const cameraModeAbsent = 0;
const cameraModePlayer = 1;
const cameraModeOverview = 2;
const cameraPoseBytes = 4 * floatBytes;
const toggleFlag = 1;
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

function validateInitialCamera(value: unknown): asserts value is PlayerCameraSnapshot | undefined {
  if (value === undefined) return;
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new RangeError('Invalid initial camera snapshot');
  const { mode, horizontalFovDegrees, positionMeters, yawRadians } = value as Record<string, unknown>;
  const fields = Reflect.ownKeys(value);
  if (typeof horizontalFovDegrees !== 'number' || !Number.isInteger(horizontalFovDegrees) ||
      horizontalFovDegrees < 24 || horizontalFovDegrees > 108 ||
      !Object.hasOwn(value, 'mode') || !Object.hasOwn(value, 'horizontalFovDegrees')) {
    throw new RangeError('Invalid initial camera snapshot');
  }
  if (mode === 'player' && fields.length === 2) return;
  if (mode === 'overview' && fields.length === 4 && Object.hasOwn(value, 'positionMeters') && Object.hasOwn(value, 'yawRadians') &&
      Array.isArray(positionMeters) && positionMeters.length === 3 &&
      [positionMeters[0], positionMeters[1], positionMeters[2], yawRadians].every(Number.isFinite)) return;
  throw new RangeError('Invalid initial camera snapshot');
}

function initialCameraBytes(snapshot: PlayerCameraSnapshot | undefined): number {
  if (!snapshot) return 1;
  return snapshot.mode === 'player' ? 2 : 2 + cameraPoseBytes;
}

function writeInitialCamera(data: DataView, offset: number, snapshot: PlayerCameraSnapshot | undefined): number {
  if (!snapshot) {
    data.setUint8(offset, cameraModeAbsent);
    return offset + 1;
  }
  data.setUint8(offset, snapshot.mode === 'player' ? cameraModePlayer : cameraModeOverview);
  data.setUint8(offset + 1, snapshot.horizontalFovDegrees);
  offset += 2;
  if (snapshot.mode === 'overview') {
    for (const component of snapshot.positionMeters) {
      data.setFloat64(offset, component, true);
      offset += floatBytes;
    }
    data.setFloat64(offset, snapshot.yawRadians, true);
    offset += floatBytes;
  }
  return offset;
}

function readInitialCamera(data: DataView, offset: number): { offset: number; snapshot?: PlayerCameraSnapshot } {
  if (offset === data.byteLength) throw new RangeError('Truncated initial camera block');
  const mode = data.getUint8(offset++);
  if (mode === cameraModeAbsent) return { offset };
  if (mode !== cameraModePlayer && mode !== cameraModeOverview) throw new RangeError('Invalid initial camera mode');
  const required = mode === cameraModePlayer ? 1 : 1 + cameraPoseBytes;
  if (data.byteLength - offset < required) throw new RangeError('Truncated initial camera block');

  const horizontalFovDegrees = data.getUint8(offset++);
  const snapshot: PlayerCameraSnapshot = mode === cameraModePlayer
    ? { mode: 'player', horizontalFovDegrees }
    : { mode: 'overview', horizontalFovDegrees, positionMeters: [
      data.getFloat64(offset, true),
      data.getFloat64(offset + floatBytes, true),
      data.getFloat64(offset + 2 * floatBytes, true),
    ], yawRadians: data.getFloat64(offset + 3 * floatBytes, true) };
  validateInitialCamera(snapshot);
  return { offset: offset + (mode === cameraModeOverview ? cameraPoseBytes : 0), snapshot };
}

function validateSample(sample: PlayerInputSample, expectedTick: number): void {
  if (!sample || sample.simTick !== expectedTick) {
    throw new RangeError('Nonconsecutive player input sample at tick ' + expectedTick);
  }
  const { buttons, paused, look, overviewToggle, overviewWheel } = sample;
  if (!Number.isInteger(buttons) || buttons < 0 || buttons > validButtons ||
      typeof paused !== 'boolean' || !Array.isArray(look) || look.length > maxLookValues || look.length % 2 !== 0 ||
      (overviewToggle !== undefined && overviewToggle !== true) ||
      (overviewWheel !== undefined && (!Number.isSafeInteger(overviewWheel) || overviewWheel === 0 || Math.abs(overviewWheel) > 64)) ||
      (paused && (buttons !== 0 || look.length !== 0 || overviewToggle !== undefined || overviewWheel !== undefined))) {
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

  validateInitialCamera(log.initialCamera);
  for (const [index, sample] of log.samples.entries()) validateSample(sample, header.firstTick + index);
  return header;
}

export function encodePlayerInputEpisode(metadata: PlayerInputEpisodeMetadata, log: PlayerInputLog): Blob {
  const header = validatePlayerInputEpisode(metadata, log);
  const headerBytes = new TextEncoder().encode(JSON.stringify(header));
  const withCamera = log.initialCamera !== undefined ||
    log.samples.some(sample => sample.overviewToggle !== undefined || sample.overviewWheel !== undefined);
  const rowBytes = withCamera ? cameraRowBytes : legacyRowBytes;
  let size = prefixBytes + headerBytes.length + (withCamera ? initialCameraBytes(log.initialCamera) : 0);
  for (const sample of log.samples) size += rowBytes + sample.look.length * floatBytes;
  const bytes = new Uint8Array(size);
  const data = new DataView(bytes.buffer);
  data.setUint32(0, magic);
  data.setUint16(4, withCamera ? cameraVersion : legacyVersion, true);
  data.setUint16(6, headerBytes.length, true);
  bytes.set(headerBytes, prefixBytes);

  let offset = prefixBytes + headerBytes.length;
  if (withCamera) offset = writeInitialCamera(data, offset, log.initialCamera);
  for (const sample of log.samples) {
    data.setFloat64(offset, sample.simTick, true);
    data.setUint8(offset + 8, sample.buttons | (sample.paused ? pausedFlag : 0));
    data.setUint8(offset + 9, sample.look.length);
    if (withCamera) {
      data.setUint8(offset + legacyRowBytes, sample.overviewToggle ? toggleFlag : 0);
      data.setInt8(offset + legacyRowBytes + 1, sample.overviewWheel ?? 0);
    }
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
  const version = data.getUint16(4, true);
  if (version !== legacyVersion && version !== cameraVersion) throw new RangeError('Unsupported player input episode version');
  const withCamera = version === cameraVersion;
  const rowBytes = withCamera ? cameraRowBytes : legacyRowBytes;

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
  let initialCamera: PlayerCameraSnapshot | undefined;
  if (withCamera) {
    const initial = readInitialCamera(data, offset);
    offset = initial.offset;
    initialCamera = initial.snapshot;
  }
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
    const cameraFlags = withCamera ? data.getUint8(offset + legacyRowBytes) : 0;
    if ((cameraFlags & ~toggleFlag) !== 0) throw new RangeError('Invalid camera flags at tick ' + expectedTick);
    const wheel = withCamera ? data.getInt8(offset + legacyRowBytes + 1) : 0;
    offset += rowBytes;
    if (lookCount > maxLookValues || offset + lookCount * floatBytes > data.byteLength) {
      throw new RangeError('Invalid player input look span at tick ' + expectedTick);
    }
    const look: number[] = [];
    for (let value = 0; value < lookCount; value++) {
      look.push(data.getFloat64(offset, true));
      offset += floatBytes;
    }
    const sample: PlayerInputSample = {
      simTick, buttons: flags & validButtons, paused: (flags & pausedFlag) !== 0, look,
      ...(cameraFlags & toggleFlag ? { overviewToggle: true } : {}),
      ...(wheel ? { overviewWheel: wheel } : {}),
    };
    validateSample(sample, expectedTick);
    samples.push(sample);
  }
  if (offset !== data.byteLength) throw new RangeError('Unexpected bytes after player input episode');
  return { metadata, log: {
    schemaVersion: 1, discardedTicks: 0, discardedLookEvents: 0, samples,
    ...(initialCamera ? { initialCamera } : {}),
  } };
}
