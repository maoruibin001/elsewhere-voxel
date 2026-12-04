import type {
  FixedStep, JsonValue, TickHash, WorldEditEpisode, WorldEditEpisodeMetadata, WorldEditProjection,
  WorldEditProjectionInterval, WorldEditRecord, WorldEditTransaction,
} from '../contracts/index.ts';
import type { PlayerInputLog, PlayerInputSample } from '../contracts/services/player-input.ts';
import { createFixedLoop } from './fixed-loop.ts';
import { validatePlayerInputEpisode, validatePlayerInputEpisodeMetadata } from './player-input-episode.ts';
import { canonicalJson, hashWorldState } from './replay.ts';

const archiveType = 'application/x-elsewhere-world-edit-episode+json';
const sha256 = /^[a-f0-9]{64}$/;

function unsigned(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0;
}

function copyJson<T>(value: T): T {
  // The same canonical encoding as world hashing preserves negative zero.
  return JSON.parse(canonicalJson(value as JsonValue)) as T;
}

function validateMetadata(value: WorldEditEpisodeMetadata): WorldEditEpisodeMetadata {
  const player = validatePlayerInputEpisodeMetadata(value);
  if (value.projection !== 'authoritative-world' || !unsigned(value.initialRevision)) {
    throw new RangeError('Invalid world edit episode projection or initial revision');
  }
  return { ...player, projection: value.projection, initialRevision: value.initialRevision };
}

function validateEdit(
  record: WorldEditRecord<unknown>, metadata: WorldEditEpisodeMetadata, previousRevision: number, previousTick: number,
  requestIds: Set<string>,
): void {
  if (!record || (record.kind !== 'commit' && record.kind !== 'checkpoint')) {
    throw new RangeError('Only durable commits and checkpoint saves belong in the replay transaction queue');
  }
  if (!unsigned(record.admittedTick) || record.admittedTick < previousTick ||
      record.admittedTick < metadata.firstTick || record.admittedTick > metadata.endTick) {
    throw new RangeError('Transaction ticks must be ordered and inside the episode');
  }
  if (typeof record.requestId !== 'string' || !record.requestId.trim()) throw new TypeError('Missing transaction request id');
  if (requestIds.has(record.requestId)) throw new RangeError('Duplicate transaction request id: ' + record.requestId);

  const nextRevision = record.kind === 'commit' ? previousRevision + 1 : previousRevision;
  if (record.baseRevision !== previousRevision || !unsigned(record.worldRevision) || record.worldRevision !== nextRevision) {
    throw new RangeError('Wrong transaction base or resulting revision: ' + record.requestId);
  }

  if (record.planning !== undefined) {
    const proof = record.planning;
    const route = proof?.route;
    if (route?.kind !== 'codex' || route.provider !== 'openai' ||
        ![route.model, route.threadId, route.turnId].every((value) => typeof value === 'string' && value.trim()) ||
        (proof.input !== undefined && typeof proof.input !== 'string') ||
        (proof.rawOutput !== undefined && typeof proof.rawOutput !== 'string')) {
      throw new TypeError('Invalid model provenance: ' + record.requestId);
    }
  }
}

function validateEpisode(episode: WorldEditEpisode<unknown, unknown>): void {
  if (episode?.kind !== 'world-edit-episode' || episode.schemaVersion !== 1) {
    throw new TypeError('Unsupported world edit episode');
  }
  const metadata = validateMetadata(episode.metadata);
  validatePlayerInputEpisode(metadata, episode.playerInput);
  if (!Array.isArray(episode.transactions) || !Array.isArray(episode.hashes) ||
      episode.hashes.length !== episode.playerInput.samples.length + 1) {
    throw new RangeError('World edit episode must carry initial and per-tick hashes');
  }

  let previousRevision = metadata.initialRevision;
  let previousTick = metadata.firstTick;
  const requestIds = new Set<string>();
  for (const [index, record] of episode.transactions.entries()) {
    if (record?.sequence !== index) throw new RangeError('Transaction sequence must match recording order');
    validateEdit(record, metadata, previousRevision, previousTick, requestIds);
    if (!Object.hasOwn(record, 'payload')) throw new TypeError('Transaction is missing its replay payload');
    previousRevision = record.worldRevision;
    previousTick = record.admittedTick;
    requestIds.add(record.requestId);
  }

  for (const [index, hash] of episode.hashes.entries()) {
    if (hash?.simTick !== metadata.firstTick - 1 + index || typeof hash.sha256 !== 'string' || !sha256.test(hash.sha256)) {
      throw new RangeError('Invalid or missing world projection hash for tick ' + (metadata.firstTick - 1 + index));
    }
  }
  if (!Object.hasOwn(episode, 'initialState')) throw new TypeError('World edit episode is missing its initial state');
}

export interface WorldEditEpisodeRecorder<Snapshot, Payload> {
  /** Pass only a successful nonduplicate durable result, before awaiting rendering. */
  append(record: WorldEditRecord<Payload>): void;
  finish(playerInput: PlayerInputLog, hashes: readonly TickHash[]): WorldEditEpisode<Snapshot, Payload>;
}

export function createWorldEditEpisodeRecorder<Snapshot, Payload = JsonValue>(
  metadata: WorldEditEpisodeMetadata, initialState: Snapshot,
): WorldEditEpisodeRecorder<Snapshot, Payload> {
  const header = validateMetadata(metadata);
  const snapshot = copyJson(initialState);
  const transactions: WorldEditTransaction<Payload>[] = [];
  const requestIds = new Set<string>();
  let previousRevision = header.initialRevision;
  let previousTick = header.firstTick;
  let finished = false;

  return {
    append(record) {
      if (finished) throw new Error('World edit recording has ended');
      validateEdit(record, header, previousRevision, previousTick, requestIds);
      const published = copyJson({ ...record, sequence: transactions.length });
      if (!Object.hasOwn(published, 'payload')) throw new TypeError('Transaction is missing its replay payload');
      transactions.push(published);
      requestIds.add(published.requestId);
      previousRevision = published.worldRevision;
      previousTick = published.admittedTick;
    },
    finish(playerInput, hashes) {
      if (finished) throw new Error('World edit recording has ended');
      const episode = {
        kind: 'world-edit-episode', schemaVersion: 1, metadata: header, initialState: snapshot,
        playerInput, transactions, hashes,
      } as const;
      validateEpisode(episode);
      const final = copyJson(episode);
      finished = true;
      return final;
    },
  };
}

export function encodeWorldEditEpisode<Snapshot, Payload>(episode: WorldEditEpisode<Snapshot, Payload>): Blob {
  validateEpisode(episode);
  return new Blob([canonicalJson(episode as unknown as JsonValue)], { type: archiveType });
}

export async function decodeWorldEditEpisode<Snapshot = JsonValue, Payload = JsonValue>(
  blob: Blob,
): Promise<WorldEditEpisode<Snapshot, Payload>> {
  let episode: WorldEditEpisode<Snapshot, Payload>;
  try {
    episode = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(await blob.arrayBuffer()));
  } catch (error) {
    throw new TypeError('Malformed world edit episode JSON', { cause: error });
  }
  validateEpisode(episode);
  // JSON.parse also accepts numeric overflow. Check the full payload with the replay codec.
  canonicalJson(episode as unknown as JsonValue);
  return episode;
}

export async function hashWorldEditProjection(
  simTick: number, projection: WorldEditProjection, seed: number,
): Promise<TickHash> {
  const { worldRevision, state, randomState = seed } = projection;
  if (!unsigned(simTick) || !unsigned(worldRevision) || !unsigned(randomState) || randomState >= 2 ** 32) {
    throw new RangeError('Invalid world projection tick, revision or RNG state');
  }
  const hash = await hashWorldState({ worldRevision, state }, randomState);
  return { simTick, sha256: hash };
}

/** Expand observed immutable projection intervals. This work belongs outside the fixed-step path. */
export async function hashWorldEditTimeline(
  metadata: WorldEditEpisodeMetadata, intervals: readonly WorldEditProjectionInterval[],
): Promise<TickHash[]> {
  const header = validateMetadata(metadata);
  if (intervals[0]?.fromTick !== header.firstTick - 1 ||
      intervals[0].projection.worldRevision !== header.initialRevision) {
    throw new RangeError('World projection timeline must start at the initial boundary and revision');
  }

  let lastTick = header.firstTick - 2;
  let lastRevision = header.initialRevision;
  for (const { fromTick, projection } of intervals) {
    if (!unsigned(fromTick) || fromTick <= lastTick || fromTick > header.endTick ||
        !unsigned(projection.worldRevision) || projection.worldRevision < lastRevision) {
      throw new RangeError('Projection intervals must be strictly ordered with nondecreasing world revisions');
    }
    lastTick = fromTick;
    lastRevision = projection.worldRevision;
  }

  const hashes: TickHash[] = [];
  for (const [index, interval] of intervals.entries()) {
    const stop = intervals[index + 1]?.fromTick ?? header.endTick + 1;
    const { sha256 } = await hashWorldEditProjection(interval.fromTick, interval.projection, header.seed);
    for (let simTick = interval.fromTick; simTick < stop; simTick++) hashes.push({ simTick, sha256 });
  }
  return hashes;
}

export interface WorldEditReplaySimulation<Payload> {
  /** Actual published revision, checked before and after applying an edit. */
  worldRevision(): number;
  /** Offline preparation/application can await here; the tick never advances while it is pending. */
  applyTransaction(transaction: WorldEditTransaction<Payload>): void | Promise<void>;
  advance(step: FixedStep, sample: PlayerInputSample): void;
  /** Full authoritative projection, including durable checkpoint state if the adapter implements it. */
  projectState(): WorldEditProjection;
}

export async function replayWorldEditEpisode<Snapshot, Payload>(
  source: WorldEditEpisode<Snapshot, Payload>,
  createSimulation: (
    initialState: Snapshot, metadata: WorldEditEpisodeMetadata,
  ) => WorldEditReplaySimulation<Payload> | Promise<WorldEditReplaySimulation<Payload>>,
): Promise<TickHash[]> {
  const episode = copyJson(source);
  validateEpisode(episode);
  const { metadata, playerInput, transactions } = episode;
  const sim = await createSimulation(episode.initialState, metadata);
  const firstBoundary = metadata.firstTick - 1;
  const loop = createFixedLoop(metadata.tickRateHz, ({ simTick, deltaSeconds }) => {
    const sample = playerInput.samples[simTick - 1]!;
    const advanced: unknown = sim.advance({ simTick: sample.simTick, deltaSeconds }, sample);
    if (advanced && typeof (advanced as { then?: unknown }).then === 'function') {
      void Promise.resolve(advanced).catch(() => {});
      throw new TypeError('Fixed-step replay input must be applied synchronously');
    }
  });

  function assertRevision(revision: number, boundary: string) {
    if (sim.worldRevision() !== revision) throw new RangeError('Replay revision mismatch at ' + boundary);
  }

  const hashes: TickHash[] = [];
  async function verifyTick(tick: number, revision: number) {
    assertRevision(revision, 'logical tick ' + tick);
    const projection = sim.projectState();
    if (projection.worldRevision !== revision) throw new RangeError('Replay projection revision mismatch at tick ' + tick);
    const actual = await hashWorldEditProjection(tick, projection, metadata.seed);
    const expected = episode.hashes[tick - firstBoundary]!;
    if (actual.sha256 !== expected.sha256) throw new Error('World projection hash mismatch at tick ' + tick);
    hashes.push(actual);
  }

  let revision = metadata.initialRevision;
  let transactionIndex = 0;
  await verifyTick(firstBoundary, revision);
  for (const sample of playerInput.samples) {
    const tick = sample.simTick;
    let next = transactions[transactionIndex];
    while (next?.admittedTick === tick) {
      assertRevision(next.baseRevision, 'transaction ' + next.requestId);
      await sim.applyTransaction(next);
      revision = next.worldRevision;
      assertRevision(revision, 'transaction ' + next.requestId);
      next = transactions[++transactionIndex];
    }

    loop.step();
    await verifyTick(tick, revision);
  }
  return hashes;
}
