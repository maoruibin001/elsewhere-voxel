import type { PlayerTeleportEpisodeCompanion, PlayerTeleportEpisodeMetadata, PlayerTeleportPlanningProvenance, PlayerTeleportReplayEvent,
  PlayerTeleportReplayIdentity } from '../contracts/player-teleport-episode.ts';
import type { ModelPlanResponse } from '../contracts/services/planner.ts';
import type { StoredWorldEpisodePayload, StoredWorldEpisodeSnapshot } from '../contracts/stored-world-episode.ts';
import type { JsonValue, Ref } from '../contracts/world.ts';
import { validatePlayerInputEpisodeMetadata } from './player-input-episode.ts';
import { canonicalJson } from './replay.ts';
import { decodeWorldEditEpisode } from './world-edit-episode.ts';

const maxSteps = 36_000;
const maxCompanionBytes = 32 * 1024 * 1024;
const maxPromptCharacters = 16_384;
const maxReplyBytes = 1_048_576;
const encoder = new TextEncoder();
const poseMagic = 0x45575053;
const poseHeaderBytes = 24;
const poseRowBytes = 81;
const poseVerticalOffset = 56;
const poseGroundedOffset = 80;
const scalarBytes = Float64Array.BYTES_PER_ELEMENT;
const digestPattern = /^[a-f0-9]{64}$/u;

function fields(value: unknown, keys: readonly string[]): value is Record<string, unknown> {
  return !!value && typeof value === 'object' &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null) &&
    Reflect.ownKeys(value).length === keys.length && keys.every(key => {
      const field = Object.getOwnPropertyDescriptor(value, key);
      return field?.enumerable === true && 'value' in field;
    });
}

function label(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 128 && value === value.trim() && !/[\u0000-\u001f\u007f]/u.test(value);
}

function integer(value: unknown, minimum: number): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= minimum;
}

function digest(value: unknown): value is string { return typeof value === 'string' && digestPattern.test(value); }

function nativeVector(value: unknown, count: 3, float32: boolean): [number, number, number];
function nativeVector(value: unknown, count: 4, float32: boolean): [number, number, number, number];
function nativeVector(value: unknown, count: number, float32: boolean): number[] {
  if (!Array.isArray(value) || value.length !== count || Reflect.ownKeys(value).length !== count + 1) {
    throw new RangeError('Invalid player teleport vector');
  }
  const result: number[] = [];
  for (let index = 0; index < count; index++) {
    const field = Object.getOwnPropertyDescriptor(value, index);
    if (field?.enumerable !== true || !('value' in field) || typeof field.value !== 'number' || !Number.isFinite(field.value) ||
        (float32 && !Object.is(field.value, Math.fround(field.value)))) throw new RangeError('Invalid native player teleport scalar');
    result.push(field.value);
  }
  return result;
}

function readTarget(value: unknown, worldId: string): Ref {
  const hasPart = !!value && typeof value === 'object' && Object.hasOwn(value, 'partId');
  if (!fields(value, hasPart ? ['worldId', 'entityId', 'partId'] : ['worldId', 'entityId']) || value.worldId !== worldId ||
      !label(value.entityId) || (hasPart && !label(value.partId))) throw new RangeError('Invalid durable player teleport target');
  const { entityId, partId } = value;
  return { worldId, entityId, ...(typeof partId === 'string' ? { partId } : {}) };
}

function readMetadata(value: unknown): PlayerTeleportEpisodeMetadata {
  if (!fields(value, ['candidateId', 'seed', 'tickRateHz', 'firstTick', 'endTick', 'worldId', 'sessionEpoch',
    'sdkSha256', 'sourceWorldSha256', 'sourcePoseSha256'])) throw new TypeError('Invalid teleport companion metadata');
  const base = validatePlayerInputEpisodeMetadata(value);
  const { worldId, sessionEpoch, sdkSha256, sourceWorldSha256, sourcePoseSha256 } = value;
  if (base.tickRateHz !== 60 || base.endTick - base.firstTick >= maxSteps || !label(worldId) || !integer(sessionEpoch, 1) ||
      !digest(sdkSha256) || !digest(sourceWorldSha256) || !digest(sourcePoseSha256)) throw new RangeError('Invalid teleport companion sources or scope');
  return { ...base, tickRateHz: 60, worldId, sessionEpoch, sdkSha256, sourceWorldSha256, sourcePoseSha256 };
}

function readPlanning(value: unknown): PlayerTeleportPlanningProvenance {
  if (!fields(value, ['route', 'input', 'rawOutput'])) throw new TypeError('Invalid player teleport planning proof');
  const { route, input, rawOutput } = value;
  if (!fields(route, ['kind', 'provider', 'model', 'threadId', 'turnId']) || route.kind !== 'codex' || route.provider !== 'openai' ||
      !label(route.model) || !label(route.threadId) || !label(route.turnId) ||
      typeof input !== 'string' || input.length > maxPromptCharacters || !input.trim() ||
      typeof rawOutput !== 'string' || rawOutput.length > maxReplyBytes || !rawOutput.trim() || encoder.encode(rawOutput).byteLength > maxReplyBytes) {
    throw new RangeError('Invalid player teleport planning route or source text');
  }
  return { route: { kind: 'codex', provider: 'openai', model: route.model, threadId: route.threadId, turnId: route.turnId }, input, rawOutput };
}

/** Cold snapshot of the already validated planner response for the request that is eligible to be recorded. */
export function capturePlayerTeleportPlanning(requestId: string, originalInput: string, reply: ModelPlanResponse): PlayerTeleportPlanningProvenance {
  if (!label(requestId) || !reply?.ok || reply.requestId !== requestId || reply.result.kind !== 'teleport') {
    throw new RangeError('Player teleport planning response does not match the successful request');
  }
  return readPlanning({ route: reply.route, input: originalInput, rawOutput: reply.rawOutput });
}

function readEvent(value: unknown, metadata: PlayerTeleportEpisodeMetadata): PlayerTeleportReplayEvent {
  const required = ['simTick', 'requestId', 'worldRevision', 'target', 'centerMeters', 'landedFeetMeters', 'rotation', 'grounded'];
  const hasPlanning = !!value && typeof value === 'object' && Object.hasOwn(value, 'planning');
  if (!fields(value, hasPlanning ? [...required, 'planning'] : required) ||
      !integer(value.simTick, metadata.firstTick) || value.simTick > metadata.endTick || !label(value.requestId) ||
      !integer(value.worldRevision, 0) || typeof value.grounded !== 'boolean') throw new RangeError('Invalid player teleport event');
  const { simTick, requestId, worldRevision, grounded } = value;
  const target = readTarget(value.target, metadata.worldId);
  const centerMeters = nativeVector(value.centerMeters, 3, true);
  const landedFeetMeters = nativeVector(value.landedFeetMeters, 3, false);
  const rotation = nativeVector(value.rotation, 4, true);
  if (landedFeetMeters[0] !== centerMeters[0] || landedFeetMeters[1] >= centerMeters[1] || landedFeetMeters[2] !== centerMeters[2] ||
      Math.abs(Math.hypot(...rotation) - 1) > 1e-5) throw new RangeError('Invalid player teleport landing or rotation');
  return { simTick, requestId, worldRevision, target, centerMeters, landedFeetMeters, rotation, grounded,
    ...(hasPlanning ? { planning: readPlanning(value.planning) } : {}) };
}

function normalize(value: unknown): PlayerTeleportEpisodeCompanion {
  if (!fields(value, ['schemaVersion', 'kind', 'metadata', 'events']) || value.schemaVersion !== 1 ||
      value.kind !== 'player-teleport-episode' || !Array.isArray(value.events) || !value.events.length || value.events.length > maxSteps ||
      Reflect.ownKeys(value.events).length !== value.events.length + 1) throw new TypeError('Invalid player teleport companion');
  const metadata = readMetadata(value.metadata);
  const seenRequests = new Set<string>();
  let previousTick = metadata.firstTick - 1;
  let previousRevision = 0;
  const events: PlayerTeleportReplayEvent[] = [];
  for (let index = 0; index < value.events.length; index++) {
    const field = Object.getOwnPropertyDescriptor(value.events, index);
    if (field?.enumerable !== true || !('value' in field)) throw new RangeError('Invalid player teleport event row');
    const event = readEvent(field.value, metadata);
    if (event.simTick <= previousTick || event.worldRevision < previousRevision || seenRequests.has(event.requestId)) {
      throw new RangeError('Duplicate or out of order player teleport');
    }
    previousTick = event.simTick;
    previousRevision = event.worldRevision;
    seenRequests.add(event.requestId);
    events.push(event);
  }
  return { schemaVersion: 1, kind: 'player-teleport-episode', metadata, events };
}

export function encodePlayerTeleportEpisodeCompanion(value: PlayerTeleportEpisodeCompanion): Blob {
  const encoded = new Blob([canonicalJson(normalize(value) as unknown as JsonValue)], { type: 'application/json' });
  if (encoded.size > maxCompanionBytes) throw new RangeError('Player teleport companion exceeds its size limit');
  return encoded;
}

export async function decodePlayerTeleportEpisodeCompanion(blob: Blob): Promise<PlayerTeleportEpisodeCompanion> {
  if (!(blob instanceof Blob) || blob.size > maxCompanionBytes) throw new RangeError('Invalid player teleport companion size');
  return normalize(JSON.parse(await blob.text()));
}

async function sha256(bytes: ArrayBuffer): Promise<string> {
  const result = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(result, byte => byte.toString(16).padStart(2, '0')).join('');
}

function verifyPoses(poses: ArrayBuffer, companion: PlayerTeleportEpisodeCompanion): void {
  const { firstTick, endTick } = companion.metadata;
  const initialTick = firstTick - 1;
  const data = new DataView(poses);
  if (data.byteLength !== poseHeaderBytes + (endTick - initialTick + 1) * poseRowBytes || data.getUint32(0) !== poseMagic ||
      data.getUint16(4, true) !== 1 || data.getUint16(6, true) !== poseRowBytes || data.getFloat64(8, true) !== initialTick ||
      data.getFloat64(16, true) !== endTick) throw new RangeError('Teleport companion does not match the EWPS tick window');
  for (const event of companion.events) {
    const offset = poseHeaderBytes + (event.simTick - initialTick) * poseRowBytes;
    const native = [...event.centerMeters, ...event.rotation];
    if (native.some((value, index) => !Object.is(value, data.getFloat64(offset + index * scalarBytes, true))) ||
        data.getFloat64(offset + poseVerticalOffset, true) !== 0 || data.getUint8(offset + poseGroundedOffset) !== Number(event.grounded)) {
      throw new RangeError(`Native teleport does not match the recorded pose at tick ${event.simTick}`);
    }
  }
}

/** Verifies source bytes, original scene identity and fixed-tick native readback before a replay can consume the events. */
export async function validatePlayerTeleportEpisodeCompanion(companion: PlayerTeleportEpisodeCompanion,
  sources: { readonly world: Blob; readonly poses: Blob; readonly identity: PlayerTeleportReplayIdentity }): Promise<PlayerTeleportEpisodeCompanion> {
  const normalized = normalize(companion);
  const { metadata, events } = normalized;
  const { identity } = sources;
  if (metadata.candidateId !== identity.candidateId || metadata.sdkSha256 !== identity.sdkSha256 ||
      metadata.worldId !== identity.worldId || metadata.sessionEpoch !== identity.sessionEpoch) {
    throw new RangeError('Player teleport companion is for a different candidate, SDK or scene owner');
  }
  if (sources.poses.size !== poseHeaderBytes + (metadata.endTick - metadata.firstTick + 2) * poseRowBytes) {
    throw new RangeError('Teleport companion does not match the EWPS byte length');
  }
  const [worldBytes, poseBytes] = await Promise.all([sources.world.arrayBuffer(), sources.poses.arrayBuffer()]);
  const [worldDigest, poseDigest] = await Promise.all([sha256(worldBytes), sha256(poseBytes)]);
  if (worldDigest !== metadata.sourceWorldSha256 || poseDigest !== metadata.sourcePoseSha256) throw new RangeError('Player teleport source SHA mismatch');
  verifyPoses(poseBytes, normalized);
  const world = await decodeWorldEditEpisode<StoredWorldEpisodeSnapshot, StoredWorldEpisodePayload>(sources.world);
  const bound = world.metadata;
  if (bound.candidateId !== metadata.candidateId || bound.seed !== metadata.seed || bound.tickRateHz !== metadata.tickRateHz ||
      bound.firstTick !== metadata.firstTick || bound.endTick !== metadata.endTick) throw new RangeError('Teleport companion does not match the world timebase');
  let revision = bound.initialRevision;
  let index = 0;
  for (const event of events) {
    for (let transaction = world.transactions[index]; transaction && transaction.admittedTick <= event.simTick; transaction = world.transactions[++index]) {
      revision = transaction.worldRevision;
    }
    if (event.worldRevision !== revision) throw new RangeError(`Teleport companion has the wrong world revision at tick ${event.simTick}`);
  }
  return normalized;
}
